import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {acquireWorldWeapon,retainWorldWeaponSession} from '../client/worldWeapons';
import {createHuman} from '../client/humanoid';
import {createActorEquipment,rigArm} from '../client/actorEquipment';
import {makePlayer,weapons} from '../shared/game';
import {SHOTGUN_ID} from '../shared/weapons';
import {createMillShotgun} from '../client/millShotgun';
import {createShotgunViewReload} from '../client/shotgunViewReload';
import {createViewmodelArms} from '../client/viewmodelArms';
import {applyHandMaterials} from '../client/handMaterials';

const data={
 ...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
 motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8')),
 coat:JSON.parse(readFileSync('public/shooter/characters/greatcoat/foundry.json','utf8')),
};

async function geometry(t:TestContext,name:'kar98k'|'mp40'|'luger'|'p38'){
 // Exercise the real world-model preparation, half turn and mesh batching.
 // Only replace the network read and the browser's image decoder.
 t.mock.method(GLTFLoader.prototype,'loadAsync',async(url:string)=>{
  const loader=new GLTFLoader().register(parser=>({
   name:'GeometryOnly',
   beforeRoot:async()=>{parser.json.materials=parser.json.materials.map(({name}:{name:string})=>({name}));},
  }));
  return loader.parseAsync(Uint8Array.from(readFileSync('public'+url)).buffer,'');
 });
 const close=retainWorldWeaponSession(),asset=await acquireWorldWeapon(name);
 t.after(()=>{asset.release();close();});
 const result=surface(asset.object);
 const plate=result.vertices.filter(v=>v.z>.27);
 if(name==='kar98k'||name==='mp40')assert.ok(plate.length>50);
 return {...result,plate};
}

function surface(object:T.Object3D,relativeTo?:T.Object3D){
 const vertices:T.Vector3[]=[],faces:T.Triangle[]=[];
 object.updateWorldMatrix(true,true);
 const inverse=relativeTo?relativeTo.matrixWorld.clone().invert():new T.Matrix4();
 object.traverseVisible(mesh=>{
  if(!(mesh instanceof T.Mesh))return;
  const p=mesh.geometry.getAttribute('position'),index=mesh.geometry.index,base=vertices.length;
  const matrix=inverse.clone().multiply(mesh.matrixWorld);
  for(let i=0;i<p.count;i++)vertices.push(new T.Vector3().fromBufferAttribute(p,i).applyMatrix4(matrix));
  const point=(i:number)=>vertices[base+(index?index.getX(i):i)];
  for(let i=0;i<(index?.count??p.count);i+=3)faces.push(new T.Triangle(point(i),point(i+1),point(i+2)));
 });
 return {vertices,faces};
}

function angle(a:T.Vector3,b:T.Vector3,c:T.Vector3){
 return T.MathUtils.radToDeg(a.clone().sub(b).angleTo(c.clone().sub(b)));
}

test('the turned work cuffs follow the wrist without revealing the undersleeve through the coat',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const m=new T.MeshStandardMaterial(),human=createHuman(data,'fr','foundry',m,'foundry-rust',false,'crew-0');
 t.after(()=>{human.dispose();m.dispose();});
 const [skin,coat]=human.group.children.filter((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh);
 const p=makePlayer('probe','Test','fr');
 Object.assign(p,{x:0,z:0,yaw:0,grounded:true,uniform:'foundry-rust'});
 const v=new T.Vector3(),hit=new T.Vector3(),ids=coat.geometry.index!.array;
 const sides=['L','R'].map(side=>{
  const joint=(name:string)=>new T.Vector3().fromArray(data.bones.find((b:{name:string})=>b.name===name+'.'+side).head);
  const wrist=joint('wrist'),axis=wrist.clone().sub(joint('lowerarm01')).normalize();
  const inside:{id:number;along:number}[]=[],outside:number[]=[];
  for(const id of new Set(skin.geometry.index!.array)){
   v.fromBufferAttribute(skin.geometry.attributes.position,id).sub(wrist);
   const along=v.dot(axis);
   if(along<-.042&&along>=-.218&&v.addScaledVector(axis,-along).length()<.088)inside.push({id,along});
  }
  assert.ok(inside.length>90);
  const d=coat.geometry.attributes.position;
  let lip=-Infinity;
  for(let i=0;i<ids.length;i+=3){
   if(v.fromBufferAttribute(d,ids[i]).distanceTo(wrist)>.34)continue;
   outside.push(i);lip=Math.max(lip,v.sub(wrist).dot(axis));
  }
  assert.ok(lip<-.005&&lip>-.023);
  return {inside,outside,axis,wrist};
 });
 for(const frame of [0,30,60]){
  p.sprinting=frame===0;p.injuries.lost=frame===30?4:0;p.weapon=frame===30?1:0;
  for(let i=frame;i<frame+30;i++)human.update(p,1000+i*1000/60,1/60);
  human.group.updateMatrixWorld(true);
  for(const {inside,outside,axis,wrist} of sides){
   const posed=new Map<number,T.Vector3>();
   const at=(id:number)=>{
    if(!posed.has(id))posed.set(id,coat.getVertexPosition(id,new T.Vector3()));
    return posed.get(id)!;
   };
   for(const {id,along} of inside){
    const origin=skin.applyBoneTransform(id,wrist.clone().addScaledVector(axis,along));
    const delta=skin.getVertexPosition(id,v).sub(origin),distance=delta.length();
    const ray=new T.Ray(origin,delta.normalize());
    assert.ok(outside.some(i=>{
     if(!ray.intersectTriangle(at(ids[i]),at(ids[i+1]),at(ids[i+2]),false,hit))return false;
     const r=origin.distanceTo(hit);
     return r>distance&&r<.10;
    }),`exposed undersleeve at vertex ${id} in pose ${frame}`);
   }
  }
 }
});

test('the split UVs of both gloves keep smooth lighting across articulated fingertips',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const m=new T.MeshStandardMaterial(),actor=createHuman(data,'fr','foundry',m,'foundry-rust',false,'crew-1');
 t.after(()=>{actor.dispose();m.dispose();});
 const skin=actor.group.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh)!;
 const {position,normal,skinIndex,uv}=skin.geometry.attributes;
 const seen=new Map<string,number>(),a=new T.Vector3(),b=new T.Vector3();
 let pairs=0;
 for(const i of new Set(skin.geometry.index!.array)){
  if(!skin.skeleton.bones[skinIndex.getX(i)].name.startsWith('finger'))continue;
  const key=a.fromBufferAttribute(position,i).toArray().join(',');
  const j=seen.get(key);
  if(j===undefined){seen.set(key,i);continue;}
  if(uv.getX(i)===uv.getX(j)&&uv.getY(i)===uv.getY(j))continue;
  assert.ok(a.fromBufferAttribute(normal,i).dot(b.fromBufferAttribute(normal,j))>.99999);
  pairs++;
 }
 assert.ok(pairs>300);
});

test('work gloves preserve joint lengths and model the folds of all ten fingers',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
 const m=new T.MeshStandardMaterial(),human=createHuman(data,'fr','foundry',m,'foundry-rust',false,'crew-1');
 t.after(()=>{human.dispose();m.dispose();});
 const mesh=human.group.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh)!;
 const {position,portrait,skinIndex,roots}=mesh.geometry.attributes;
 const wrists=mesh.skeleton.bones.filter(b=>b.name.startsWith('wrist.')).map(b=>b.getWorldPosition(new T.Vector3()));
 assert.equal(wrists.length,2);
 const sourceCount=data.positions.length/3,neighbors=new Map<number,Set<number>>();
 const indices=mesh.geometry.index!.array;
 for(let j=0;j<indices.length;j+=3)for(let k=0;k<3;k++){
  const i=indices[j+k];
  if(i<sourceCount)continue;
  const n=neighbors.get(i)??new Set<number>();
  for(let m=0;m<3;m++)if(indices[j+m]<sourceCount)n.add(indices[j+m]);
  neighbors.set(i,n);
 }
 const pad=new T.Vector3(),edge=new T.Vector3(),tips=new Set<string>();
 let refined=0;
 const marked=new Set<string>(),original=new T.Vector3(),shaped=new T.Vector3();
 for(let i=0;i<position.count;i++){
  const name=data.bones[skinIndex.getX(i)].name as string;
  if(!name.startsWith('finger'))continue;
  shaped.fromBufferAttribute(position,i);
  if(i<sourceCount)original.fromArray(data.positions,3*i);
  else{
   const adjacent=[...neighbors.get(i)!];
   let best=Infinity;
   for(const a of adjacent)for(const b of adjacent){
    if(a>=b)continue;
    // The pair of original endpoints carries this midpoint's palm coordinates.
    if(edge.fromBufferAttribute(roots,a).lerp(pad.fromBufferAttribute(roots,b),.5)
      .distanceToSquared(pad.fromBufferAttribute(roots,i))>1e-6)continue;
    const dist=edge.fromBufferAttribute(position,a).lerp(pad.fromBufferAttribute(position,b),.5).distanceTo(shaped);
    if(dist>=best)continue;
    best=dist;
    original.fromArray(data.positions,3*a).lerp(pad.fromArray(data.positions,3*b),.5);
   }
   assert.ok(best>=.000349&&best<.000701,'curved midpoint lost its source edge');
   refined++;
   if(name.includes('-3.'))tips.add(name);
  }
  const relief=original.distanceTo(shaped);
  assert.ok(relief<.003,'leather bulged beyond the glove');
  const radiusMm=Math.hypot(roots.getX(i)/32,roots.getY(i)/32+110,roots.getZ(i));
  assert.ok(Math.abs(radiusMm-1000*Math.min(shaped.distanceTo(wrists[0]),shaped.distanceTo(wrists[1])))<1);
  assert.ok(roots.getY(i)/32-100< -5,'the palm must stay outside the hair shader');
  if(relief>.0003&&portrait.getX(i)<-1.21)marked.add(name);
 }
 assert.equal(marked.size,30);
 assert.ok(refined>500&&refined<800);assert.equal(tips.size,10);
 const p=makePlayer('crew-1','Probe','fr');
 Object.assign(p,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-rust',weapon:0});
 for(let f=0;f<60;f++)human.update(p,f*1000/60,1/60);
 const root=human.group,gun=root.getObjectByName('held-weapon')!;
 root.updateMatrixWorld(true);
 const inverse=gun.matrixWorld.clone().invert();
 const at=(joint:T.Object3D)=>joint.getWorldPosition(new T.Vector3()).applyMatrix4(inverse);
 for(const side of ['L','R'])for(let digit=1;digit<=5;digit++){
  const joints=[1,2,3].map(j=>root.getObjectByName('finger'+digit+'-'+j+'.'+side)!);
  for(let i=1;i<3;i++)assert.ok(Math.abs(at(joints[i]).distanceTo(at(joints[i-1]))-joints[i].position.length())<1e-6);
 }
 assert.ok(at(root.getObjectByName('finger2-3.R')!).x>.017,'index finger intersected the receiver');
});

for(const weapon of [0,SHOTGUN_ID])test(`five fingertips touch the fore-end of ${weapons[weapon].name} without the palm crossing it`,async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const m=new T.MeshStandardMaterial(),shotgun=weapon===SHOTGUN_ID;
 const h=createHuman(data,'fr','foundry',m,'foundry-rust',false,'crew-0');
 t.after(()=>{h.dispose();m.dispose();});
 const p=makePlayer('probe','Test','fr'),root=h.group;
 Object.assign(p,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-rust',weapon});
 h.update(p,0,1/60,0);
 const gun=root.getObjectByName('held-weapon')!;
 const {faces}=shotgun?surface(gun.getObjectByName('guss13')!,gun):await geometry(t,'kar98k');
 const mesh=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh)!;
 const {position,skinIndex}=mesh.geometry.attributes;
 const ids=[...new Set(mesh.geometry.index!.array)].map(i=>({i,name:mesh.skeleton.bones[skinIndex.getX(i)].name}))
  .filter(v=>/^(finger|metacarpal).*\.L$/.test(v.name));
 const probes=faces.map(f=>({f,min:Math.min(f.a.z,f.b.z,f.c.z),max:Math.max(f.a.z,f.b.z,f.c.z)}))
  .filter(v=>v.min<-.065&&v.max>-.30);
 const point=new T.Vector3(),hit=new T.Vector3(),ray=new T.Ray();
 for(let frame=0;frame<4;frame++){
  p.sprinting=frame===1;
  if(frame===3){p.prone=true;p.injuries.lost=8;p.injuries.lastDamageAt=frame*1000;}
  for(let i=0;i<60;i++){
   const now=frame*1000+i*1000/60;
   if(p.sprinting)p.z-=6.2/60;
   if(frame===2&&i===48)p.fireAt=now+weapons[weapon].interval;
   h.update(p,now,1/60,now);
  }
  root.updateMatrixWorld(true);
  const inverse=root.getObjectByName('held-weapon')!.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const tips=new Map<string,number>();
  for(const {i,name} of ids){
   mesh.applyBoneTransform(i,point.fromBufferAttribute(position,i)).applyMatrix4(inverse);
   if(point.z>-.065||point.z<-.30)continue;
   // Trace each section radially from inside the solid wooden fore-end.
   ray.origin.set(-.016,shotgun?.015:.031,point.z);ray.direction.subVectors(point,ray.origin);
   const length=ray.direction.length();ray.direction.normalize();
   let outer=0;
   for(const {f,min,max} of probes){
    if(point.z<min||point.z>max||!ray.intersectTriangle(f.a,f.b,f.c,false,hit))continue;
    const r=hit.distanceTo(ray.origin);
    if(r<(shotgun?.078:.047))outer=Math.max(outer,r);
   }
   const gap=length-outer;
   assert.ok(gap>-.001,`${name} crossed the stock by ${-gap} in pose ${frame}`);
   if(name.endsWith('-3.L'))tips.set(name,Math.min(tips.get(name)??Infinity,gap));
  }
  assert.equal(tips.size,5);
  for(const [name,gap] of tips)assert.ok(gap<.001,`${name} detached by ${gap}`);
 }
});

// Signed distance to the rim, brass head and hull, in millimetres. Measure
// posed glove vertices so a correct wrist transform cannot hide a finger gap.
function shellContacts(hand:T.Mesh,shell:T.Object3D,ids:number[]){
 const matrix=shell.matrixWorld.clone().invert().multiply(hand.matrixWorld);
 const v=new T.Vector3(),gap=[Infinity,Infinity];
 for(const index of ids){
  hand.getVertexPosition(index,v).applyMatrix4(matrix).multiplyScalar(1000);
  const radius=Math.hypot(v.x,v.y);
  const drum=(r:number,from:number,to:number)=>{
   const a=radius-r,b=Math.max(from-v.z,v.z-to);
   return a<0&&b<0?Math.max(a,b):Math.hypot(Math.max(a,0),Math.max(b,0));
  };
  const i=v.x<0?0:1;
  gap[i]=Math.min(gap[i],drum(13.4,-1.65,1.5),drum(12.5,0,18),drum(12,1,65));
 }
 return gap;
}

test('the first person glove holds both shell rims or pinches a single shell and returns to the wood',async t=>{
 const bytes=readFileSync('public/shooter/models/viewmodel-hands.glb');
 const {scene}=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'');
 const root=new T.Group(),gun=createMillShotgun();root.add(scene,gun);
 const hand=scene.getObjectByName('hand-l') as T.Mesh,sleeve=scene.getObjectByName('view-sleeve-l')!;
 for(const part of [hand,sleeve]){part.position.y-=.041;part.position.z-=.074;}
 const {skin,cloth}=applyHandMaterials(root,0x62624b,true);
 const arms=createViewmodelArms(root);
 const reload=createShotgunViewReload(root,gun.userData.shotgunMotion);
 t.after(()=>{
  root.traverse(o=>{if(o instanceof T.Mesh){o.geometry.dispose();o.material.dispose();}});
  skin?.dispose();cloth?.dispose();
 });
 const start=hand.position.clone(),cuff=hand.position.distanceTo(sleeve.position);
 const ids=Array.from({length:hand.geometry.attributes.position.count},(_,i)=>i);
 const shells=['guss-left','guss-right'].map(name=>gun.getObjectByName(name)!);
 for(const ammo of [0,1]){
  for(const phase of [.448,.48,.539,.57,.60,.606]){
   reload(phase,ammo);arms.update(0);root.updateMatrixWorld(true);
   assert.ok(Math.abs(hand.position.distanceTo(sleeve.position)-cuff)<1e-6);
   for(let side=ammo;side<2;side++){
    const shell=shells[side],gap=shellContacts(hand,shell,ids);
    assert.ok(shell.visible&&Math.min(...gap)>-.6&&gap[side]<.6,`loaded rim at ${phase}: ${gap}`);
    if(ammo)assert.ok(gap[0]<.6);
   }
  }
  reload(0,ammo);
  assert.ok(hand.position.distanceTo(start)<1e-6);
  assert.ok(shells.every(s=>!s.visible));
 }
});

test('world hand contacts the same two moving shotgun shells across the draw and approach',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const m=new T.MeshStandardMaterial(),h=createHuman(data,'de','foundry',m,'foundry-blue',false,'crew-0');
 t.after(()=>{h.dispose();m.dispose();});
 const p=makePlayer('probe','Test','de'),root=h.group;
 Object.assign(p,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-blue',weapon:SHOTGUN_ID});
 const hand=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh)!;
 const ids=[...new Set(hand.geometry.index!.array)].filter(i=>
   /^finger.*\.L$/.test(hand.skeleton.bones[hand.geometry.attributes.skinIndex.getX(i)].name));
 assert.ok(ids.length>100);
 for(let i=0;i<60;i++)h.update(p,i*1000/60,1/60);
 const duration=weapons[SHOTGUN_ID].reload;
 for(const ammo of [0,1]){
  const start=1000+ammo*duration;
  p.reloadAt=start+duration;p.ammo=ammo;
  for(const phase of [.46,.539,.606]){
   h.update(p,start+duration*phase,1/60);root.updateMatrixWorld(true);
   for(const name of ammo?['guss-right']:['guss-left','guss-right']){
    const shell=root.getObjectByName(name)!,gap=shellContacts(hand,shell,ids);
    assert.ok(shell.visible&&Math.min(...gap)>-1&&Math.min(...gap)<1,`world rim at ${phase}: ${gap}`);
    if(ammo)assert.ok(Math.max(...gap)<1);
   }
  }
 }
});

test('the shotgun index finger curls to the actual trigger and returns to the receiver',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const m=new T.MeshStandardMaterial(),h=createHuman(data,'de','foundry',m,'foundry-blue',false,'crew-0');
 t.after(()=>{h.dispose();m.dispose();});
 const p=makePlayer('probe','Test','de'),root=h.group;
 Object.assign(p,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-blue',weapon:SHOTGUN_ID});
 const gun=root.getObjectByName('held-weapon')!;
 for(let i=0;i<60;i++)h.update(p,i*1000/60,1/60);
 const {faces}=surface(gun.getObjectByName('guss13')!,gun);
 const isTrigger=({x,y,z}:T.Vector3)=>Math.abs(x+.016)<.0032&&y<-.008&&y>-.0415&&z<-.018&&z>-.037;
 const trigger=faces.filter(f=>isTrigger(f.a)&&isTrigger(f.b)&&isTrigger(f.c));
 assert.ok(trigger.length>60);
 const hand=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh)!;
 const ids=[...new Set(hand.geometry.index!.array)].filter(i=>
   hand.skeleton.bones[hand.geometry.attributes.skinIndex.getX(i)].name==='finger2-3.R');
 const point=new T.Vector3(),near=new T.Vector3(),toGun=new T.Matrix4();
 function gap(){
  root.updateMatrixWorld(true);
  toGun.copy(gun.matrixWorld).invert().multiply(hand.matrixWorld);
  let nearest=Infinity;
  for(const id of ids){
   hand.getVertexPosition(id,point).applyMatrix4(toGun);
   for(const face of trigger)nearest=Math.min(nearest,face.closestPointToPoint(point,near).distanceToSquared(point));
  }
  return Math.sqrt(nearest);
 }
 const idle=gap();assert.ok(idle>.027);
 p.fireAt=1000+weapons[SHOTGUN_ID].interval;
 let last=idle;
 for(let i=1;i<=75;i++){
  const now=1000+i*1000/60;
  h.update(p,now,1/60,now);
  if(i<=20&&i%4===0){
   const next=gap();
   assert.ok(next<last);last=next;
  }
 }
 assert.ok(last<.001,'glove above trigger by '+last);
 assert.ok(Math.abs(gap()-idle)<.0002);
});

test('the leather fingertips wrap the actual wood stock without folding the wrist',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
 const {faces}=await geometry(t,'kar98k'),m=new T.MeshStandardMaterial();
 const human=createHuman(data,'fr','foundry',m,'foundry-rust',false,'crew-0');
 t.after(()=>{human.dispose();m.dispose();});
 const p=makePlayer('probe','Test','fr'),root=human.group;
 Object.assign(p,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-rust',weapon:0});
 for(let i=0;i<60;i++)human.update(p,i*1000/60,1/60);
 root.updateMatrixWorld(true);
 const mesh=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh)!;
 const {position,skinIndex}=mesh.geometry.attributes;
 const toGun=root.getObjectByName('held-weapon')!.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
 const closest=new T.Vector3(),v=new T.Vector3();
 const probes=faces.filter(({a,b,c})=>Math.min(a.z,b.z,c.z)<.13&&Math.max(a.z,b.z,c.z)>-.08);
 const gaps=new Map([1,2,3,4,5].map(d=>['finger'+d+'-3.R',Infinity]));
 for(const i of new Set(mesh.geometry.index!.array)){
  const bone=mesh.skeleton.bones[skinIndex.getX(i)].name;
  if(!gaps.has(bone))continue;
  mesh.applyBoneTransform(i,v.fromBufferAttribute(position,i)).applyMatrix4(toGun);
  let min=gaps.get(bone)!;
  for(const face of probes)min=Math.min(min,face.closestPointToPoint(v,closest).distanceTo(v));
  gaps.set(bone,min);
 }
 for(const [name,distance] of gaps)assert.ok(distance<.0035,name+' floating over stock by '+distance);
 const index=mesh.geometry.index!.array;
 const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),n=new T.Vector3();
 let tested=0;
 for(let j=0;j<index.length;j+=3){
  const ia=index[j],ib=index[j+1],ic=index[j+2];
  const names=[ia,ib,ic].map(i=>mesh.skeleton.bones[skinIndex.getX(i)].name);
  if(!names.every(name=>/^(lowerarm02|wrist)\./.test(name))||!names.some(name=>name.startsWith('wrist.')))continue;
  a.fromBufferAttribute(position,ia);b.fromBufferAttribute(position,ib);c.fromBufferAttribute(position,ic);
  T.Triangle.getNormal(a,b,c,n);
  if(n.lengthSq()<.5)continue;
  // Move a point along the original normal with the same skin weights.
  // An inside-out triangle would face away from that point after posing.
  mesh.applyBoneTransform(ia,n.add(a));
  mesh.applyBoneTransform(ia,a);mesh.applyBoneTransform(ib,b);mesh.applyBoneTransform(ic,c);
  n.sub(a);T.Triangle.getNormal(a,b,c,v);
  assert.ok(v.dot(n)>0,'inverted cuff at triangle '+j/3);
  tested++;
 }
 assert.ok(tested>300,'both cuffs must be exercised');
});

for(const [id,name] of [[1,'luger'],[11,'p38']] as const){
 test('the surviving hand grips the '+name+' through the switch, recoil and recovery',async t=>{
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
  const {faces}=await geometry(t,name),material=new T.MeshStandardMaterial();
  t.after(()=>material.dispose());
  const bounds=faces.map(face=>({face,box:new T.Box3().setFromPoints([face.a,face.b,face.c])}));
  for(const side of ['L','R']){
   const p=makePlayer('crew-1','Probe','fr');
   Object.assign(p,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-rust',weapon:0});
   const human=createHuman(data,'fr','foundry',material,p.uniform,false,p.id),root=human.group;
   t.after(()=>human.dispose());
   const mesh=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh)!;
   const {position,skinIndex}=mesh.geometry.attributes;
   const gun=root.getObjectByName('held-weapon')!;
   const at=(joint:string)=>root.getObjectByName(joint+'.'+side)!.getWorldPosition(new T.Vector3());
   const tip=new T.Vector3(),nearest=new T.Vector3();
   for(let i=0;i<78;i++){
    const time=i*1000/60;
    if(i===6){p.injuries.lost=side==='L'?4:2;p.weapon=id;}
    if(i===47)p.fireAt=time+weapons[id].interval;
    human.update(p,time,1/60,time);root.updateMatrixWorld(true);
    if(i<6)continue;
    assert.ok(gun.visible);
    const wrist=at('wrist');
    const bend=at('finger3-1').sub(wrist).angleTo(wrist.clone().sub(at('lowerarm01')));
    assert.ok(bend<.88,`${side} wrist at frame ${i} bent by ${bend} radians`);
    if(i!==8&&i!==67)continue;
    const space=gun.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    const gaps=new Map([1,2,3,4,5].map(d=>['finger'+d+'-3.'+side,Infinity]));
    for(const n of new Set(mesh.geometry.index!.array)){
     const bone=mesh.skeleton.bones[skinIndex.getX(n)].name;
     if(!gaps.has(bone))continue;
     mesh.applyBoneTransform(n,tip.fromBufferAttribute(position,n)).applyMatrix4(space);
     let best=gaps.get(bone)!;
     for(const {box,face} of bounds)if(box.distanceToPoint(tip)<best)best=Math.min(best,face.closestPointToPoint(tip,nearest).distanceTo(tip));
     gaps.set(bone,best);
    }
    for(const [bone,gap]of gaps)assert.ok(gap<.0035,`${bone} at frame ${i} missed by ${gap}`);
   }
  }
 });
}

test('foundry actors vary their stance and carry but settle on the same sight line',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
 const poses=['crew-0','crew-1','crew-2','crew-3','crew-4','crew-5','crew-0'].map(id=>{
  const m=new T.MeshStandardMaterial(),human=createHuman(data,'fr','foundry',m,'foundry-rust',false,id);
  const p=makePlayer(id,id,'fr'),root=human.group,gun=root.getObjectByName('held-weapon')!;
  Object.assign(p,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-rust',weapon:0});
  const joint=(name:string)=>root.getObjectByName(name)!;
  const at=(name:string)=>joint(name).getWorldPosition(new T.Vector3());
  const local=(name:string)=>at(name).applyMatrix4(gun.matrix.clone().invert());
  let time=0;
  function advance(frames:number){
   for(let i=0;i<frames;i++){
    human.update(p,time,1/30,time);
    root.updateMatrixWorld(true);time+=1000/30;
   }
  }
  try{
   advance(36);
   const boot=at('foot.R'),hip=at('root'),width=boot.x-at('foot.L').x,carry=gun.rotation.x;
   const index=local('finger2-3.R'),middle=local('finger3-3.R'),grip=joint('finger3-2.L').quaternion.clone();
   assert.ok(local('finger1-3.L').x<-.045&&local('finger3-3.L').x>.01,'thumb must oppose curled fingers');
   advance(55);
   assert.ok(boot.distanceTo(at('foot.R'))<.001,'standing foot slipped');
   const shift=hip.distanceTo(at('root'));
   p.fireAt=time+weapons[0].interval;
   advance(14);
   assert.ok(Math.abs(gun.rotation.y)<.01&&Math.abs(gun.rotation.x)<.01);
   assert.ok(index.distanceTo(local('finger2-3.R'))>.025);
   assert.ok(middle.distanceTo(local('finger3-3.R'))<.002,'gripping fingers followed the index');
   p.reloadAt=time+.85*weapons[0].reload;
   advance(4);
   assert.ok(grip.angleTo(joint('finger3-2.L').quaternion)>.22,'support hand stayed clenched');
   p.reloadAt=0;advance(12);
   assert.ok(grip.angleTo(joint('finger3-2.L').quaternion)<.001,'grip failed to return');
   return {width,carry,shift};
  }finally{human.dispose();m.dispose();}
 });
 assert.deepEqual(poses[0],poses.at(-1));
 const range=(values:number[])=>Math.max(...values)-Math.min(...values);
 assert.ok(range(poses.map(p=>p.width))>.04);
 assert.ok(range(poses.map(p=>p.carry))>.1);
 assert.ok(poses.some(p=>p.shift>.015));
});

test('grip IK visits the shared spine once and follows a moving parent across weapon switches',t=>{
 const parent=new T.Group(),root=new T.Group();
 parent.add(root);
 const bones:{name:string;parent:number;head:number[]}[]=data.bones;
 const rig=bones.map(({name})=>Object.assign(new T.Bone(),{name}));
 for(const [i,{head,parent}] of bones.entries()){
  const bone=rig[i];
  bone.position.fromArray(head);
  if(parent>=0)bone.position.sub(new T.Vector3().fromArray(bones[parent].head));
  (rig[parent]??root).add(bone);
 }
 const chain=(side:string)=>rigArm(root,['upperarm01.'+side,'lowerarm01.'+side,'wrist.'+side])!;
 const armL=chain('L'),armR=chain('R'),held=createActorEquipment(root,{armL,armR});
 t.after(()=>held.dispose());
 const p=makePlayer('stock','Stock','de');
 p.uniform='foundry-blue';
 const spine=root.getObjectByName('spine01')!;
 const visits=t.mock.method(spine,'updateMatrix');
 const joints=[held.mount,armL.upper,armL.lower,armL.hand,armR.upper,armR.lower,armR.hand];
 for(const weapon of [0,1,2] as const){
  p.weapon=weapon;
  spine.rotation.y=.12*(1+weapon);
  const time=1000+weapon*700;
  function pose(){
   visits.mock.resetCalls();
   held.update(p,time,time);
   assert.equal(visits.mock.callCount(),1);
   return joints.map(joint=>joint.matrix.elements.slice());
  }
  const reference=pose();
  parent.position.set(13+weapon,2,-7);parent.rotation.y+=.9;
  const moved=pose();
  for(const [i,matrix] of moved.entries())for(const [j,value] of matrix.entries()){
   assert.ok(Math.abs(value-reference[i][j])<1e-10,joints[i].name+' changed in actor space');
  }
 }
});

for(const [weapon,name] of [[0,'kar98k'],[2,'mp40']] as const){
 test(name+' stock, grip and reload follow the skinned actor at 30 and 60 Hz',async t=>{
  t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
  const {vertices,plate}=await geometry(t,name),cap=new T.Box3().setFromPoints(plate).getCenter(new T.Vector3());
  for(const hz of [30,60]){
   const material=new T.MeshStandardMaterial(),human=createHuman(data,'de','foundry',material,'foundry-blue');
   t.after(()=>{human.dispose();material.dispose();});
   const player=makePlayer('stock','Stock','de'),root=human.group,mount=root.getObjectByName('held-weapon')!;
   Object.assign(player,{x:0,y:0,z:0,yaw:0,grounded:true,uniform:'foundry-blue',weapon});
   const jacket=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh&&
    o.material instanceof T.MeshStandardMaterial&&o.material.map?.name.endsWith('/image-0.webp')===true);
   assert.ok(jacket);
   const bone=(id:string)=>root.getObjectByName(id)!.getWorldPosition(new T.Vector3()).sub(root.position);
   const inverse=new T.Matrix4(),point=new T.Vector3(),closest=new T.Vector3(),arm=new T.Line3();
   let frame=0,previous:T.Quaternion|undefined,palm:T.Vector3|undefined;
   for(const action of ['stand','sprint','fire','reload','stand'] as const){
    const gun=weapons[weapon],frames=action==='fire'?hz/2:action==='reload'?Math.round(hz*gun.reload/1000):hz;
    for(let i=1;i<=frames;i++){
     const now=++frame*1000/hz;
     player.sprinting=action==='sprint';
     if(player.sprinting)player.z-=6.2/hz;
     if(action==='fire'&&now>=player.fireAt)player.fireAt=now+gun.interval;
     player.reloadAt=action==='reload'?now+gun.reload*(1-i/frames):0;
     root.position.set(player.x,player.y,player.z);
     human.update(player,now,1/hz,now);root.updateMatrixWorld(true);
     if(frame<hz*.6)continue;
     const at=hz+' Hz '+action+' frame '+i;
     inverse.copy(mount.matrix).invert();
     const shoulder=bone('upperarm01.R'),elbow=bone('lowerarm01.R'),wrist=bone('wrist.R'),left=bone('wrist.L');
     const across=shoulder.clone().sub(bone('upperarm01.L')).normalize();
     const forward=new T.Vector3(across.z,0,-across.x).normalize();
     const butt=cap.clone().applyMatrix4(mount.matrix);
     assert.ok(butt.clone().sub(shoulder).dot(forward)>.035,at+' stock behind shoulder');
     arm.set(shoulder.clone().applyMatrix4(inverse),elbow.clone().applyMatrix4(inverse));
     let clearance=Infinity;
     for(const v of plate)clearance=Math.min(clearance,arm.closestPointToPoint(v,true,closest).distanceTo(v));
     assert.ok(clearance>.062,at+' stock against arm '+clearance);
     if(previous)assert.ok(previous.angleTo(mount.quaternion)*hz<8,at+' abrupt rotation');
     if(palm)assert.ok(left.distanceTo(palm)*hz<3.8,at+' support hand jumped');
     previous=mount.quaternion.clone();palm=left;
     if(i===frames){
      for(const side of ['R','L']){
       const knuckle=bone('finger2-1.'+side).applyMatrix4(inverse);
       assert.ok(vertices.some(v=>knuckle.distanceToSquared(v)<.021**2),at+' detached grip '+side);
      }
      assert.ok(angle(elbow,wrist,bone('finger3-1.R'))>110,at+' wrist bent back');
     }
     if(action==='fire'&&i===frames){
      // Check contact against the deformed shoulder of the coat in weapon space.
      const p=jacket.geometry.getAttribute('position');
      let gap=Infinity;
      for(let j=0;j<p.count;j++){
       if(p.getY(j)<1.17||p.getX(j)<-.03||p.getX(j)>.27)continue;
       jacket.applyBoneTransform(j,point.fromBufferAttribute(p,j)).applyMatrix4(jacket.matrixWorld).sub(root.position).applyMatrix4(inverse);
       if(point.distanceToSquared(cap)>.12**2)continue;
       for(const v of plate)gap=Math.min(gap,point.distanceTo(v));
      }
      assert.ok(gap<.018,at+' stock floating above jacket '+gap);
     }
     if(action==='reload'){
      assert.ok(angle(bone('upperarm01.L'),bone('lowerarm01.L'),left)<164,at+' locked elbow');
      if(i===Math.round(frames*.28))assert.ok(shoulder.y-left.y>.25,at+' missed belt');
      if(i===Math.round(frames*.72)){
       const index=bone('finger2-1.L').applyMatrix4(inverse);
       assert.ok(name==='kar98k'?index.y>.045&&index.z>-.15:index.y<-.035&&index.z<-.21,at+' missed feed');
      }
     }
    }
   }
  }
 });
}
