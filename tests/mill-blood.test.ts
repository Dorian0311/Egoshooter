import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makePlayer,type GameEvent} from '../shared/game';
import {KNIFE_ID,SHOTGUN_ID} from '../shared/weapons';
import {getWorld} from '../shared/world';
import {createHitEffects} from '../client/hitEffects';
import {createBloodTrails} from '../client/bloodTrails';
import {millSurfaces} from '../client/millBloodContact';

const world=getWorld('foundry');
const hit:GameEvent={type:'hit',id:'review',target:'opponent',point:[6,.7,4.5]};
const direction=new T.Vector3(1,0,0);

test('mill traces stop at the nearest receiving face, including short steps over grid boundaries',()=>{
 const first={kind:'cover',x:4.11,y:1,z:0,w:.2,d:2,h:2};
 const second={...first,x:6};
 const {trace,bounds}=millSurfaces({...world,boxes:[second,first]});
 const face=new T.Vector3(),end=new T.Vector3(),clip=new T.Vector4();
 for(const [x,goal] of [[0,7],[3.99,4.03]]){
  assert.equal(trace(new T.Vector3(x,1,0),end.set(goal,1,0),face),first);
  assert.ok(Math.abs(end.x-4.01)<1e-8);
  assert.deepEqual(face.toArray(),[-1,0,0]);
  assert.deepEqual(bounds(end,face,first,1,clip).toArray(),[-1,0,1,2]);
 }
 assert.equal(trace(new T.Vector3(0,3,0),end.set(6,3,0),face),undefined);
 assert.equal(trace(new T.Vector3(4.1,2.1,0),end.set(4.1,1.9,0),face),first);
 assert.equal(end.y,2);
 assert.equal(face.y,1);
});

test('wall runs remain clipped, pools spread, and drag marks use the shared wet film atlas',t=>{
 const scene=new T.Scene(),trails=createBloodTrails(scene,world);
 const spray=scene.getObjectByName('blood-spray') as T.InstancedMesh<T.PlaneGeometry,T.MeshStandardMaterial>;
 const pools=scene.getObjectByName('blood-pools') as T.InstancedMesh;
 const {material}=spray,texture=material.map!;
 assert.deepEqual(trails.batches,[spray,pools]);
 assert.ok(trails.batches.every(mesh=>!mesh.visible&&mesh.count===0));
 let disposed=0;
 texture.addEventListener('dispose',()=>disposed++);
 t.after(()=>{trails.dispose();assert.equal(scene.children.length,0);assert.equal(disposed,1);});
 assert.equal(pools.material,material);assert.equal(texture.image.width,1024);
 assert.ok(material.depthTest&&!material.depthWrite);
 const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
 material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0],{} as T.WebGLRenderer);
 assert.match(shader.vertexShader,/attribute vec4 millTile, millClip/);
 assert.match(shader.fragmentShader,/lessThan\(vMillEdge/);
 assert.match(shader.fragmentShader,/normal=normalize\(normal\+side/);
 trails.impact(hit,direction);
 assert.equal(spray.count,2);
 const clip=spray.geometry.getAttribute('millClip'),tiles=spray.geometry.getAttribute('millTile');
 const start=clip.getY(0);
 assert.ok(tiles.getX(0)>=4&&tiles.getX(0)<8);
 assert.ok(Math.abs(clip.getZ(1)-6.9)<1e-5);
 for(let i=0;i<60;i++)trails.impact({...hit,type:'kill'},direction,{x:6,z:4.5,uniform:'foundry-rust',yaw:Math.PI/2});
 const matrix=new T.Matrix4(),width=()=>{pools.getMatrixAt(0,matrix);return new T.Vector3().setFromMatrixColumn(matrix,0).length();};
 const size=width();
 trails.update(4);
 assert.equal(pools.count,48);assert.ok(width()>size*5);assert.ok(Math.abs(matrix.elements[12]-7.04)<.001);
 assert.ok(clip.getY(0)<start&&clip.getY(0)>=0);
 const player=makePlayer('opponent','Opponent','de');
 Object.assign(player,{x:1,z:3,prone:true,connected:true});
 player.injuries.bleeding=1;
 trails.track([player]);trails.track([player]);assert.equal(spray.count,3);
 player.z+=.48;trails.track([player]);
 assert.ok(tiles.getX(3)>=14);
 trails.track([]);trails.track([player]);assert.equal(spray.count,5);
 trails.clear();assert.equal(spray.count+pools.count,0);
});

test('floor deposits reuse the paving relief, age in simulation time and reset on replay',()=>{
 const scene=new T.Scene(),stone=new T.MeshStandardMaterial({normalMap:new T.Texture(),aoMap:new T.Texture()});
 let released=0;
 for(const tex of [stone.normalMap!,stone.aoMap!])tex.addEventListener('dispose',()=>released++);
 const trails=createBloodTrails(scene,world,undefined,undefined,stone);
 const [spray,pools]=trails.batches;
 const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}} as Parameters<typeof spray.material.onBeforeCompile>[0];
 spray.material.onBeforeCompile(shader,{} as T.WebGLRenderer);
 assert.ok(spray.receiveShadow&&pools.receiveShadow);
 assert.equal(shader.uniforms.millRelief.value,stone.normalMap);
 assert.equal(shader.uniforms.millOcclusion.value,stone.aoMap);
 assert.match(shader.fragmentShader,/vMillSurface.xy\/3\./);
 assert.match(shader.fragmentShader,/dryMill/);
 const mark=()=>trails.deposit(new T.Vector3(),new T.Vector3(1,-1,.1),.3);
 const times=spray.geometry.getAttribute('millPlaced');
 mark();trails.update(2);trails.update(0);trails.update(Number.NaN);mark();
 assert.equal(times.getX(0),0);assert.equal(times.getX(1),2);
 assert.equal(shader.uniforms.millElapsed.value,2);
 trails.clear();mark();
 assert.equal(times.getX(0),0);assert.equal(shader.uniforms.millElapsed.value,0);
 trails.dispose();assert.equal(released,0);
 stone.normalMap!.dispose();stone.aoMap!.dispose();stone.dispose();
});

test('directed mill particles deposit on cover and never exceed the three warmup batches',t=>{
 const scene=new T.Scene(),trails=createBloodTrails(scene,world),fx=createHitEffects(scene,true,trails);
 let state=6;
 t.mock.method(Math,'random',()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296));
 t.after(()=>{fx.dispose();trails.dispose();assert.equal(scene.children.length,0);});
 const [drops,fragments,mist]=fx.batches;
 const spray=scene.getObjectByName('blood-spray') as T.InstancedMesh;
 const matrix=new T.Matrix4();
 fx.emit(hit,false,direction,0);
 assert.equal(fx.stats().particles,48);
 fx.update(.05);
 let mean=0;
 for(let i=0;i<drops.count;i++){drops.getMatrixAt(i,matrix);mean+=matrix.elements[12];}
 assert.ok(mean/drops.count>6.04);
 for(let i=0;i<55;i++){
  fx.update(1/60);
  for(let j=0;j<drops.count;j++){
   drops.getMatrixAt(j,matrix);
   const [,y,z]=matrix.elements.slice(12);
   if(y<1.85&&z>3&&z<6)assert.ok(matrix.elements[12]<6.9);
  }
 }
 assert.ok(spray.count>0);
 fx.clear();
 fx.emit({...hit,type:'kill',hitZone:'head'},false,direction,0);
 assert.equal(fx.stats().particles,116);assert.equal(mist.geometry.drawRange.count,18);
 assert.ok(drops.count>fragments.count*6);
 const seed=mist.geometry.getAttribute('seed').getX(0);
 fx.update(.035);assert.equal(mist.geometry.getAttribute('seed').getX(0),seed);
 fx.clear();fx.emit({...hit,weapon:SHOTGUN_ID},false,direction,0);
 assert.ok(fx.stats().particles>48);
 for(let i=0;i<8;i++)fx.emit({...hit,type:'sever'},false,direction,0);
 assert.deepEqual(fx.stats(),{particles:256,drawCalls:3});
 fx.clear();trails.clear();fx.update(1);
 assert.ok(fx.batches.every(b=>!b.visible));assert.equal(spray.count,0);
});

test('a droplet that reaches the floor just before cover stays in front of the edge',t=>{
 const scene=new T.Scene(),trails=createBloodTrails(scene,world);
 const original=trails.trace;
 let low=Infinity;
 t.mock.method(trails,'trace',(from:T.Vector3,to:T.Vector3,normal:T.Vector3)=>{
  low=Math.min(low,to.y);
  return original(from,to,normal);
 });
 const fx=createHitEffects(scene,true,trails);
 t.after(()=>{fx.dispose();trails.dispose();});
 const [drops]=fx.batches,matrix=new T.Matrix4();
 let state=0;
 t.mock.method(Math,'random',()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296));
 for(const seed of [6,7,10,12,25,52,69,74]){
  state=seed;fx.clear();trails.clear();
  fx.emit(hit,false,direction,0);
  for(let i=0;i<14;i++){
   fx.update(.05);
   for(let j=0;j<drops.count;j++){
    drops.getMatrixAt(j,matrix);
    const [x,y,z]=matrix.elements.slice(12);
    if(y<1.85&&z>3&&z<6)assert.ok(x<6.9,JSON.stringify({seed,x,y,z}));
   }
  }
 }
 assert.ok(low>=0&&low<.01);
});

test('secondary impulses follow a moving target, then expire with no deferred work',()=>{
 const scene=new T.Scene(),trails=createBloodTrails(scene,world),fx=createHitEffects(scene,true,trails);
 try{
  const player=makePlayer('opponent','Opponent','de');
  Object.assign(player,{x:0,y:0,z:0,connected:true});
  trails.track([player]);
  fx.emit({...hit,type:'sever',point:[0,1.3,0]},false,direction,0);
  const [drops]=fx.batches,initial=drops.count;
  assert.ok(initial>30&&initial<fx.stats().particles);
  player.z=1.2;trails.track([player]);fx.update(.111);
  assert.ok(drops.count>initial);
  const matrix=new T.Matrix4();drops.getMatrixAt(drops.count-1,matrix);
  assert.ok(Math.abs(matrix.elements[14]-1.2)<.15);
  const second=drops.count;fx.update(.117);assert.ok(drops.count>second);
  fx.update(3);assert.equal(fx.stats().particles,0);
  fx.emit({...hit,trauma:'abdomen'});assert.ok(fx.stats().particles>48);
 }finally{fx.dispose();trails.dispose();}
});

test('the knife fan follows the swing and resolves into beads without the impact shards of a firearm',t=>{
 const fx=createHitEffects(new T.Scene(),true);
 t.after(()=>fx.dispose());
 let state=9;
 t.mock.method(Math,'random',()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296));
 const point:[number,number,number]=[0,1.53,0],dir=new T.Vector3(0,-.12,-1);
 for(const type of ['sever','kill'] as const)fx.emit({...hit,type,weapon:KNIFE_ID,point,hitZone:'head',bodyPart:'head'},false,dir,0);
 const [drops,shards]=fx.batches;
 const m=new T.Matrix4(),v=new T.Vector3();
 function measure(){
  const aspect:number[]=[];
  let x=0;
  for(let i=0;i<drops.count;i++){
   drops.getMatrixAt(i,m);
   x+=m.elements[12];
   aspect.push(v.setFromMatrixColumn(m,2).length()/v.setFromMatrixColumn(m,0).length());
  }
  aspect.sort((a,b)=>a-b);
  return {x:x/drops.count,median:aspect[Math.floor(aspect.length/2)],long:aspect[Math.floor(aspect.length*.95)]};
 }
 const start=measure();
 fx.update(.115);
 const fan=measure();
 assert.equal(shards.count,0);
 assert.ok(fan.x>.1&&fan.median<1.8&&fan.long>2&&fan.long<start.long);
 fx.update(.3);
 assert.ok(measure().long<fan.long);
});

test('fine satellites follow their own leading drop through compaction and settle at contact',t=>{
 const fx=createHitEffects(new T.Scene(),true);
 let seed=1209;
 t.mock.method(Math,'random',()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296));
 t.after(()=>fx.dispose());
 const [drops]=fx.batches;
 const {geometry,material}=drops;
 const {flight,lobe,normal,position}=geometry.attributes;
 assert.ok(flight instanceof T.InstancedBufferAttribute);
 assert.equal(flight.count,256);
 assert.deepEqual([...new Set(lobe.array)],[0,1,2]);
 assert.equal(normal.count,lobe.count);
 let poles=0;
 for(let i=0;i<lobe.count;i++){
  const n=new T.Vector3().fromBufferAttribute(normal,i),v=new T.Vector3().fromBufferAttribute(position,i);
  assert.ok(n.dot(v)>.007);
  if(Math.abs(v.z)>.00899)poles++;
 }
 assert.equal(poles,6);
 const shader={...T.ShaderLib.standard} as Parameters<typeof material.onBeforeCompile>[0];
 material.onBeforeCompile(shader,{} as T.WebGLRenderer);
 assert.match(shader.vertexShader,/attribute vec3 flight/);
 assert.match(shader.fragmentShader,/float film=/);
 const at=[0,1.64,0] as [number,number,number];
 fx.emit({...hit,point:at},false,direction,0);
 const count=drops.count;
 const seeds=Array.from({length:count},(_,i)=>flight.getZ(i));
 assert.equal(new Set(seeds).size,count);
 fx.update(.031);
 for(let i=0;i<count;i++){
  assert.ok(Math.abs(flight.getX(i)-.031)<1e-6);
  assert.equal(flight.getZ(i),seeds[i]);
 }
 for(let i=0;i<5;i++)fx.emit({...hit,point:at},false,direction,0);
 const survivor=flight.getZ(drops.count-1);
 fx.update(.021);
 assert.equal(flight.getZ(drops.count-1),survivor);
 assert.ok(Math.abs(flight.getX(drops.count-1)-.021)<1e-6);
 fx.update(.96);
 assert.ok(drops.count>0);
 const m=new T.Matrix4();
 let grounded=0;
 for(let i=0;i<drops.count;i++){
  drops.getMatrixAt(i,m);
  const landed=Math.abs(m.elements[13]-.0025)<1e-6;
  assert.equal(flight.getX(i)===-1,landed);
  if(landed)grounded++;
 }
 assert.ok(grounded>drops.count/2);
});

test('limb drips share the impact budget, mark their landing and respect Normal',t=>{
 const scene=new T.Scene(),trails=createBloodTrails(scene,world);
 let mode:'Normal'|'Overkill'='Normal';
 const fx=createHitEffects(scene,true,trails,()=>mode);
 t.after(()=>{fx.dispose();trails.dispose();});
 const point=new T.Vector3(0,1.4,0),spin=new T.Vector3(.2,.3,-1),axis=new T.Vector3(.2,-.8,.4).normalize();
 fx.queueDrops(point,spin,axis,0,true,.8);fx.update(.01);
 assert.equal(fx.stats().particles,0);assert.equal(trails.batches[0].count,0);
 mode='Overkill';
 for(let i=0;i<130;i++)fx.queueDrops(point,spin,axis,0,false,.9);
 fx.update(.01);
 assert.equal(fx.stats().particles,256);assert.equal(fx.batches[0].count,256);
 fx.queueDrops(new T.Vector3(.37,.009,-.14),spin,axis,0,true,.8);
 assert.equal(trails.batches[0].count,1);
 fx.update(.01);
 assert.ok(fx.stats().particles<=256);
 const matrix=new T.Matrix4();trails.batches[0].getMatrixAt(0,matrix);
 assert.ok(Math.abs(matrix.elements[12]-.37)<1e-5&&Math.abs(matrix.elements[14]+.14)<1e-5);
 fx.update(1);assert.equal(fx.stats().particles,0);
});

test('ordinary maps keep their original counts, local slowdown and no mill shader attributes',()=>{
 const scene=new T.Scene(),fx=createHitEffects(scene);
 try{
  fx.emit(hit);
  assert.equal(fx.stats().particles,16);
  fx.clear();
  fx.emit({...hit,type:'kill',hitZone:'head'},true,direction,0);
  assert.deepEqual(fx.stats(),{particles:72,drawCalls:3});
  assert.equal(fx.batches[2].geometry.drawRange.count,8);
  assert.equal(fx.batches[0].instanceColor,null);
  fx.update(1.4);assert.equal(fx.stats().particles,72);
  fx.update(2);assert.equal(fx.stats().particles,0);
 }finally{fx.dispose();}
});
