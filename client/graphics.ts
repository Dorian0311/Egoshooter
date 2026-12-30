import * as T from 'three';
import {acquireWoundMaterial,createWoundGeometry} from './woundSurfaces';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import {WorldRenderPass} from './worldRenderPass';
import {setWorldDepthTexture,validateWorldDepthTexture} from './depthReconstructedAO';
import {createStaticRoomCulling} from './staticRoomCulling';
import {installPointLightCutoff} from './pointLightCutoff';
import {installDirectionalShadowCutoff} from './directionalShadowCutoff';
import { WorldOcclusionPass } from './worldOcclusionPass';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UhdBloom } from './uhdBloom';
import { TemporalUpscale } from './temporalUpscale';
import {FoundryAir,frontToBack} from './foundryAir';
import {supportsCloseCombat} from '../shared/combatMaps';
import {centreSmaa} from './centreSmaa';
import {millSurfaces} from './millSurfaces';
import {millCrowd} from './millCrowd';
import {millShadowRegion} from './millShadowRegion';
import {millShadowTile} from './millShadowTile';
import {foundryShadows} from './foundryShadows';
import {skipRedundantSmaaClears} from './smaaClears';
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {fxaaOutputShader} from './fxaaOutput';
import type {MapId} from '../shared/world';
import { detailQuality, graphicsPresets, initialResolutionScale, isUhd, renderPixelRatio, ResolutionGovernor, type GraphicsQuality } from './graphicsSettings.ts';
import {createWeaponScene} from './weaponScene';
import {createGpuTiming} from './gpuTiming';
import {withBodyDistanceUpload} from './actorDetails';
import {ShadowCadence} from './shadowCadence';
import {createReceiverShadowFrustum,setReceiverShadowScissor} from './receiverShadowFrustum';
import {createShadowMapFootprint} from './projectedShadowBounds';

// Keep the environment's lighting while preventing its sky from covering the
// world during the second, depth-cleared first-person render.
class WeaponPass extends RenderPass {
  override render(...args:Parameters<RenderPass['render']>){
    const background=this.scene.background;
    this.scene.background=null;
    try{super.render(...args);}finally{this.scene.background=background;}
  }
}

export function createGraphics(renderer: T.WebGLRenderer, scene: T.Scene,
  camera: T.PerspectiveCamera, sun: T.DirectionalLight, initialQuality: GraphicsQuality,
  mapId: MapId) {
  installPointLightCutoff();
  installDirectionalShadowCutoff();
  const composer = new EffectComposer(renderer);
  renderer.info.autoReset = false;
  // RenderPass updates shadows once; the following SSAO normal pass reuses them.
  renderer.shadowMap.autoUpdate = false;
  const render = new WorldRenderPass(scene, camera);
  const rooms = createStaticRoomCulling(scene);
  const weaponCamera=new T.PerspectiveCamera(62,1,.025,8);
  weaponCamera.layers.set(1);
  const viewmodel=createWeaponScene(scene,camera,weaponCamera);
  const weaponPass=new WeaponPass(viewmodel.scene,weaponCamera);
  weaponPass.clear=false;weaponPass.clearDepth=true;
  const ao = new WorldOcclusionPass(scene, camera, 1, 1, 24);
  const air=mapId==='foundry'?new FoundryAir(ao.copyMaterial):undefined;
  const detailed=supportsCloseCombat(mapId);
  const hallShadows=renderer.shadowMap.type===T.PCFSoftShadowMap?foundryShadows(scene,sun):undefined;
  const hall=air&&scene.getObjectByName('Gießerei 13');
  render.hallDepth=!!hall;
  const surfaces=hall&&millSurfaces(hall);
  function registerSkeletons(root:T.Object3D){
    const unregister=render.skeletonUpdates.register(root),release=hallShadows?.registerCasters(root);
    return ()=>{release?.();unregister();};
  }
  const crowd=hall&&millCrowd(scene,registerSkeletons);
  // Outdoors we can reuse a tile only while the snapped light transform
  // is unchanged. Never reuse a depth value across different projections.
  const region=hallShadows&&millShadowRegion();
  const tile=region&&millShadowTile(renderer,scene,sun,region);
  const lastSun=new T.Matrix4();
  let unchangedLight=0;
  let stationary=false;
  if(region)renderer.domElement.addEventListener('webglcontextrestored',region.reset);
  if(detailed)renderer.setOpaqueSort(frontToBack);
  let seconds=0;
  render.afterWorld = () => {
    rooms.afterWorld();
    if(ao.enabled)air?.render(renderer,camera,sun,composer.readBuffer,seconds);
    if (ao.enabled) ao.worldRendered(renderer.info.render.frame);
  };
  ao.kernelRadius = .65;
  const bloom = new UnrealBloomPass(new T.Vector2(1, 1), .075, .3, 1.65);
  const smaa = new SMAAPass(1, 1);
  const sparseWeights=centreSmaa(smaa);
  skipRedundantSmaaClears(smaa,sparseWeights);
  // The edge detector writes two binary flags. RG8 stores both endpoints exactly;
  // the weights pass still uses the original linear filtering and half-float output.
  smaa.edgesRT.texture.format = T.RGFormat;
  smaa.edgesRT.texture.type = T.UnsignedByteType;
  const blendOutput='gl_FragColor = SMAANeighborhoodBlendingPS( vUv, vOffset, tColor, tDiffuse );';
  // Keep the old half-float write precision before converting HDR to display color.
  smaa.materialBlend.fragmentShader=smaa.materialBlend.fragmentShader.replace(blendOutput,`${blendOutput}
   gl_FragColor = vec4(unpackHalf2x16(packHalf2x16(gl_FragColor.rg)), unpackHalf2x16(packHalf2x16(gl_FragColor.ba)));
   #include <tonemapping_fragment>
   #include <colorspace_fragment>`);
  smaa.materialBlend.toneMapped=true;
  const fxaa=new ShaderPass(fxaaOutputShader);fxaa.material.toneMapped=true;
  const uhdBloom=new UhdBloom();
  uhdBloom.attach(smaa.materialBlend);
  const resolveUhd=uhdBloom.output();
  const temporal=new TemporalUpscale();
  const resolveTemporal=temporal.output();
  uhdBloom.attach(resolveTemporal.material);
  // Both AA passes write directly to the screen. Swapping here makes the next
  // world frame allocate a second full-size HDR target and depth attachment.
  fxaa.needsSwap=false;
  smaa.needsSwap=false;
  fxaa.setSize=(w:number,h:number)=>{fxaa.uniforms.resolution.value.set(1/Math.max(1,w),1/Math.max(1,h));};
  const pipeline=[render,ao,weaponPass,bloom,uhdBloom,fxaa,smaa,resolveUhd,temporal,resolveTemporal];
  const temporalPipeline=[render,ao,uhdBloom,temporal,weaponPass,resolveTemporal];
  // The composer receives physical pixels; changing viewport and DPR together must resize its targets only once.
  composer.setPixelRatio(1);
  let quality = initialQuality, width = 0, height = 0, ratio = 0;
  let resolutionScaling=true,resetScale=true;
  // Contact shading is low-frequency; its normal/depth buffers need fewer pixels
  // than the crisp full-resolution color/SMAA buffers.
  const resizeOcclusion = ao.setSize.bind(ao);
  ao.setSize = (w: number, h: number) => {
    const scale = quality === 'ultra' ? .75 : .5;
    resizeOcclusion(Math.max(1, Math.floor(w * scale)), Math.max(1, Math.floor(h * scale)));
  };
  let shadowExtent = 52;
  const sunOffset = sun.position.clone().sub(sun.target.position);
  const lightRotation = new T.Matrix4().lookAt(sunOffset, new T.Vector3(), T.Object3D.DEFAULT_UP);
  const inverseRotation = lightRotation.clone().invert();
  const shadowCenter = new T.Vector3();
  const governor=new ResolutionGovernor();
  const previousViewPosition=new T.Vector3(),previousViewRotation=new T.Quaternion();
  let quietViewSeconds=0;
  const gpuTiming=createGpuTiming(renderer.getContext() as WebGL2RenderingContext);
  const shadowCadence=new ShadowCadence();let timingFrame=0,timingEnabled=true;
  const receiverFrustum=createReceiverShadowFrustum(),lightFrustum=sun.shadow.getFrustum;
  const worldReceiverFootprint=createShadowMapFootprint();
  let clippedShadow:T.Frustum|undefined;
  const savedShadowScissor=new T.Vector4();
  sun.shadow.getFrustum=()=>clippedShadow??lightFrustum.call(sun.shadow);
  let frameCpuAverage=0;
  const frameState={shadowUpdated:false,resized:false,pixelRatio:0,gpuMs:undefined as number|undefined};
  scene.add(sun.target);
  Object.assign(sun.shadow.camera, {
    left: -shadowExtent, right: shadowExtent, top: shadowExtent, bottom: -shadowExtent,
    near: 1, far: 300,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00008;
  sun.shadow.normalBias = .035;

  function setQuality(value: GraphicsQuality) {
    quality = value;
    resetScale=true;gpuTiming.reset();timingFrame=0;shadowCadence.reset();frameCpuAverage=0;
    // Keep contact shadows in the performance profile on the two maps where
    // directional shadow updates exceed the outdoor frame budget.
    if(mapId==='alpine'||mapId==='frontline')sun.castShadow=quality!=='performance';
    const preset = graphicsPresets[quality];
    // Spend the automatic/performance shadow budget near the player. Spatial
    // world batches let the smaller light frustum actually reject distant work.
    // At 51.2 texels/metre the entire 75 m square, including the corners
    // oblique to the sun, fits a stationary atlas with the original density.
    region?.reset();
    tile?.reset();
    unchangedLight=0;
    stationary=!!air&&!!region&&quality==='uhd'&&renderer.capabilities.maxTextureSize>=6144;
    shadowExtent=stationary?60:preset.shadowExtent;
    Object.assign(sun.shadow.camera,{left:-shadowExtent,right:shadowExtent,top:shadowExtent,bottom:-shadowExtent});
    sun.shadow.camera.updateProjectionMatrix();
    const shadowSize = stationary?6144:Math.min(preset.shadowSize, renderer.capabilities.maxTextureSize);
    if (sun.shadow.mapSize.x !== shadowSize) {
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.shadow.mapSize.set(shadowSize, shadowSize);
    }
    hallShadows?.resize(shadowSize);
    ao.enabled = preset.ao;
    const depthNormals = (quality==='high'||isUhd(quality)||detailed&&quality==='ultra') && !renderer.capabilities.logarithmicDepthBuffer &&
      !renderer.capabilities.reverseDepthBuffer && ao.prepareWorldDepth(detailed,
        detailed&&quality==='uhd'&&renderer.extensions.has('EXT_color_buffer_float'));
    setWorldDepthTexture(composer.readBuffer, depthNormals);
    if (ao.enabled) ao.setNormalPrecision(!depthNormals&&detailQuality(quality)==='ultra');
    bloom.enabled = preset.bloom&&!isUhd(quality);
    bloom.strength=mapId==='foundry'?.24:.075;
    bloom.threshold=mapId==='foundry'?1.04:1.65;
    uhdBloom.enabled=isUhd(quality);
    temporal.enabled=resolveTemporal.enabled=quality==='temporal';
    uhdBloom.threshold=bloom.threshold;
    uhdBloom.setStrength(uhdBloom.enabled?bloom.strength:0);
    resolveUhd.enabled=false;
    fxaa.enabled=preset.antialias==='fxaa';smaa.enabled=preset.antialias==='smaa';
    // EffectComposer.setSize also touches disabled passes. Only the active preset owns full-size buffers.
    for(const pass of composer.passes){
      if(pass!==weaponPass&&!pass.enabled)pass.setSize(1,1);
    }
    composer.passes=temporal.enabled?temporalPipeline:pipeline.filter(pass=>pass===weaponPass||pass.enabled);
    ratio=0;

  }
  setQuality(quality);
  function warmup(object:T.Object3D,weapon=false){
    if(weapon)viewmodel.sync();
    if(object===scene)surfaces?.update();
    // Three chooses shader variants from the bound render target. Compile in
    // the same linear HDR target used by the world and viewmodel passes.
    const previous=renderer.getRenderTarget();
    renderer.setRenderTarget(composer.readBuffer);
    try{return renderer.compileAsync(object,weapon?weaponCamera:camera,weapon?viewmodel.scene:scene);}
    finally{renderer.setRenderTarget(previous);}
  }
  const warmedShadowSources=new Set<string>();
  const woundOwner=acquireWoundMaterial();
  let woundUploaded=false;
  function warmupWorldDraw(actorRoots:readonly T.Group[]=[],actorsOnly=false,shaderProbe?:T.Mesh){
    region?.reset();
    // compileAsync links colour programs. A tiny off-screen draw also
    // initializes vertex buffers, texture bindings and shadow depth programs.
    const target=composer.readBuffer,previous=renderer.getRenderTarget();
    const scissor=target.scissor.clone(),scissorTest=target.scissorTest;
    const shadowUpdate=renderer.shadowMap.needsUpdate;
    const uncull:T.Object3D[]=[],hidden:T.Object3D[]=[],extraLayer:T.Object3D[]=[];
    const cameraLayers=camera.layers.mask,uploadLayer=30;
    const wound=woundUploaded?undefined:new T.Mesh(createWoundGeometry('armR',.075),woundOwner.material);
    function enableUpload(object:T.Object3D){
      if(object.layers.test(camera.layers)&&!object.layers.isEnabled(uploadLayer)){
        object.layers.enable(uploadLayer);extraLayer.push(object);
      }
    }
    try{
      // The first spawn camera can face away from completed avatars. Upload their real skinned buffers now.
      for(const actor of actorRoots){
        for(const root of [actor.parent,actor])if(root&&!root.visible){root.visible=true;hidden.push(root);}
      }
      target.scissor.set(0,0,1,1);target.scissorTest=true;
      renderer.setRenderTarget(target);
      if(shaderProbe){shaderProbe.layers.mask=cameraLayers;scene.add(shaderProbe);}
      if(wound){
        wound.name='tissue-armR-warmup';wound.castShadow=wound.receiveShadow=true;
        wound.frustumCulled=false;wound.layers.mask=cameraLayers;
        camera.updateWorldMatrix(true,false);
        wound.position.set(-1+1/target.width,-1+1/target.height,0).unproject(camera);
        camera.getWorldQuaternion(wound.quaternion);wound.rotateX(Math.PI/2);
        wound.customDepthMaterial=woundOwner.uploadDepth();
        scene.add(wound);
      }
      // These shadow casters may arrive after the first shadow map or start outside its frustum.
      // Exercise one real mesh of each kind without unculling the entire map's shadows.
      const sources=[
        ['cover-crate-shadow-hulls','isInstancedMesh'],
        ['civilian-rocketbox-male-adult-03','isSkinnedMesh'],
        ['world-kar98k','isMesh'],
      ] as const;
      const prepared:string[]=[];
      const restoreDepth:(()=>void)[]=[];
      let weaponShadowDrawn=false;
      try{
        for(const [name,property] of sun.castShadow?sources:[]){
          if(warmedShadowSources.has(name))continue;
          const caster=scene.getObjectByName(name)?.getObjectByProperty(property,true);
          if(!(caster instanceof T.Mesh))continue;
          const culled=caster.frustumCulled,cast=caster.castShadow,mask=caster.layers.mask;
          restoreDepth.push(()=>{caster.frustumCulled=culled;caster.castShadow=cast;caster.layers.mask=mask;});
          if(name==='world-kar98k'){
            const before=caster.onBeforeShadow,after=caster.onAfterShadow;
            // Three shares the opaque depth material. Recheck its texture/side key
            // for this draw and for the next caster that uses the same material.
            caster.onBeforeShadow=function(...args){before.apply(this,args);args[5].needsUpdate=true;};
            caster.onAfterShadow=function(...args){after.apply(this,args);args[5].needsUpdate=true;weaponShadowDrawn=true;};
            restoreDepth.push(()=>{caster.onBeforeShadow=before;caster.onAfterShadow=after;});
          }
          caster.frustumCulled=false;caster.castShadow=true;caster.layers.mask|=camera.layers.mask;
          for(let node:T.Object3D|null=caster;node;node=node.parent){
            if(!node.visible){const hiddenNode=node;node.visible=true;restoreDepth.push(()=>{hiddenNode.visible=false;});}
          }
          prepared.push(name);
        }
        if(sun.castShadow&&(wound||prepared.length||(!actorsOnly&&!sun.shadow.map))){
          renderer.shadowMap.needsUpdate=true;
          renderer.render(scene,camera);
          prepared.forEach(name=>{if(name!=='world-kar98k'||weaponShadowDrawn)warmedShadowSources.add(name);});
        }
      }finally{for(const restore of restoreDepth)restore();}
      withBodyDistanceUpload(actorRoots,()=>{
        if(actorsOnly){
          if(wound)enableUpload(wound);
          if(shaderProbe)enableUpload(shaderProbe);
          for(const actor of actorRoots)actor.traverseVisible(enableUpload);
          scene.traverseVisible(object=>{if(object instanceof T.Light)enableUpload(object);});
          camera.layers.set(uploadLayer);
        }
        scene.traverseVisible(object=>{
          if(object instanceof T.Mesh&&object.layers.test(camera.layers)&&object.frustumCulled){uncull.push(object);object.frustumCulled=false;}
        });
        renderer.shadowMap.needsUpdate=false;
        renderer.render(scene,camera);
        if(wound)woundUploaded=true;
      });
    }finally{
      shaderProbe?.removeFromParent();
      if(wound){wound.removeFromParent();wound.geometry.dispose();}
      camera.layers.mask=cameraLayers;
      for(const object of extraLayer)object.layers.disable(uploadLayer);
      for(const object of hidden)object.visible=false;
      for(const object of uncull)object.frustumCulled=true;
      target.scissor.copy(scissor);target.scissorTest=scissorTest;
      renderer.setRenderTarget(previous);
      renderer.shadowMap.needsUpdate=shadowUpdate;
    }
  }
  return {
    setQuality,
    resetHistory:()=>temporal.reset(),
    registerWorldRig(root:T.Object3D){
      const unregister=registerSkeletons(root),release=crowd?.register(root);
      return ()=>{release?.();unregister();};
    },
    setResolutionScaling(value:boolean){resolutionScaling=value;resetScale=true;},
    setTimingEnabled(value:boolean){timingEnabled=value;gpuTiming.reset();timingFrame=0;},
    frameState,
    warmup,warmupWorldDraw,
    weaponFov:()=>weaponCamera.fov,
    stats:()=>({quality,shadowCache:region&&{unchangedLight,valid:region.valid,blocker:region.blocker,
      revision:region.revision,fixed:region.fixed.size,moving:region.moving.length,tile:tile&&{...tile.stats}},
      antialias:temporal.enabled?'temporal':resolveUhd.enabled?'ssaa':fxaa.enabled?'fxaa':'smaa',
      aaPasses:Number(temporal.enabled)+Number(resolveUhd.enabled)+Number(fxaa.enabled)+Number(smaa.enabled),
      worldWidth:composer.readBuffer.width,worldHeight:composer.readBuffer.height,
      scale:ratio/Math.max(.01,renderPixelRatio(quality,window.devicePixelRatio,width,height)),pixelRatio:ratio,gpuMs:gpuTiming.state.ms}),
    render(dt: number,aimBlend=0,adaptive=true,cpuMs?:number,frameSeconds=dt,viewport?:{width:number;height:number},weaponVisible=true,occlusionFar=camera.far,skyOccluded=false) {
      const w = Math.max(1, viewport?.width??renderer.domElement.clientWidth);
      const h = Math.max(1, viewport?.height??renderer.domElement.clientHeight);
      // A few asynchronous samples/second are enough for the quality governor;
      // avoid querying the driver on every rendered frame.
      const currentTimingFrame=timingFrame++;
      if(timingEnabled&&currentTimingFrame%4===0)gpuTiming.poll();
      frameState.gpuMs=gpuTiming.state.ms;
      const adaptiveQuality=quality==='auto'||quality==='performance';
      const baseRatio=renderPixelRatio(quality,window.devicePixelRatio,w,h);
      const performanceScale=mapId==='alpine'?.75:mapId==='frontline'?.8:1;
      if(resetScale||w!==width||h!==height){
        const initialScale=initialResolutionScale(quality,baseRatio,w,h);
        governor.reset(quality==='performance'?Math.min(initialScale,performanceScale):initialScale);
        resetScale=false;quietViewSeconds=0;
      }
      let scale=1;
      if(adaptiveQuality&&resolutionScaling){
        // A buffer allocation can stall presentation. Raise detail after the view settles.
        const sampleTime=Number.isFinite(frameSeconds)?Math.min(.05,Math.max(0,frameSeconds)):0;
        const moved=previousViewPosition.distanceToSquared(camera.position)>(.8*sampleTime)**2 ||
          Math.abs(previousViewRotation.dot(camera.quaternion))<Math.cos(.275*sampleTime);
        quietViewSeconds=moved?0:Math.min(.3,quietViewSeconds+sampleTime);
        previousViewPosition.copy(camera.position);
        previousViewRotation.copy(camera.quaternion);
        scale=governor.update(frameSeconds,!document.hidden&&adaptive,gpuTiming.state.ms,cpuMs,quietViewSeconds>=.3);
        // A quiet view in the freight district can be followed by a much
        // busier sprint down the open road. Keep headroom for that transition.
        if(mapId==='frontline'&&quality==='performance')scale=Math.min(scale,performanceScale);
      }
      // Keep the image legible without cancelling adaptive scaling in
      // smaller windows. The HUD is still drawn at native resolution.
      const nextRatio = Math.max(Math.min(baseRatio*.8,540/h),baseRatio*scale);
      // When the display resolves at least two samples per axis, the browser
      // already downsamples the 4K colour buffer. Keep SMAA at native resolution.
      const supersampled=quality==='uhd'&&nextRatio>=2*(window.devicePixelRatio||1);
      if(supersampled!==resolveUhd.enabled){
        resolveUhd.enabled=supersampled;smaa.enabled=!supersampled;
        if(supersampled)smaa.setSize(1,1);
        composer.passes=pipeline.filter(pass=>pass===weaponPass||pass.enabled);ratio=0;
      }
      frameState.resized=w!==width||h!==height||ratio!==nextRatio;frameState.pixelRatio=nextRatio;
      if (w !== width || h !== height || ratio !== nextRatio) {
        width=w;height=h;ratio=nextRatio;
        // Three floors both dimensions. Guard against 3839.999… at 16:9.
        renderer.setDrawingBufferSize(w,h,isUhd(quality)?ratio+1e-12:ratio);
        camera.aspect=w/h;
        camera.updateProjectionMatrix();
        const divisor=temporal.enabled?2:1;
        composer.setSize(Math.ceil(renderer.domElement.width/divisor),Math.ceil(renderer.domElement.height/divisor));
        validateWorldDepthTexture(renderer, composer.readBuffer);
      }
      if(ao.enabled){
        // SSAOPass r170 caches projection on resize; scoped FOV and indoor far clipping change it independently.
        const uniforms=ao.ssaoMaterial.uniforms;
        if(!uniforms.cameraProjectionMatrix.value.equals(camera.projectionMatrix)){
          uniforms.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
          uniforms.cameraInverseProjectionMatrix.value.copy(camera.projectionMatrixInverse);
        }
        uniforms.cameraNear.value=ao.depthRenderMaterial.uniforms.cameraNear.value=camera.near;
        uniforms.cameraFar.value=ao.depthRenderMaterial.uniforms.cameraFar.value=camera.far;
        // SSAO compares normalized depth intervals. Keep the old world-space
        // distances when a closed interior shortens the perspective frustum.
        const depthScale=(occlusionFar-camera.near)/(camera.far-camera.near);
        ao.minDistance=.001*depthScale;
        ao.maxDistance=.025*depthScale;
      }
      // Snap in LIGHT space, not world space, so shadows remain stable while moving.
      if(cpuMs!==undefined&&Number.isFinite(cpuMs))frameCpuAverage+=(Math.min(50,cpuMs)-frameCpuAverage)*.1;
      const updateShadow=sun.castShadow&&shadowCadence.update(dt,quality==='temporal'?quality:detailQuality(quality),quality==='performance'||quality==='auto'&&(scale<=.9||frameCpuAverage>13));
      frameState.shadowUpdated=updateShadow;
      if(updateShadow){
        const texel = shadowExtent * 2 / sun.shadow.mapSize.x;
        if(stationary)shadowCenter.set(0,0,0);
        else shadowCenter.copy(camera.position).applyMatrix4(inverseRotation);
        shadowCenter.x = Math.round(shadowCenter.x / texel) * texel;
        shadowCenter.y = Math.round(shadowCenter.y / texel) * texel;
        // Stabilize the light's origin along its axis too. Breathing and small
        // recoil offsets otherwise invalidate the static depth on every frame.
        if(quality==='uhd')shadowCenter.z=Math.round(shadowCenter.z/texel)*texel;
        shadowCenter.applyMatrix4(lightRotation);
        sun.target.position.copy(shadowCenter);
        sun.position.copy(shadowCenter).add(sunOffset);
        sun.target.updateMatrixWorld();
      }
      renderer.info.reset();
      surfaces?.update();
      renderer.shadowMap.needsUpdate = updateShadow;
      weaponPass.enabled=weaponVisible;
      const fov=62-12*aimBlend;
      if(weaponCamera.aspect!==camera.aspect||weaponCamera.fov!==fov){
        weaponCamera.aspect=camera.aspect;weaponCamera.fov=fov;weaponCamera.updateProjectionMatrix();
      }
      if(weaponVisible||ao.enabled)camera.updateWorldMatrix(true,false);
      if(weaponVisible){
        camera.matrixWorld.decompose(weaponCamera.position,weaponCamera.quaternion,weaponCamera.scale);
        weaponCamera.updateMatrixWorld();
        viewmodel.sync();
      }
      if(timingEnabled&&adaptiveQuality&&adaptive&&currentTimingFrame%17===0)gpuTiming.begin();
      // These presets refresh the map on every frame, including the first view back outside.
      let restrictedTarget:T.WebGLRenderTarget|undefined;
      const before=scene.onBeforeRender;
      if(quality==='high'||quality==='ultra'||quality==='uhd'){
        sun.updateWorldMatrix(true,false);
        sun.shadow.updateMatrices(sun);
        const full=lightFrustum.call(sun.shadow);
        // Cover biased receiver positions and every PCFSoft tap before restricting writes.
        const padding=Math.abs(sun.shadow.normalBias)+3*shadowExtent*2/sun.shadow.mapSize.x;
        const weaponReceiver=weaponVisible?weaponCamera:undefined;
        clippedShadow=stationary?full:camera.far<shadowExtent
          ?receiverFrustum(full,camera,weaponReceiver,padding)
          :worldReceiverFootprint(full,camera,weaponReceiver,padding,shadowExtent*2);
        const target=sun.shadow.map;
        if(quality==='uhd'&&!stationary&&region){
          if(lastSun.equals(sun.shadow.matrix))unchangedLight++;
          else{
            if(unchangedLight>=3)region.reset();
            unchangedLight=0;lastSun.copy(sun.shadow.matrix);
          }
        }
        // Continue using the ordinary receiver footprint while moving.
        // On the first stable frame the region tracker requests a full fill.
        const reuse=stationary||(quality==='uhd'&&unchangedLight>=3);
        if(reuse&&region&&target&&!target.scissorTest&&!renderer.xr.isPresenting){
          // Wait for the final instance matrices. Shadow and colour share
          // one pose, and the light still renders every simulation frame.
          scene.onBeforeRender=function(...args){
            before.apply(this,args);
            if(restrictedTarget||!renderer.shadowMap.needsUpdate)return;
            const tracked=region.update(scene,camera,full,sun.shadow.matrix,shadowExtent*2,target.width);
            if(stationary||region.valid)clippedShadow=tracked;
            if(!clippedShadow)return;
            savedShadowScissor.copy(target.scissor);
            setReceiverShadowScissor(target.scissor,full,clippedShadow,target.width,target.height,shadowExtent*2);
            target.scissorTest=true;
            restrictedTarget=target;
            if(region.valid)tile?.begin(full);
          };
        }else if(target&&!target.scissorTest){
          if(reuse)region?.reset();
          savedShadowScissor.copy(target.scissor);
          setReceiverShadowScissor(target.scissor,full,clippedShadow,target.width,target.height,shadowExtent*2);
          target.scissorTest=true;
          restrictedTarget=target;
        }
      }
      const sky=scene.background;
      if(skyOccluded)scene.background=null;
      try{
        const compactFreight=mapId==='frontline'&&quality==='performance';
        if((ao.enabled||compactFreight)&&!renderer.xr.isPresenting)
          rooms.begin(camera,updateShadow?clippedShadow:undefined,quality==='high'||isUhd(quality)||compactFreight);
        render.groupActorUpdates=true;
        if(!renderer.xr.isPresenting&&!scene.overrideMaterial)crowd?.begin();
        if(temporal.enabled){
          temporal.begin(camera,composer.readBuffer,frameSeconds);
          const uniforms=ao.ssaoMaterial.uniforms;
          uniforms.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
          uniforms.cameraInverseProjectionMatrix.value.copy(camera.projectionMatrixInverse);
        }
        seconds+=dt;
        composer.render(dt);
      }catch(error){
        region?.reset();
        throw error;
      }finally{
        scene.onBeforeRender=before;
        tile?.end();
        crowd?.end();
        temporal.end();
        render.groupActorUpdates=false;
        rooms.restore();
        if(skyOccluded)scene.background=sky;
        if(restrictedTarget){restrictedTarget.scissor.copy(savedShadowScissor);restrictedTarget.scissorTest=false;}
        clippedShadow=undefined;gpuTiming.end();
      }
    },
    dispose() {
      woundOwner.release();
      air?.dispose();
      surfaces?.dispose();
      crowd?.dispose();
      tile?.dispose();
      if(region)renderer.domElement.removeEventListener('webglcontextrestored',region.reset);
      hallShadows?.dispose();
      sun.shadow.getFrustum=lightFrustum;
      for (const pass of pipeline) pass.dispose();
      // r170's SSAOPass.dispose omits these owned GPU resources.
      ao.noiseTexture.dispose();
      ao.ssaoMaterial.dispose();
      composer.dispose();
      gpuTiming.dispose();
      viewmodel.dispose();
      sun.shadow.dispose();
      scene.remove(sun.target);
    },
  };
}
