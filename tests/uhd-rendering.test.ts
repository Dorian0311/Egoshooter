import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {UhdBloom} from '../client/uhdBloom';
import {TemporalUpscale,temporalTransform} from '../client/temporalUpscale';
import {isUhd,detailQuality,parseGraphicsQuality,renderPixelRatio} from '../client/graphicsSettings';
import {bakeMillFloor} from '../client/foundryLighting';
import {shadeMillPaving} from '../client/foundry';
import {bodySupports,createContactShadows} from '../client/contactShadows';
import {getWorld} from '../shared/world';
import {FoundryAir,frontToBack} from '../client/foundryAir';
import {foundryShadows} from '../client/foundryShadows';
import {foundrySparks} from '../client/foundrySparks';
import {installDirectionalShadowCutoff} from '../client/directionalShadowCutoff';
import {gpuSample,standbyDuring,supplyDuring} from './uhd-hardware';

test('GPU readings distinguish the core, memory, active cap and reference budget with optional sensors',()=>{
 const hot=gpuSample('1312, 99, 60, 14.91, Active, Active, Not Active, Not Active, Not Active, 1678, 810, 6001, 88, 15.00, 30.00, P5');
 assert.deepEqual([hot.clock,hot.memClock,hot.memMax,hot.memBusy,hot.vram],[1312,810,6001,88,1678]);
 assert.deepEqual([hot.limit,hot.nominal,hot.w,hot.state,hot.cap,hot.thermal],[15,30,14.91,'P5',true,true]);
 const bare=gpuSample('822, 45, 70, [N/A], Not Active, Not Active, Active, Not Active, Active, 808');
 assert.ok(Number.isNaN(bare.memClock)&&Number.isNaN(bare.limit)&&Number.isNaN(bare.w));
 assert.equal(bare.c,70);assert.ok(bare.thermal&&bare.slow);
});

test('power traces distinguish actual cable events from enforced GPU limits and ignore earlier boots',()=>{
 const time=Date.UTC(2026,0,1);
 const event=(at:number,ac?:boolean)=>`<Event><EventID>${ac===undefined?12:105}</EventID><TimeCreated SystemTime='${new Date(time+at).toISOString()}'/>`+
  (ac===undefined?'':`<Data Name='AcOnline'>${ac}</Data>`)+'</Event>';
 const read=(xml:string)=>supplyDuring(xml,time,time+3000);
 assert.equal(read(''),undefined);
 assert.equal(read(event(5000,false)+event(-1,true)),'Netz');
 assert.equal(read(event(0,false)+event(-40,true)),'Akku');
 assert.equal(read(event(2999,true)+event(2000,false)+event(-500,true)),'Wechsel');
 assert.equal(read(event(1000,true)+event(-2,true)),'Netz');
 assert.equal(read(event(-25)+event(-500,true)),undefined);
 assert.equal(read(event(2500,false)),undefined);
});

test('standby diagnostics use only transitions relevant to the sampled interval',()=>{
 const time=Date.UTC(2026,0,1);
 const event=(id:number,offset:number)=>`<Event><System><EventID>${id}</EventID><TimeCreated SystemTime='${new Date(time+offset).toISOString()}'/></System></Event>`;
 const measure=(xml:string)=>standbyDuring(xml,time,time+3000);
 assert.equal(measure(''),undefined);
 assert.equal(measure(event(507,3500)+event(506,-100)),true);
 assert.equal(measure(event(507,-500)+event(506,-1000)),false);
 assert.equal(measure(event(507,900)+event(506,300)),true);
 assert.equal(measure(event(12,-100)+event(506,-300)),false);
 assert.equal(measure(event(506,3001)),undefined);
});

test('both 4K modes preserve detail and aspect ratio with a bounded output size',()=>{
 for(const mode of ['uhd','temporal'] as const){
  assert.equal(parseGraphicsQuality(mode),mode);
  assert.equal(detailQuality(mode),'ultra');
  assert.equal(isUhd(mode),true);
  for(const [w,h] of [[1920,1080],[1440,810],[7680,4320],[1600,1200],[720,1280]]){
   const ratio=renderPixelRatio(mode,1.25,w,h);
   assert.ok(Math.max(w,h)*ratio<=3840&&Math.min(w,h)*ratio<=2160);
   if(w/h===16/9)assert.equal(w*ratio,3840);
  }
 }
});

test('each 2x2 subpixel is sampled, the output receives a complete history and camera state is restored',()=>{
 const camera=new T.PerspectiveCamera(73,16/9,.08,350);
 camera.position.set(1,1.62,4);camera.lookAt(-.15,1.5,-1);camera.updateMatrixWorld(true);
 const projection=camera.projectionMatrix.clone(),inverse=camera.projectionMatrixInverse.clone();
 const world=new T.WebGLRenderTarget(1920,1080),next=new T.WebGLRenderTarget();
 world.depthTexture=new T.DepthTexture(1920,1080);
 const temporal=new TemporalUpscale(),output=temporal.output();
 temporal.setSize(world.width,world.height);
 const offsets=new Set<string>(),reused:boolean[]=[],results=new Set<T.Texture>();
 let target:T.WebGLRenderTarget|null=null;
 const renderer={
  autoClear:true,getClearColor(){},getClearAlpha:()=>1,setClearColor(){},clear(){},
  setRenderTarget(t:T.WebGLRenderTarget){target=t;},
  render(mesh:T.Mesh<T.BufferGeometry,T.ShaderMaterial>){
   const uniforms=mesh.material.uniforms;
   assert.equal(target?.width,3840);assert.equal(target?.height,2160);
   assert.notEqual(target?.texture,uniforms.previous.value);
   reused.push(uniforms.reuse.value);
  },
 } as unknown as T.WebGLRenderer;
 for(let i=0;i<6;i++){
  if(i===4){camera.position.x+=4;camera.updateMatrixWorld(true);}
  if(i===5)temporal.reset();
  temporal.begin(camera,world,1/60);
  offsets.add([8,9].map(n=>Math.sign(camera.projectionMatrix.elements[n])).join('/'));
  temporal.render(renderer,next,world);
  results.add(output.material.uniforms.worldHdr.value);
  temporal.end();
  assert.ok(camera.projectionMatrix.equals(projection));
  assert.ok(camera.projectionMatrixInverse.equals(inverse));
  assert.equal(renderer.autoClear,true);
 }
 assert.equal(offsets.size,4);assert.equal(results.size,2);
 assert.deepEqual(reused,[false,true,true,true,false,false]);
 output.dispose();temporal.dispose();world.depthTexture.dispose();world.dispose();next.dispose();
});

test('reprojection tracks the same surface under translation, pan and zoom',()=>{
 const camera=new T.PerspectiveCamera(61,16/9,.08,350);
 camera.position.set(-4,1.63,.8);camera.lookAt(12,1,1);camera.updateMatrixWorld(true);
 const previous=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 const point=new T.Vector3(4,2,1.2),expected=point.clone().project(camera);
 camera.position.z+=.8;camera.rotateY(.22);camera.fov=49;
 camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
 const actual=point.clone().project(camera).applyMatrix4(temporalTransform(new T.Matrix4(),previous,camera));
 assert.ok(expected.distanceTo(actual)<1e-10);
});

test('UHD bloom accumulates only in the pyramid, then shares output before tone mapping',()=>{
 const bloom=new UhdBloom(),source=new T.WebGLRenderTarget(3840,2160),write=new T.WebGLRenderTarget();
 const widths:number[]=[];
 const renderer={autoClear:true,setRenderTarget(target:T.WebGLRenderTarget){
  assert.notEqual(target,source);assert.notEqual(target,write);widths.push(target.width);
 },render(){}} as unknown as T.WebGLRenderer;
 const output=bloom.output();
 bloom.setSize(3840,2160);bloom.setStrength(.24);bloom.render(renderer,write,source);
 assert.deepEqual(widths,[960,480,240,120,60,30,60,120,240,480,960]);
 assert.ok(renderer.autoClear);
 assert.equal(output.material.uniforms.lensGlow.value,bloom.texture);
 const fragment=output.material.fragmentShader;
 assert.ok(fragment.indexOf('texture2D(lensGlow')<fragment.indexOf('#include <tonemapping_fragment>'));
 assert.ok(output.material.uniforms.lensGain.value>0);
 bloom.setStrength(0);assert.equal(output.material.uniforms.lensGain.value,0);
 bloom.dispose();output.dispose();source.dispose();write.dispose();
});

test('foundry contact shading matches solid cover and follows the planted boot',()=>{
 const world=getWorld('foundry'),size=512;
 const mask=bakeMillFloor(world,size),pixels=mask.image.data;
 const at=(x:number,z:number)=>pixels[4*(Math.floor((x/75+.5)*size)+size*Math.floor((z/75+.5)*size))];
 assert.ok(at(8,4.5)<at(8,0)*.35);
 mask.dispose();
 const scene=new T.Scene(),feet=createContactShadows(scene,world.buildings,world),ankle=new T.Bone();
 const mesh=scene.getObjectByName('actor-contact-shadows') as T.InstancedMesh;
 ankle.position.set(2,.076,4);feet.begin();feet.boot(ankle,0);feet.end();
 assert.equal(mesh.count,1);
 const matrix=new T.Matrix4();mesh.getMatrixAt(0,matrix);
 assert.equal(matrix.elements[12],2);assert.ok(Math.abs(matrix.elements[14]-3.94)<1e-5);
 ankle.position.y=.4;feet.begin();feet.boot(ankle,0);feet.end();
 assert.equal(mesh.count,0);
 feet.dispose();assert.equal(scene.children.length,0);
});

test('one mark per boot transfers weight from heel to forefoot under rotation and lift',()=>{
 const world=getWorld('foundry'),scene=new T.Scene(),feet=createContactShadows(scene,world.buildings,world);
 const ankle=new T.Bone(),root=new T.Group();root.add(ankle);scene.add(root);
 root.rotation.y=Math.PI/2;root.position.set(1,0,3);
 const mesh=scene.getObjectByName('actor-contact-shadows') as T.InstancedMesh;
 const weight=mesh.geometry.getAttribute('contact'),matrix=new T.Matrix4();
 try{
  for(const pitch of [-.88,0,.68]){
   ankle.rotation.x=pitch;
   const down=Math.sin(pitch)*.04,up=-Math.sin(pitch)*.16;
   ankle.position.y=.071*Math.cos(pitch)+Math.max(down,up);
   feet.begin();feet.actor(1,0,3);feet.boot(ankle,0);feet.end();
   assert.equal(mesh.count,2);assert.ok(weight.getY(0)<0);
   const heel=weight.getX(1),toe=weight.getY(1);
   assert.ok(Math.max(heel,toe)>.67);
   if(pitch<0)assert.ok(heel<.04&&toe>.65);
   else if(pitch>0)assert.ok(toe<.17&&heel>.65);
   else assert.equal(heel,toe);
   mesh.getMatrixAt(1,matrix);
   assert.ok(Math.abs(matrix.elements[14]-3)<1e-5);
   assert.ok(Math.abs(matrix.elements[12]-(1-.071*Math.sin(pitch)-.06*Math.cos(pitch)))<1e-5);
  }
 }finally{feet.dispose();}
});

test('body supports follow bent limbs, exclude missing ones and retain a baked footprint after a turn',()=>{
 const world=getWorld('foundry'),scene=new T.Scene(),contacts=createContactShadows(scene,world.buildings,world);
 const model=new T.Group(),elbow=new T.Bone(),knee=new T.Bone();
 elbow.name='lowerarm01.L';elbow.position.set(-.31,.087,.33);
 knee.name='lowerleg01.R';knee.position.set(.13,.096,-.47);model.add(elbow,knee);
 const live=bodySupports(model),baked=bodySupports(model,true);
 const mesh=scene.getObjectByName('actor-contact-shadows') as T.InstancedMesh;
 const channel=mesh.geometry.getAttribute('contact'),matrix=new T.Matrix4();
 try{
  contacts.begin();contacts.body(live,0,0,0);contacts.end();
  assert.equal(mesh.count,2);assert.equal(channel.getY(1),-2);
  assert.ok(channel.getX(1)>.53);
  elbow.position.y=1;
  contacts.begin();contacts.body(live,16,0,0);contacts.end();assert.equal(mesh.count,0);
  model.position.set(6,2,9);model.rotation.y=Math.PI/2;
  contacts.begin();contacts.body(baked,16,2,model.rotation.y,model);contacts.end();
  assert.equal(mesh.count,1);mesh.getMatrixAt(0,matrix);
  assert.ok(new T.Vector3().setFromMatrixPosition(matrix).distanceTo(new T.Vector3(6.33,2.008,9.31))<1e-5);
  assert.deepEqual(mesh.instanceMatrix.updateRanges,[{start:0,count:16}]);
  assert.deepEqual((channel as T.InstancedBufferAttribute).updateRanges,[{start:0,count:2}]);
 }finally{contacts.dispose();}
});

test('opaque draw order respects explicit layers and occludes expensive far surfaces first',()=>{
 const item=(id:number,z:number,renderOrder=0,groupOrder=0)=>({id,z,renderOrder,groupOrder,material:{id:5-id}});
 const draws=[item(1,.8),item(2,.1),item(3,.8),item(4,0,1),item(5,0,-1,1)];
 assert.deepEqual(draws.sort(frontToBack).map(item=>item.id),[2,3,1,4,5]);
});

test('stone and painted stripes receive exactly one copy of the paving and hall lighting code',()=>{
 const scene=new T.Scene(),sun=new T.DirectionalLight();
 const stone=new T.MeshStandardMaterial(),paint=stone.clone(),field=new T.Texture();
 shadeMillPaving(stone,paint,field);
 const mesh=new T.Mesh(new T.PlaneGeometry(),[stone,paint]);
 mesh.receiveShadow=true;scene.add(mesh);
 const hall=foundryShadows(scene,sun);
 assert.ok(hall);
 try{
  for(const mat of [stone,paint]){
   const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
   mat.onBeforeCompile(shader as Parameters<typeof mat.onBeforeCompile>[0],{} as T.WebGLRenderer);
   assert.equal(shader.fragmentShader.match(/uniform sampler2D millLighting;/g)?.length,1);
   assert.equal(shader.fragmentShader.match(/float hallShadow\(/g)?.length,1);
   assert.equal(shader.fragmentShader.includes('vec3 yellow='),mat===paint);
   assert.equal((shader.uniforms as Record<string,T.IUniform>).millLighting.value,field);
  }
 }finally{
  hall.dispose();field.dispose();mesh.geometry.dispose();stone.dispose();paint.dispose();
 }
});

test('sun depth comparison retains existing material hooks and follows shadow resolution changes',()=>{
 installDirectionalShadowCutoff();
 const scene=new T.Scene(),sun=new T.DirectionalLight();
 const coat=new T.MeshStandardMaterial(),glass=new T.MeshStandardMaterial({transparent:true});
 const mesh=new T.Mesh(new T.PlaneGeometry(),[coat,glass]);
 mesh.receiveShadow=true;scene.add(mesh);
 let calls=0;
 const previous=coat.onBeforeCompile=()=>{calls++;};
 const key=coat.customProgramCacheKey(),transparentKey=glass.customProgramCacheKey();
 const hall=foundryShadows(scene,sun);
 assert.ok(hall);
 hall.resize(3072);
 const first=sun.shadow.map!;
 let released=0;first.addEventListener('dispose',()=>{released++;});
 assert.equal(first.depthTexture?.compareFunction,T.LessEqualCompare);
 assert.equal(first.depthTexture?.magFilter,T.LinearFilter);
 const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
 const compile=mesh.material[0].onBeforeCompile;
 compile.call(coat,shader as Parameters<typeof compile>[0],{} as T.WebGLRenderer);
 assert.equal(calls,1);
 assert.equal(glass.customProgramCacheKey(),transparentKey);
 assert.match(shader.fragmentShader,/hallShadow\( directionalLightShadow\.shadowMapSize/);
 const sampler=(shader.uniforms as Record<string,T.IUniform>).hallDepth;
 assert.equal(sampler.value,first.depthTexture);
 hall.resize(3072);assert.equal(sun.shadow.map,first);
 hall.resize(4096);
 assert.equal(released,1);assert.equal(sun.shadow.map!.width,4096);
 assert.equal(sampler.value,sun.shadow.map!.depthTexture);
 hall.dispose();
 assert.equal(coat.customProgramCacheKey(),key);assert.equal(coat.onBeforeCompile,previous);
 assert.equal(sampler.value,null);
 sun.shadow.dispose();mesh.geometry.dispose();coat.dispose();glass.dispose();
});

test('light shafts stop at scene depth and preserve the world target and separate weapon alpha',()=>{
 const composite=new T.ShaderMaterial(),air=new FoundryAir(composite);
 const world=new T.WebGLRenderTarget(3840,2160),sun=new T.DirectionalLight();
 const camera=new T.PerspectiveCamera(61,16/9,.06,91);
 camera.position.set(1,1.56,6);camera.updateMatrixWorld(true);
 let current=world,draws=0;
 const renderer={
  xr:{isPresenting:false},autoClear:true,getRenderTarget:()=>current,
  setRenderTarget(t:T.WebGLRenderTarget){current=t;},
  render(mesh:T.Mesh<T.BufferGeometry,T.ShaderMaterial>){
   const u=mesh.material.uniforms;
   assert.equal(u.worldDepth.value,world.depthTexture);
   assert.equal(u.lightDepth.value,sun.shadow.map!.texture);
   assert.equal(u.density.value.image.depth,32);
   assert.deepEqual(u.eye.value,camera.position);
   assert.equal(current.width,640);assert.equal(current.height,360);
   assert.equal(composite.uniforms.airLight.value,current.texture);
   draws++;
  },
 } as unknown as T.WebGLRenderer;
 const render=()=>air.render(renderer,camera,sun,world,2);
 sun.shadow.map=new T.WebGLRenderTarget(1024,1024);
 render();assert.equal(draws,0);
 world.depthTexture=new T.DepthTexture(3840,2160);
 render();assert.equal(draws,1);
 assert.equal(current,world);assert.equal(renderer.autoClear,true);
 assert.equal(composite.blendDstAlpha,T.OneFactor);assert.equal(composite.blendSrcAlpha,T.ZeroFactor);
 assert.equal(composite.uniforms.useAir.value,true);
 world.depthTexture.dispose();world.depthTexture=null;
 render();assert.equal(composite.uniforms.useAir.value,false);
 air.dispose();world.dispose();sun.shadow.dispose();composite.dispose();
});

test('both furnace banks and both sides of the ladle emit in a single instanced draw',()=>{
 const sparks=foundrySparks(),scene=new T.Scene();scene.add(sparks.mesh);
 const {geometry,material}=sparks.mesh,source=geometry.getAttribute('source');
 assert.equal(geometry.index?.count,6);assert.equal(source.count,geometry.instanceCount);
 const emitters=new Set<string>();
 for(let i=0;i<source.count;i++)emitters.add(source.getX(i)+'/'+source.getY(i));
 assert.equal(emitters.size,8);
 sparks.seconds.value=1.5;
 assert.equal(material.uniforms.seconds.value,1.5);assert.equal(material.depthWrite,false);
 assert.equal(sparks.mesh.frustumCulled,false);
 sparks.dispose();assert.equal(scene.children.length,0);
});
