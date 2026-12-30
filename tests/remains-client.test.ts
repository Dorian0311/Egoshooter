import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {createHuman} from '../client/humanoid';
import {Game,makePlayer} from '../shared/game';
import {corpseQuaternion,createRemainsScene,freezeRemains,harvestAnimation,remainsInteraction} from '../client/remainsScene';
import {floorProjection} from '../client/millLimbMotion';
import {SHOTGUN_ID} from '../shared/weapons';
import {corpseHeadPoint,type Corpse,type BodyPartItem} from '../shared/remains';

test('the settled-body template preserves every posed bone without building held weapon geometry',()=>{
 const data=JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8'));
 const pose=makePlayer('body','Vorlage','fr');pose.hp=0;
 const material=new T.MeshStandardMaterial();
 const actor=createHuman(data,'fr','cologne',material,'us-field');
 const remains=createHuman(data,'fr','cologne',material,'us-field',false,pose.id,'remains');
 try{
  function bones(human:typeof actor){
   human.update(pose,0,1/60,0);human.group.updateWorldMatrix(true,true);
   const rows:number[][]=[];human.group.traverse(o=>{if(o instanceof T.Bone)rows.push(o.matrixWorld.toArray());});
   return rows;
  }
  const expected=bones(actor);assert.ok(expected.length>10);assert.deepEqual(bones(remains),expected);
  const star=remains.group.getObjectByName('held-throwing-star') as T.Mesh;
  assert.equal(star.geometry.hasAttribute('position'),false);
 }finally{actor.dispose();remains.dispose();material.dispose();}
});

function fixture(){const game=new Game('REMAINSUI',600000,'cologne',()=>.5,{kind:'coop',mode:'mission'}),p=game.add('carrier','Helfer');Object.assign(p,{x:8,y:0,z:8,yaw:0});const corpse:Corpse={id:'corpse:1',sourceId:'patient',sourceLife:1,name:'Partner',uniform:'kroenen',team:'de',kind:'human',x:8,y:0,z:6,yaw:0,pitch:0,crouching:false,createdAt:1000,lost:0,carrierId:null,shield:150,harvesterId:null,harvestUntil:0,medicalUntil:0,tentId:null};game.state.corpses=[corpse];return {game,p,corpse};}
test('corpse interactions expose carry and a distinct head-removal action; reserved heads cannot be stolen',()=>{
 const {game,p,corpse}=fixture(),target=remainsInteraction(game.state,p,0)!;assert.equal(target.id,'corpse:carry:corpse:1');assert.equal(target.alternateId,'corpse:harvest:corpse:1');corpse.lost=1;assert.equal(remainsInteraction(game.state,p,0)?.alternateId,undefined);corpse.harvesterId='other';assert.equal(remainsInteraction(game.state,p,0),undefined);
});
test('a carried teammate is deposited at the matching aid tent before any drop or item interaction',()=>{
 const {game,p,corpse}=fixture(),patient=game.add('patient','Partner');Object.assign(patient,{hp:0,life:1,team:'de'});corpse.carrierId=p.id;p.carriedCorpse=corpse.id;game.state.aidTents=[{id:'aid-de',x:8,y:0,z:6,team:'de'}];assert.equal(remainsInteraction(game.state,p,0)?.id,'tent:deposit:aid-de');patient.life=2;assert.equal(remainsInteraction(game.state,p,0)?.id,'corpse:drop');
});
test('loose original-character body parts are pickable only when resting and unowned',()=>{
 const {game,p}=fixture();game.state.corpses=[];const item:BodyPartItem={id:'arm:1',corpseId:null,sourceId:'victim',sourceLife:1,name:'Gegner',uniform:'kroenen',team:'fr',kind:'human',part:'armL',x:8,y:.1,z:6.5,yaw:0,pitch:0,roll:0,vx:0,vy:0,vz:0,spinX:0,spinY:0,spinZ:0,state:'ground',carrierId:null,throwerId:null,spawnedAt:0};game.state.bodyParts=[item];assert.equal(remainsInteraction(game.state,p,0)?.id,'part:pickup:arm:1');item.state='held';item.carrierId='other';assert.equal(remainsInteraction(game.state,p,0),undefined);
});
test('persistent corpse pose lies on the ground, while a carried shield remains upright',()=>{
 for(const yaw of [0,.6,Math.PI]){const head=new T.Vector3(0,1.5,0).applyQuaternion(corpseQuaternion(yaw));assert.ok(Math.abs(head.x-Math.sin(yaw)*1.5)<1e-6);assert.ok(Math.abs(head.z-Math.cos(yaw)*1.5)<1e-6);assert.ok(Math.abs(head.y)<1e-6);assert.ok(new T.Vector3(0,1,0).applyQuaternion(corpseQuaternion(yaw,true)).distanceTo(new T.Vector3(0,1,0))<1e-6);}
});
test('head removal has a visible reach, braced pull, twist and final release without unbounded motion',()=>{
 assert.equal(harvestAnimation(0).reach,0);assert.equal(harvestAnimation(.25).reach,1);assert.ok(harvestAnimation(.8).pull>.8);assert.ok(Math.abs(harvestAnimation(.6).twist)>.1);assert.equal(harvestAnimation(.91).jolt,1);assert.equal(harvestAnimation(1).pull,1);assert.equal(harvestAnimation(2).pull,1);
});
test('foundry loading prepares each appearance once and reuses the visible surfaces at the measured floor',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 t.mock.method(T.ImageLoader.prototype,'loadAsync',async()=>({}));
 t.mock.method(globalThis,'fetch',async(url:string)=>{
  assert.match(url,/^\/shooter\/(characters|animations)\/[a-z\-/.]+$/);
  return url.endsWith('bin')?new Response(null,{status:404}):new Response(readFileSync('public'+url));
 });
 const game=new Game('TEST',600000,'foundry',()=>.5);
 const a=game.add('review','Spieler'),b=game.add('b','Stoßtrupp');
 game.ready(a.id,true,1000);game.ready(b.id,true,1000);game.tick(4000);game.tick(7000);
 Object.assign(b,{x:0,y:0,z:0,yaw:1.04,pitch:0,grounded:true,kind:'bot'});game.tick(7000);
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(),weapon=new T.Group();
 const remains=createRemainsScene(scene,camera,weapon,'foundry',()=>undefined);
 try{
  remains.sync(game.state);await remains.prepareFoundry();
  const stats=remains.stats();
  assert.equal(stats.bodyTemplates,2);
  assert.equal(stats.partTemplates,10,'each of the two appearances prepares its head and all four limbs');
  assert.equal(stats.corpses,0);assert.equal(stats.parts,0);
  await remains.prepareFoundry();assert.deepEqual(remains.stats(),stats);
  game.operation.damage(b,a.id,SHOTGUN_ID,200,'body',[0,1.3,0],false,a);
  const c=game.state.corpses[0];assert.ok(c);
  const check=async(separated:boolean)=>{
   remains.sync(game.state);await remains.prepareFoundry();
   const root=remains.corpseRoot(c.id);assert.ok(root);
   assert.ok(Math.abs(floorProjection(root)-c.y-.012)<1e-6);
   assert.equal(root.getObjectByName('tissue-head')?.visible,separated);
   assert.equal(!!root.getObjectByName('severed-head')?.visible,!separated);
   const body=root.getObjectByName('frozen-corpse');assert.ok(body);
   assert.equal(body.getObjectByName('foundry-hair'),undefined);
   assert.equal(body.getObjectByName('foundry-eyes'),undefined);
   const cut=body.getObjectByName('wound-head');
   assert.ok(cut&&cut.userData.radius>0);
   assert.equal(cut.parent?.name,'tissue-head');
   assert.ok(cut.getWorldPosition(new T.Vector3()).distanceTo(root.position)>1.3);
   assert.equal(remains.stats().bodyTemplates,stats.bodyTemplates);
   return body;
  };
  const attached=await check(false);
  game.state.corpses=[];remains.sync(game.state);
  game.state.corpses=[{...c,lost:1,yaw:-.89}];
  const open=await check(true);
  assert.equal((attached.children[0] as T.Mesh).geometry,(open.children[0] as T.Mesh).geometry);
  const loose:BodyPartItem={id:'right-1',part:'armR',corpseId:null,sourceId:b.id,sourceLife:b.life,
   name:b.name,team:b.team,kind:b.kind,uniform:b.uniform,spawnedAt:game.state.now-330,x:0,y:1,z:0,
   vx:.1,vy:1,vz:.2,yaw:0,pitch:.1,roll:0,spinX:1,spinY:.2,spinZ:.8,state:'flying',carrierId:null,throwerId:null};
  game.state.bodyParts=[loose,{...loose,id:'right-2',state:'ground',y:.1}];
  remains.sync(game.state);await remains.prepareFoundry();remains.update(0,null,0);
  const shape=(key:string)=>{
   const limb=scene.getObjectByName(key)!.getObjectByName('severed-armR')!;
   assert.equal(limb.userData.limbRest.length,4);
   return (limb.children.find(o=>o instanceof T.Mesh) as T.Mesh).geometry;
  };
  const first=shape('right-1'),second=shape('right-2');
  const moving=remains.airborneSocket(b.id,b.life,'armR');
  assert.ok(moving&&moving===scene.getObjectByName('right-1')?.getObjectByName('wound-armR'));
  assert.equal(remains.airborneSocket(b.id,b.life+1,'armR'),undefined);
  loose.throwerId=a.id;
  assert.equal(remains.airborneSocket(b.id,b.life,'armR'),undefined);
  loose.throwerId=null;
  assert.notEqual(first,second);
  const settled=second.attributes.position.array.slice();
  let releases=0;
  first.addEventListener('dispose',()=>releases++);
  game.state.now+=120;remains.sync(game.state);remains.update(121,null,1/60);
  assert.deepEqual(second.attributes.position.array,settled);
  assert.notDeepEqual(first.attributes.position.array,settled);
  game.state.bodyParts.shift();remains.sync(game.state);
  assert.equal(remains.airborneSocket(b.id,b.life,'armR'),undefined);
  assert.equal(releases,1);
  assert.equal(remains.stats().partTemplates,stats.partTemplates);
  game.state.corpses=[];
  remains.sync(game.state);
  const prone={...c,id:c.id+'-prone',x:3,y:1.75,z:9,prone:true,yaw:-.61,lost:0};
  game.state.corpses=[prone];
  remains.sync(game.state);await remains.prepareFoundry();remains.update(180,null,1/60);
  const body=remains.corpseRoot(prone.id);assert.ok(body);
  assert.notEqual(body.getObjectByName('frozen-corpse'),attached);
  const point=body.getObjectByName('severed-head')!.getWorldPosition(new T.Vector3());
  const head=corpseHeadPoint(prone);
  assert.ok(Math.hypot(head.x-point.x,head.z-point.z)<.15);
  assert.ok(Math.abs(floorProjection(body)-prone.y-.012)<1e-5);
  assert.equal(remains.stats().bodyTemplates,stats.bodyTemplates+1);
  assert.equal(remains.stats().partTemplates,stats.partTemplates+1);
 }finally{remains.dispose();}
 assert.equal(remains.stats().bodyTemplates,0);assert.equal(weapon.children.length,0);assert.equal(scene.children.length,0);
});

test('corpse freezing retains texture/material identity and bakes actual posed vertices without live bones',async()=>{
 const root=new T.Group(),bone=new T.Bone();root.add(bone);const geometry=new T.BoxGeometry(.3,.4,.2),count=geometry.getAttribute('position').count;geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(count*4),4));geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(Array.from({length:count*4},(_,i)=>i%4===0?1:0),4));const material=new T.MeshStandardMaterial({color:'#614d43'}),mesh=new T.SkinnedMesh(geometry,material);root.add(mesh);root.updateWorldMatrix(true,true);mesh.bind(new T.Skeleton([bone]));bone.position.x=.2;root.updateWorldMatrix(true,true);mesh.skeleton.update();const source=geometry.getAttribute('position').getX(0),frozen=await freezeRemains(root);assert.equal(frozen.children.length,1);const baked=frozen.children[0] as T.Mesh;assert.ok(!(baked instanceof T.SkinnedMesh));assert.equal(baked.material,material);assert.ok(Math.abs(baked.geometry.getAttribute('position').getX(0)-source-.2)<1e-6);assert.equal(geometry.getAttribute('position').getX(0),source);baked.geometry.dispose();geometry.dispose();material.dispose();mesh.skeleton.dispose();
});

test('frozen weighted, morphed skin matches native Three positions and normals exactly',async()=>{
 const root=new T.Group(),a=new T.Bone(),b=new T.Bone();a.add(b);root.add(a);b.position.y=.7;
 const geometry=new T.BoxGeometry(.7,1,.3),position=geometry.getAttribute('position'),normals=geometry.getAttribute('normal');
 const morph=position.clone();for(let i=0;i<morph.count;i++)morph.setX(i,morph.getX(i)+i*.003);
 geometry.morphAttributes.position=[morph];
 const idx=new Uint16Array(position.count*4),weights=new Float32Array(idx.length);
 for(let i=0;i<position.count;i++){idx[i*4+1]=1;weights[i*4]=.3;weights[i*4+1]=.7;}
 geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(idx,4));geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
 const material=new T.MeshBasicMaterial(),mesh=new T.SkinnedMesh(geometry,material);root.add(mesh);
 mesh.position.set(.3,-.2,.1);root.updateMatrixWorld(true);mesh.bind(new T.Skeleton([a,b]));
 mesh.morphTargetInfluences![0]=.2;a.rotation.x=.27;b.rotation.y=-.42;root.updateMatrixWorld(true);
 const frozen=await freezeRemains(root),baked=(frozen.children[0] as T.Mesh).geometry;
 const p=new T.Vector3(),n=new T.Vector3(),base=new T.Vector3(),normalMatrix=new T.Matrix3().getNormalMatrix(mesh.matrixWorld);
 for(let i=0;i<position.count;i++){
  mesh.getVertexPosition(i,p);n.fromBufferAttribute(normals,i).multiplyScalar(.001).add(base.fromBufferAttribute(position,i));
  mesh.applyBoneTransform(i,n).sub(p).applyNormalMatrix(normalMatrix).normalize();p.applyMatrix4(mesh.matrixWorld);
  assert.deepEqual(new T.Vector3().fromBufferAttribute(baked.getAttribute('position'),i).toArray(),p.toArray().map(Math.fround));
  assert.deepEqual(new T.Vector3().fromBufferAttribute(baked.getAttribute('normal'),i).toArray(),n.toArray().map(Math.fround));
 }
 geometry.dispose();baked.dispose();material.dispose();mesh.skeleton.dispose();
});
