import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {WebGLShadowMap} from 'three/src/renderers/webgl/WebGLShadowMap.js';
import {foundryShadows} from '../client/foundryShadows';
import {FoundryAir} from '../client/foundryAir';
import {installPointLightCutoff} from '../client/pointLightCutoff';
import {installDirectionalShadowCutoff} from '../client/directionalShadowCutoff';

test('foundry keeps the four PCF comparisons, updates the reciprocal on resize and retains nonquadratic falloff',()=>{
 const original=T.ShaderChunk.lights_fragment_begin;
 const material=new T.MeshStandardMaterial(),mesh=new T.Mesh(new T.BoxGeometry(),material);
 mesh.receiveShadow=true;
 const scene=new T.Scene(),sun=new T.DirectionalLight();
 scene.add(mesh);
 installDirectionalShadowCutoff();
 installPointLightCutoff();
 const hall=foundryShadows(scene,sun);
 try{
  assert.ok(hall);
  const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
  material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0],{} as T.WebGLRenderer);
  const {fragmentShader:fs}=shader;
  assert.equal(fs.match(/millProject\(sampleDir\)/g)?.length,1);
  assert.match(fs,/millSample\(envMap,projected,mipInt\)/);
  assert.match(fs,/millSample\(envMap,projected,mipInt\+1\.0\)/);
  assert.ok(fs.includes('mix( color0, color1, mipF )'));
  assert.ok(fs.includes('reflectVec * mat3(viewMatrix)'));
  assert.ok(fs.includes('envMapRotation * reflectVec, roughness'));
  assert.ok(fs.includes('normal * mat3(viewMatrix)'));
  assert.ok(!fs.includes('getUV( direction, face )'));
  assert.equal(fs.match(/texture\(hallDepth,/g)?.length,4);
  assert.match(fs,/dot\(geometryNormal,pointOffset\)>0\./);
  assert.match(fs,/if\(pointLight.decay==2\.\)/);
  assert.match(fs,/else\{\s*getPointLightInfo/);
  const reciprocal=(shader.uniforms as Record<string,T.IUniform>).hallTexel;
  for(const size of [1024,1536,2048,3072,4096]){
   hall.resize(size);
   assert.equal(reciprocal.value,1/size);
   for(let j=0;j<=800;j++){
    const u=j/800,t=u*size+.5,f=t%1,base=Math.floor(t)-.5;
    const offsets=[base-(1-f)/(2-f),base+1+f/(1+f)];
    for(const offset of offsets)assert.ok(Math.abs(offset/size-offset*reciprocal.value)<1e-14);
   }
  }
 }finally{
  hall?.dispose();sun.shadow.dispose();material.dispose();mesh.geometry.dispose();
  T.ShaderChunk.lights_fragment_begin=original;
 }
});

test('inverse-square point lighting retains the stock cutoff, including its near clamp',()=>{
 for(const range of [0,12,17])for(const d of [0,.001,.1,.235,1.71,7.3,11.99,12,16.9,17,25]){
  const d2=d*d;
  const stock=1/Math.max(Math.pow(d,2),.01)*(range>0?Math.max(0,1-Math.pow(d/range,4))**2:1);
  const fast=1/Math.max(d2,.01)*(range>0?Math.max(0,1-(d2/(range*range))**2)**2:1);
  assert.ok(Math.abs(stock-fast)<1e-12);
 }
});

test('twenty jittered air positions retain both thermal volumes, including their boundaries',()=>{
 const composite=new T.ShaderMaterial(),air=new FoundryAir(composite);
 const sun=new T.DirectionalLight(),world=new T.WebGLRenderTarget(3840,2160);
 sun.shadow.map=new T.WebGLRenderTarget(4096,4096);
 world.depthTexture=new T.DepthTexture(3840,2160);
 let source='';
 const renderer={xr:{isPresenting:false},autoClear:true,getRenderTarget:()=>world,setRenderTarget(){},
  render(mesh:T.Mesh<T.BufferGeometry,T.ShaderMaterial>){source=mesh.material.fragmentShader;}
 } as unknown as T.WebGLRenderer;
 try{
  air.render(renderer,new T.PerspectiveCamera(),sun,world,0);
  assert.match(source,/const int count=20;/);
  assert.match(source,/x<2\.39\|\|x>31\.29/);
  assert.match(source,/if\(lit\+heat>0\.\)/);
  assert.match(source,/sampleAt\+=stride;projected\+=stepLight;/);
  for(const x of [0,.19,1/.42,2.38,2.39,3,14,31.29,35-1/.27,31.3,33,35,37,35+1/.27]){
   for(const y of [0,2.6,3.7,5,11])for(const z of [-8,-1,0,.7,1/.52,8,14]){
    const a=((x-35)*.27)**2+((y-2.6)*.31)**2+(z*.125)**2;
    const b=(x*.42)**2+((y-3.7)*.52)**2+(z*.52)**2;
    const old=Math.max(0,1-Math.min(a,b));
    const selected=x<2.39||x>31.29?Math.max(0,1-(x<2.39?b:a)):0;
    assert.equal(selected,old);
   }
  }
 }finally{air.dispose();world.dispose();sun.shadow.dispose();composite.dispose();}
});

test('foundry keeps the directional shadow submissions and avoids repeated vertex format changes per depth material',()=>{
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(),sun=new T.DirectionalLight();
 const rig=new T.Group(),geometry=new T.BoxGeometry(),map=new T.Texture();
 const paint=new T.MeshStandardMaterial({map}),metal=new T.MeshStandardMaterial({shadowSide:T.DoubleSide});
 const tinted=new T.InstancedMesh(geometry,paint,1);
 tinted.setColorAt(0,new T.Color(0.7,0.8,0.9));
 scene.add(new T.Mesh(geometry,paint),new T.InstancedMesh(geometry,metal,1),tinted);
 rig.add(new T.SkinnedMesh(geometry,[paint,metal]),new T.Mesh(geometry,metal),new T.SkinnedMesh(geometry,paint));
 for(const mesh of [...scene.children,...rig.children]){mesh.castShadow=true;mesh.frustumCulled=false;}
 scene.add(rig);
 const draws:unknown[]=[],formats=new Map<T.Material,string>();
 let changes=0;
 // Let the installed WebGLShadowMap perform the real traversal, material
 // selection and group handling. Only the GL submission is a recording stub.
 const noop=()=>{};
 const renderer={
  getRenderTarget:()=>null,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,setRenderTarget:noop,clear:noop,
  state:{setBlending:noop,setScissorTest:noop,viewport:noop,buffers:{color:{setClear:noop},depth:{setTest:noop}}},
  renderBufferDirect(_:unknown,_scene:unknown,g:T.BufferGeometry,depth:T.MeshDepthMaterial,mesh:T.Mesh,group:unknown){
   const format=mesh instanceof T.InstancedMesh?(mesh.instanceColor?'tinted':'plain'):mesh.type;
   if(formats.has(depth)&&formats.get(depth)!==format)changes++;
   formats.set(depth,format);
   draws.push([mesh.id,g.id,group,depth.type,depth.depthPacking,depth.side,depth.map?.id,depth.alphaTest]);
  },
 };
 type Args=ConstructorParameters<typeof WebGLShadowMap>;
 const shadows=new WebGLShadowMap(renderer as unknown as Args[0],
  {update:(mesh:T.Mesh)=>mesh.geometry} as Args[1],{maxTextureSize:4096} as Args[2]);
 shadows.enabled=true;shadows.type=T.PCFSoftShadowMap;
 function frame(){
  shadows.render([sun],scene,camera);
  draws.length=0;changes=0;
  shadows.render([sun],scene,camera);
  return draws.splice(0);
 }
 const original=frame();
 assert.equal(original.length,7);
 assert.equal(changes,6);
 scene.remove(rig);
 const hall=foundryShadows(scene,sun)!;
 scene.add(rig);
 const unregister=hall.registerCasters(rig);
 try{
  assert.deepEqual(frame(),original);
  assert.equal(changes,0);
 }finally{
  unregister();hall.dispose();sun.shadow.dispose();
  geometry.dispose();map.dispose();paint.dispose();metal.dispose();
 }
});

test('foundry leaves custom and cutout casters alone and releases only its own depth materials',()=>{
 const scene=new T.Scene(),sun=new T.DirectionalLight(),geometry=new T.BoxGeometry();
 const opaque=new T.MeshStandardMaterial(),masked=new T.MeshStandardMaterial({alphaTest:.5});
 const skin=new T.SkinnedMesh(geometry,opaque),cutout=new T.SkinnedMesh(geometry,[opaque,masked]);
 const custom=new T.SkinnedMesh(geometry,opaque),replacement=new T.MeshDepthMaterial();
 custom.customDepthMaterial=replacement;
 for(const mesh of [skin,cutout,custom]){mesh.castShadow=true;scene.add(mesh);}
 const hall=foundryShadows(scene,sun)!;
 const depth=skin.customDepthMaterial;
 assert.ok(depth instanceof T.MeshDepthMaterial);
 assert.equal(depth.depthPacking,T.RGBADepthPacking);
 assert.equal(cutout.customDepthMaterial,undefined);
 assert.equal(custom.customDepthMaterial,replacement);
 let disposed=0;
 depth.addEventListener('dispose',()=>disposed++);
 const extra=hall.registerCasters(skin);
 extra();extra();
 assert.equal(skin.customDepthMaterial,depth);
 const actor=new T.SkinnedMesh(geometry,opaque);
 actor.castShadow=true;
 const release=hall.registerCasters(actor);
 assert.equal(actor.customDepthMaterial,depth);
 actor.customDepthMaterial=replacement;
 release();
 assert.equal(actor.customDepthMaterial,replacement);
 hall.dispose();
 assert.equal(skin.customDepthMaterial,undefined);
 assert.equal(disposed,1);
 replacement.dispose();opaque.dispose();masked.dispose();geometry.dispose();
});
