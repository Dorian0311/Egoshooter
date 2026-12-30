import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import type {BodyPartItem} from '../shared/remains';
import {createHeldLimb,limbGrip} from '../client/heldLimb';
import {createCuffPose,fitCuff} from '../client/cuffGrip';
import {closeupSurface} from '../client/limbCloseup';
import {createRemainsScene} from '../client/remainsScene';
import {makePlayer,type Snapshot} from '../shared/game';

test('grasp follows the measured cross section, including rotation and release',()=>{
 const body=new T.Group(),grasp=new T.Vector3(),axis=new T.Vector3(0,1,0);
 const sleeve=new T.Mesh(new T.CylinderGeometry(.063,.063,.20,32,8));
 sleeve.position.set(.01,0,-.013);
 body.add(sleeve);body.rotation.z=.47;body.updateMatrix();
 const radius=fitCuff(body,grasp,body.quaternion.clone().invert(),true);
 assert.ok(Math.abs(radius-.063)<1e-6);
 assert.ok(grasp.distanceTo(sleeve.position.clone().applyQuaternion(body.quaternion))<1e-6);
 const hands=new T.Group(),hand=new T.Mesh(),cuff=createCuffPose();
 hand.name='hand-r';hand.position.set(.026,-.058,.047);hand.rotation.z=.28;
 const original=hand.quaternion.clone();
 hands.add(hand);
 for(let i=0;i<120;i++){
  const u=i/119;
  axis.set(.24-1.42*u,.6-.5*u,-.77).normalize();
  hands.rotation.set(.3*u,Math.PI-.5*u,.06+.5*u);
  assert.ok(cuff.apply(hands,grasp,axis,radius,u,.72*u));
  const centre=hand.localToWorld(new T.Vector3(0,.058,.011+radius-.003*u));
  assert.ok(centre.distanceTo(grasp)<1e-6);
  assert.ok(new T.Vector3(1,0,0).transformDirection(hand.matrixWorld).dot(axis)>.99999);
 }
 cuff.reset();
 assert.ok(hand.quaternion.equals(original));
 assert.equal(cuff.grip.value.lengthSq(),0);
});

test('close-up variants are repeatable and weighted only at the free ends',()=>{
 const a=closeupSurface('legR','a'),b=closeupSurface('legR','b'),second=closeupSurface('legR','a');
 const pos=a.getAttribute('position');
 assert.deepEqual(pos.array,second.getAttribute('position').array);
 assert.notDeepEqual(pos.array,b.getAttribute('position').array);
 assert.ok(a.index&&pos.count>5000);
 for(const attr of a.morphAttributes.position){
  assert.equal(attr.count,pos.count);
  for(let i=0;i<pos.count;i++){
   const delta=new T.Vector3().fromBufferAttribute(attr,i);
   assert.ok(Number.isFinite(delta.length()));
   if(pos.getY(i)<-.04)assert.equal(delta.lengthSq(),0);
  }
 }
 for(const g of [a,b,second])g.dispose();
});

test('pause and duplicate snapshots do not repeat a strike or modify the dropped material',t=>{
 const weapon=new T.Group(),actor=new T.Group(),rig=new T.Group(),body=new T.Group();
 const surface=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial()),original=surface.material;
 original.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <metalnessmap_fragment>',
   'float grain=0.;\n#include <metalnessmap_fragment>\nvec3 ridge=vec3(0.), relief=vec3(0.);');
 };
 const cap=new T.Group(),tissue=new T.Group();
 cap.name='wound-armR';cap.position.set(0,.27,0);tissue.name='tissue-armR';tissue.scale.setScalar(.13);
 cap.add(tissue);body.add(cap,surface);body.userData.gripPoint=[0,-.23,0];
 actor.add(rig);actor.userData={life:1,anatomy:{detach:()=>body}};
 const props=createRemainsScene(new T.Scene(),new T.PerspectiveCamera(),weapon,'foundry',()=>rig);
 t.after(()=>props.dispose());
 const me=makePlayer('review','Test','de');
 const item={id:'a',part:'armR',sourceId:'bot',sourceLife:1,state:'flying',spawnedAt:100,
  x:0,y:1,z:0,pitch:0,yaw:0,roll:0,carrierId:null} as BodyPartItem;
 const snapshot={operation:{paused:false},matchId:'m',now:100,players:[me],events:[],corpses:[],
  bodyParts:[item],aidTents:[]} as unknown as Snapshot;
 props.sync(snapshot);
 item.state='held';item.carrierId=me.id;me.heldPart=item.id;
 props.sync(snapshot);props.update(0,me,1/60);
 assert.notEqual(surface.material,original);
 const shader={uniforms:{},vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader} as
  Parameters<T.Material['onBeforeCompile']>[0];
 surface.material.onBeforeCompile(shader,{} as T.WebGLRenderer);
 assert.match(shader.fragmentShader,/float grain=0\.;/);
 assert.match(shader.fragmentShader,/float cutGrain=/);
 assert.equal(shader.fragmentShader.match(/float (grain|ridge|relief)\s*=/g)?.length,1);
 assert.ok(shader.uniforms.cutSoak);
 snapshot.events=[{type:'part-melee',id:me.id,eventId:'only',target:item.id}];
 props.sync(snapshot);
 props.update(130,me,.1);
 const position=weapon.getObjectByName('a')!.position.clone();
 snapshot.operation.paused=true;props.update(3100,me,0);
 assert.deepEqual(weapon.getObjectByName('a')!.position,position);
 snapshot.operation.paused=false;
 props.sync(snapshot);props.update(3240,me,.1);
 assert.equal(body.userData.heldWear,.18);
 props.sync(snapshot);props.update(3600,me,.1);
 assert.equal(body.userData.heldWear,.18);
 item.state='ground';item.carrierId=null;me.heldPart=null;
 props.sync(snapshot);props.update(3670,me,.07);
 assert.equal(props.stats().heldDetail,false);
 assert.equal(tissue.scale.y,.13);
 assert.equal(surface.material,original);
});

for(const part of ['armR','legL'] as const){
 test(part+' stays in the grip through inspection, swing, wear and release',()=>{
  const view=new T.Group(),root=new T.Group(),body=new T.Group(),hands=new T.Group();
  const socket=new T.Group(),tissue=new T.Group();
  socket.name='wound-'+part;socket.position.set(.13,.31,0);
  tissue.name='tissue-'+part;tissue.scale.setScalar(.08);socket.add(tissue);
  body.userData.gripPoint=[-.04,-.26,.08];
  body.add(socket);root.add(body);view.add(root,hands);
  const held=createHeldLimb(view),item={id:part,part} as BodyPartItem;
  const fit=limbGrip(body,item,.79);
  let maxDrops=0;
  for(let i=0;i<=150;i++){
   const time=i*1000/60;
   held.update(root,body,item,.79,hands,time,1/60,i<60?-Infinity:1000,i>=25&&i<59?1:0,'Overkill');
   const grasp=root.localToWorld(fit.grip.clone());
   const palm=hands.localToWorld(new T.Vector3(.027,-.058,.047));
   assert.ok(grasp.distanceTo(palm)<1e-6);
   const end=socket.getWorldPosition(new T.Vector3());
   assert.ok(end.z<-.1);
   if(i===22)assert.ok(end.z<grasp.z-.32);
   if(i===44)assert.ok(end.z>grasp.z-.12);
   const drops=view.getObjectByName('swing-droplets') as T.InstancedMesh;
   if(drops.visible)maxDrops=Math.max(maxDrops,drops.count);
  }
  assert.equal(maxDrops,24);
  assert.equal(body.userData.heldWear,.18);
  assert.equal(view.getObjectByName('swing-droplets')!.visible,false);
  assert.equal(held.ready,true);
  held.release();
  assert.equal(tissue.children.length,0);
  assert.equal(view.getObjectByName('swing-droplets'),undefined);
  held.dispose();
 });
}
