import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {SHOTGUN_ID} from '../shared/weapons';
import {createGermanWeapon,germanWeaponId} from '../client/germanWeaponModels';
import {createWoundFlow} from '../client/woundFlow';
import {acquireWorldShotgun} from '../client/millShotgun';
import {prepareCombatMaterials,withIdleEffects} from '../client/combatWarmup';
import {createHitEffects} from '../client/hitEffects';
import {actionPreview} from './action-preview';

test('one real offscreen draw prepares idle impact buffers and restores them on a failed upload',t=>{
 const fx=createHitEffects(new T.Scene(),true);
 t.after(()=>fx.dispose());
 const [blood,fragments,mist]=fx.batches;
 const snapshot=()=>[blood.visible,blood.count,fragments.visible,fragments.count,mist.visible,
  mist.geometry.drawRange.start,mist.geometry.drawRange.count];
 const original=snapshot();
 assert.throws(()=>withIdleEffects(fx.batches,()=>{
  assert.deepEqual(snapshot(),[true,1,true,1,true,0,1]);
  throw Error('upload interrupted');
 }),/upload interrupted/);
 assert.deepEqual(snapshot(),original);
 fx.emit({id:'a',type:'hit',point:[0,1,1]});
 const active=snapshot();
 withIdleEffects(fx.batches,()=>assert.ok(blood.visible&&blood.count>1));
 assert.deepEqual(snapshot(),active);
});

test('loading prepares rigid and bound injuries without mutating or releasing the live rig',()=>{
 const geometry=new T.PlaneGeometry(),material=new T.MeshPhysicalMaterial();
 const actor=new T.Group(),model=new T.SkinnedMesh(geometry,material),joint=new T.Bone();
 const weights=new Float32Array(16);
 for(let i=0;i<16;i+=4)weights[i]=1;
 geometry.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
 geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(16),4));
 actor.add(joint,model);model.bind(new T.Skeleton([joint]));
 const original=model.bindMatrix.clone(),bone=model.skeleton.boneInverses[0].clone();
 const prepared=prepareCombatMaterials();
 const maps=new Set<T.Texture>();
 prepared.upload({initTexture(texture){maps.add(texture);}});
 assert.equal(maps.size,4,'garment, collar, knife transfer and exposed edges have different masks');
 let depthReleases=0;
 let released=0,stain=0;
 material.addEventListener('dispose',()=>released++);
 geometry.addEventListener('dispose',()=>released++);
 const batch=prepared.preparePoses([actor,actor]);
 const fluid=prepared.group.getObjectByName('wound-flow-head');
 assert.ok(fluid instanceof T.Mesh&&fluid.geometry.attributes.position.version>=2);
 assert.ok(fluid.geometry.drawRange.count>0);
 assert.equal(batch.children.length,4);
 assert.ok(batch.children.some(o=>o instanceof T.Mesh&&!(o instanceof T.SkinnedMesh)&&o.material===material));
 const animated=batch.children.filter(o=>o instanceof T.SkinnedMesh);
 assert.equal(animated.length,2);
 const caster=animated.find(o=>o.castShadow);
 assert.ok(caster&&!caster.frustumCulled&&caster.geometry.drawRange.count>0);
 const depth=caster.customDepthMaterial;
 assert.ok(depth instanceof T.MeshDepthMaterial);
 assert.equal(depth.colorWrite,false);assert.equal(depth.depthWrite,false);
 assert.equal(depth.depthPacking,T.RGBADepthPacking);assert.equal(depth.side,T.DoubleSide);
 depth.addEventListener('dispose',()=>depthReleases++);
 for(const probe of animated){
  assert.equal(probe.skeleton,model.skeleton);
  assert.equal(probe.geometry,geometry);
  if(probe.material instanceof T.MeshBasicMaterial)probe.material.addEventListener('dispose',()=>stain++);
 }
 prepared.detach();
 assert.equal(prepared.group.children.length,0);
 assert.equal(stain,0);
 prepared.dispose();prepared.dispose();
 assert.equal(depthReleases,1);
 assert.equal(stain,1);assert.equal(released,0);
 assert.equal(model.parent,actor);assert.deepEqual(model.bindMatrix,original);
 assert.deepEqual(model.skeleton.boneInverses[0],bone);
 geometry.dispose();material.dispose();model.skeleton.dispose();
});

test('world shotgun draws reuse the warmed walnut shader and buffers with independent actions',()=>{
 const prepared=prepareCombatMaterials(),first=acquireWorldShotgun(),second=acquireWorldShotgun();
 function walnut(object:T.Group){
  let panel:T.Mesh|undefined;
  object.traverse(m=>{if(m instanceof T.Mesh&&m.material.name==='Figured walnut')panel=m;});
  assert.ok(panel);return panel;
 }
 const warm=walnut(prepared.group),one=walnut(first.object),two=walnut(second.object);
 let materials=0,geometries=0;
 (warm.material as T.Material).addEventListener('dispose',()=>materials++);
 warm.geometry.addEventListener('dispose',()=>geometries++);
 try{
  assert.notEqual(one,two);
  assert.equal(warm.material,one.material);assert.equal(warm.geometry,one.geometry);
  assert.equal(warm.material,two.material);assert.equal(warm.geometry,two.geometry);
  assert.notEqual(first.object.userData.shotgunMotion,second.object.userData.shotgunMotion);
  first.object.userData.shotgunMotion(.28,0);
  assert.equal(first.object.getObjectByName('guss-left')?.visible,true);
  assert.equal(second.object.getObjectByName('guss-left')?.visible,false);
  assert.ok(first.object.getObjectByName('guss-hinge')!.rotation.x>.5);
  assert.equal(second.object.getObjectByName('guss-hinge')!.rotation.x,0);
  prepared.dispose();first.release();first.release();
  assert.equal(materials+geometries,0);
 }finally{prepared.dispose();first.release();second.release();}
 assert.equal(materials,1);assert.equal(geometries,1);
});

test('shotgun opens at its hinge, ejects only the spent shell, then seats both and closes on cancellation',()=>{
 assert.equal(germanWeaponId('guss13'),SHOTGUN_ID);
 const root=createGermanWeapon(SHOTGUN_ID);
 const hinge=root.getObjectByName('guss-hinge')!,left=root.getObjectByName('guss-left')!,right=root.getObjectByName('guss-right')!;
 const move=root.userData.shotgunMotion;
 const p=new T.Vector3(),tip=new T.Vector3(...root.userData.muzzle);
 const barrel=hinge.children[0];
 assert.ok(!left.visible&&!right.visible);
 assert.ok(barrel.localToWorld(p.copy(tip)).distanceTo(tip)<1e-6);
 move(.27,1);assert.ok(left.visible&&right.visible);
 assert.ok(left.position.z>right.position.z&&barrel.localToWorld(p.copy(tip)).y<-.18);
 move(.445,1);assert.ok(left.visible&&!right.visible);
 move(.64,0);assert.ok(left.visible&&right.visible&&left.position.z>right.position.z);
 move(.78,0);assert.equal(left.position.z,right.position.z);
 move(0,0);assert.equal(hinge.rotation.x,0);assert.ok(!left.visible&&!right.visible);
 let draws=0;
 root.traverse(o=>{if(o instanceof T.Mesh){
  o.geometry.computeBoundingSphere();assert.ok(Number.isFinite(o.geometry.boundingSphere!.radius));
  if(o.parent!==left&&o.parent!==right)draws++;
  o.geometry.dispose();o.material.dispose();
 }});
 assert.ok(draws<=8);
});

test('overlapping streams reuse the same topology with independent simulation buffers',()=>{
 const full=createWoundFlow('head',27,true),standard=createWoundFlow('armL',27,false);
 const third=createWoundFlow('legR',42,true);
 try{
  const a=full.mesh.geometry,b=standard.mesh.geometry,c=third.mesh.geometry;
  const ids=a.index!,less=b.index!,other=c.index!;
  assert.ok(ids.count>less.count);
  assert.deepEqual(ids.array.subarray(0,less.count),less.array);
  assert.deepEqual(ids.array,other.array);
  assert.notDeepEqual(a.attributes.color.array,c.attributes.color.array);
  ids.setX(0,7);
  const next=createWoundFlow('armR',27,true);
  try{
   assert.equal(less.getX(0),0);assert.equal(other.getX(0),0);
   assert.deepEqual(next.mesh.geometry.index!.array,other.array);
   assert.deepEqual(next.mesh.geometry.attributes.color.array,a.attributes.color.array);
   const live=new T.Group();
   full.update(live,.13,0);standard.update(live,.13,0);
   assert.ok(a.attributes.position.array.some(Boolean));
   assert.ok(c.attributes.position.array.every(x=>x===0));
  }finally{next.dispose();}
 }finally{full.dispose();standard.dispose();third.dispose();}
});

test('a fresh cut follows both rotating sockets in one draw and never joins them by a stretched triangle',()=>{
 for(const hz of [30,60,120]){
  const live=new T.Group(),loose=new T.Group(),flow=createWoundFlow('legL',351,true);
  try{
   const g=flow.mesh.geometry,attr=g.attributes.position,index=g.index!;
   const a=new T.Vector3(),b=new T.Vector3(),center=new T.Vector3();
   live.position.set(1,1.3,-4);
   flow.update(live,0,0);
   const count=g.drawRange.count;
   for(let i=1;i<=hz*.48;i++){
    const t=i/hz;
    loose.position.set(1+4.4*t,1+2.6*t-4.9*t*t,-4+1.84*t);
    loose.rotation.set(4*t,-5.7*t,2*t);
    flow.update(live,t,0,loose);
    assert.ok(g.drawRange.count>count);
    const start=index.getX(count)-index.getX(0);
    center.setScalar(0);
    for(let k=0;k<8;k++)center.add(a.fromBufferAttribute(attr,start+k));
    center.multiplyScalar(1/8).add(flow.mesh.position);
    assert.ok(center.distanceTo(loose.position)<.031);
    for(let k=count;k<g.drawRange.count;k+=3){
     a.fromBufferAttribute(attr,index.getX(k));b.fromBufferAttribute(attr,index.getX(k+1));
     assert.ok(a.distanceTo(b)<.04);
    }
   }
   flow.update(live,.54,0);
   assert.equal(g.drawRange.count,count);
   assert.equal((attr as T.BufferAttribute).updateRanges[0].count,(index.getX(count)-index.getX(0))*3);
   live.position.y=1.348;live.rotation.z=Math.PI;
   flow.update(live,.88,1.34);
   for(let i=0;i<index.getX(count);i++)assert.ok(attr.getY(i)+flow.mesh.position.y>1.34);
  }finally{flow.dispose();}
 }
});

test('moving wound strands stay finite on a rotating socket and are released after a bounded burst',()=>{
 const scene=new T.Scene(),cap=new T.Group();
 const flow=createWoundFlow('head',127,true);
 const {geometry:g}=flow.mesh;scene.add(cap,flow.mesh);
 let age=0;
 for(let j=0;j<90;j++){
  const t=j/60;
  cap.rotation.x=Math.min(Math.PI*.5,t*2);
  cap.position.set(.4*t,1.52-t*.8,.31*Math.sin(t));
  assert.ok(flow.update(cap,t,0));
  const attr=g.attributes.position;
  assert.equal(g.attributes.normal.count,attr.count);
  assert.ok(Array.from(attr.array).every(Number.isFinite));
  if(j===5||j===12||j===18||j===28){
   const a=new T.Vector3(),b=new T.Vector3(),index=g.index!;
   let longest=0;
   for(let i=0;i<index.count;i++){
    a.fromBufferAttribute(attr,index.getX(i));
    b.fromBufferAttribute(attr,index.getX(i%3===2?i-2:i+1));
    longest=Math.max(longest,a.distanceTo(b));
   }
   assert.ok(longest<.023,'a fluid triangle stretched between two separate droplets');
  }
  if(j===18){
   assert.ok(flow.mesh.position.distanceTo(cap.position)<1e-6);
   const p=new T.Vector3().fromBufferAttribute(attr,0);
   assert.ok(p.length()<.05);
   assert.ok(p.distanceTo(new T.Vector3().fromBufferAttribute(attr,140))>.03);
  }
  age=t;
 }
 assert.equal(flow.update(cap,age+.1,0),false);
 flow.dispose();assert.equal(flow.mesh.parent,null);
});

test('frame stepping preserves the last live pose and exact release time despite a slow GPU',t=>{
 let now=0;t.mock.method(performance,'now',()=>now);
 const preview=actionPreview(new URLSearchParams({focus:'takedown',at:'1375'}),true)!;
 preview.start();
 const start=preview.initial.now,step=1000/30;
 let lastLive=-1,frames=0;
 while(!preview.done&&frames<60){
  now+=2410;
  const state=preview.next(step)!;
  assert.ok(Math.abs(state.now-start-Math.min(frames*step,1375))<1e-6);
  assert.equal(state.operation.paused,preview.done);
  if(!state.players[0].takedown?.cut){
   assert.ok(state.players[1].hp>0);
   lastLive=state.now-start;
  }else{
   assert.equal(state.bodyParts.length,1);
   assert.deepEqual(state.events.filter(e=>e.type==='sever').map(e=>e.at),[start+1260]);
  }
  frames++;
 }
 assert.equal(frames,43);assert.ok(preview.done);
 assert.ok(lastLive>1220&&lastLive<1260);
 assert.equal(preview.next(step),undefined);
});

test('the 4K scene uses each combat map, its own uniforms and a clear line of sight',()=>{
 const params=new URLSearchParams({focus:'combat',at:'5600'});
 assert.equal(actionPreview(params,true,'storm'),undefined);
 for(const map of ['foundry','frontline','cologne','alpine'] as const){
  const scene=actionPreview(params,true,map)!;
  assert.equal(scene.initial.mapId,map);
  assert.equal(scene.initial.players.length,8);
  assert.equal(scene.initial.players[1].uniform,map==='foundry'?'foundry-rust':map==='alpine'?'fr-alpine':'us-field');
  scene.start();
  let step=scene.next(1000/30)!;
  for(let i=0;i<180&&!scene.done;i++)step=scene.next(1000/30)!;
  assert.ok(scene.done);
  assert.equal(step.mapId,map);
  assert.equal(step.corpses.length,2);
  assert.equal(step.corpses.filter(p=>p.abdomen).length,1);
  assert.deepEqual(step.bodyParts.map(b=>b.part),['head','armR','legL']);
 }
});

test('action previews use gameplay events and hold the requested instant for capture',t=>{
 let now=0;t.mock.method(performance,'now',()=>now);
 for(const focus of ['takedown','abdomen','limb','leg','reload','shotgun']){
  const preview=actionPreview(new URLSearchParams({focus,at:'1380'}),true)!;
  assert.ok(preview);preview.start();now+=2100;
  const s=preview.next()!;assert.ok(preview.done&&s.operation.paused);
  assert.equal(preview.next(),undefined);
  const a=s.players[0],victim=s.players[1];
  assert.equal(a.weapon,SHOTGUN_ID);
  if(focus==='takedown'){
   assert.ok(a.takedown?.cut);assert.equal(victim.hp,0);
   assert.equal(s.bodyParts.length,1);
   const head=s.bodyParts[0];
   assert.ok(head.y>1.45&&head.y<1.78&&Math.hypot(head.x,head.z)<.28);
  }else if(focus==='limb'||focus==='leg'){
   assert.equal(s.bodyParts[0].part,focus==='limb'?'armR':'legL');
   const hits=s.events.filter(e=>e.type==='hit'||e.type==='sever');
   assert.deepEqual(hits.map(e=>e.at),[s.now-1380,s.now-1380]);
   assert.equal(hits[0].at,victim.injuries.lastDamageAt);
  }
  else if(focus==='abdomen')assert.ok(s.corpses[0].abdomen);
  else if(focus==='reload')assert.ok(a.reloadAt>s.now);
 }
});
