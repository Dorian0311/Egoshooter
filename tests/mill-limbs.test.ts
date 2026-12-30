import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {makePlayer,type Snapshot} from '../shared/game';
import {limbBits} from '../shared/injuries';
import type {BodyPartItem,Corpse} from '../shared/remains';
import {createHuman} from '../client/humanoid';
import {createAnatomy} from '../client/anatomy';
import {capturePart,projectionPoints} from '../client/limbGeometry';
import {createRemainsScene,freezeRemains} from '../client/remainsScene';
import {createWoundGeometry,createWoundMaterial,setWoundDetail} from '../client/woundSurfaces';
import {wickEdge} from '../client/millStains';
import {createLimbMotion,floorProjection,orientLimb} from '../client/millLimbMotion';

const parts=['head','armL','armR','legL','legR'] as const;
const identity={sourceId:'mill-worker',sourceLife:1,name:'A',uniform:'foundry-rust',team:'fr',kind:'human'} as const;
function fixture(t:TestContext){
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const read=(file:string)=>JSON.parse(readFileSync('public/shooter/'+file,'utf8'));
 const data={...read('characters/humanoid.json'),motion:read('animations/locomotion.json'),coat:read('characters/greatcoat/foundry.json')};
 const material=new T.MeshStandardMaterial(),human=createHuman(data,'fr','foundry',material,identity.uniform,false,identity.sourceId);
 const actor=new T.Group(),root=human.group;actor.add(root);
 const p=makePlayer(identity.sourceId,'A','fr');
 Object.assign(p,{x:0,y:0,z:0,yaw:0,uniform:identity.uniform});
 const anatomy=createAnatomy(root);actor.userData={life:1,anatomy};
 for(let i=0;i<20;i++)human.update(p,i*1000/60,1/60);
 actor.updateMatrixWorld(true);
 t.after(()=>{anatomy.dispose();human.dispose();material.dispose();});
 return {root,anatomy,actor};
}

test('rigid support points preserve the full haircut silhouette and ignore edited or hidden triangles',t=>{
 const {anatomy}=fixture(t),head=anatomy.detach('head')!;
 const hair=head.getObjectByName('foundry-hair') as T.Mesh;
 const shape=hair.geometry,index=shape.index!,position=shape.attributes.position as T.BufferAttribute;
 const hull=projectionPoints(shape,'bounds');assert.ok(hull&&hull.count<position.count/10);
 assert.equal(projectionPoints(shape,'floor'),hull);
 assert.equal(projectionPoints(shape,'strips'),undefined);
 const a=new T.Box3(),b=new T.Box3(),v=new T.Vector3();
 for(let i=0;i<36;i++){
  head.rotation.set(i*.83,Math.sin(i)*3,i*1.67);
  head.position.set(i-14,.003*i,5.25);
  head.updateMatrixWorld(true);
  a.makeEmpty();b.makeEmpty();
  for(let k=0;k<position.count;k++)a.expandByPoint(v.fromBufferAttribute(position,k).applyMatrix4(hair.matrixWorld));
  for(let k=0;k<hull.count;k++)b.expandByPoint(v.fromBufferAttribute(hull,k).applyMatrix4(hair.matrixWorld));
  assert.deepEqual(b,a);
  assert.equal(floorProjection(hair),a.min.y);
 }
 shape.setDrawRange(3,3);
 assert.equal(projectionPoints(shape,'floor'),undefined);
 let low=Infinity;
 for(let j=3;j<6;j++)low=Math.min(low,v.fromBufferAttribute(position,index.getX(j)).applyMatrix4(hair.matrixWorld).y);
 assert.equal(floorProjection(hair),low);
 shape.setDrawRange(0,index.count);position.needsUpdate=true;
 assert.equal(projectionPoints(shape,'bounds'),undefined);
 head.traverse(o=>{if(o instanceof T.Mesh){
  o.geometry.dispose();
  for(const m of [o.material].flat())m.dispose();
 }});
});

test('captured surface channels stay private and respond to source updates',()=>{
 const source=new T.BufferGeometry();
 source.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
 const color=new T.Float32BufferAttribute([.1,.2,.3,.4,.5,.6,.7,.8,.9],3);
 const uv=new T.Uint16BufferAttribute([4,8,65535,0,0,65535],2,true);
 source.setAttribute('color',color);source.setAttribute('uv',uv);
 const mesh=new T.Mesh(source,new T.MeshBasicMaterial());
 const cut={mesh,indices:new Uint32Array([1,2,0]),parts:['head' as const],
  groups:[{start:0,count:3,materialIndex:0}]};
 const take=()=>capturePart(cut,'head',new T.Vector3())!;
 const first=take();
 first.attributes.color.setX(0,-1);
 const second=take();
 assert.equal(second.attributes.color.getX(0),color.getX(1));
 assert.equal(second.attributes.uv.getX(0),1);
 color.setX(1,.125);color.needsUpdate=true;
 const third=take();
 assert.equal(third.attributes.color.getX(0),.125);
 assert.notEqual(third.attributes.color.getX(0),second.attributes.color.getX(0));
 assert.equal(first.attributes.color.getX(0),-1);
 for(const g of [first,second,third,source])g.dispose();
 mesh.material.dispose();
});

test('a repeated capture uses the latest joint transforms and any edits to the weights or slots',()=>{
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
 geometry.setAttribute('normal',new T.Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3));
 const weights=new T.Float32BufferAttribute([1,0,0,0,.25,.75,0,0,1,0,0,0],4);
 const joints=new T.Uint16BufferAttribute([0,0,0,0,0,1,0,0,1,0,0,0],4);
 geometry.setAttribute('skinWeight',weights);geometry.setAttribute('skinIndex',joints);
 const mesh=new T.SkinnedMesh(geometry,new T.MeshBasicMaterial());
 const base=new T.Bone(),tip=new T.Bone();mesh.add(base);base.add(tip);
 mesh.bind(new T.Skeleton([base,tip]));
 const cut={mesh,indices:new Uint32Array([0,1,2]),parts:['head' as const],
  groups:[{start:0,count:3,materialIndex:0}]};
 function check(expected:number){
  mesh.updateMatrixWorld(true);
  const readers=new Map<T.Mesh,(index:number,out:T.Vector3)=>T.Vector3>();
  const piece=capturePart(cut,'head',new T.Vector3(),readers)!;
  assert.equal(piece.attributes.position.getY(1),expected);
  const read=readers.get(mesh);assert.ok(read);
  for(let i=0;i<3;i++)assert.deepEqual(read(i,new T.Vector3()),mesh.getVertexPosition(i,new T.Vector3()));
  piece.dispose();
 }
 mesh.position.x=58.313715;tip.position.x=.047303;
 tip.position.y=2;check(1.5);
 tip.position.y=4;check(3);
 joints.setXY(1,1,0);joints.needsUpdate=true;check(1);
 weights.setXY(1,.5,.5);weights.needsUpdate=true;check(2);
 geometry.dispose();mesh.material.dispose();mesh.skeleton.dispose();
});

test('preparing a settled worker first keeps both contours identical and each injury private',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const read=(file:string)=>JSON.parse(readFileSync('public/shooter/'+file,'utf8'));
 const source={...read('characters/humanoid.json'),motion:read('animations/locomotion.json'),coat:read('characters/greatcoat/foundry.json')};
 const mat=new T.MeshStandardMaterial();t.after(()=>mat.dispose());
 function build(purpose:'actor'|'remains',data=source){
  const human=createHuman(data,'fr','foundry',mat,identity.uniform,false,identity.sourceId,purpose);
  const a=createAnatomy(human.group);a.setLost(0);
  const pieces=human.group.children.filter((m):m is T.SkinnedMesh=>m instanceof T.SkinnedMesh);
  assert.equal(pieces.length,3);
  t.after(()=>{a.dispose();human.dispose();});
  return {a,group:human.group,pieces};
 }
 const prepared=build('remains'),live=build('actor'),cold=build('actor',{...source,indices:source.indices.slice(),coat:structuredClone(source.coat)});
 for(const [i,piece] of live.pieces.entries()){
  const copy=prepared.pieces[i];
  assert.equal(piece.geometry.getAttribute('skinIndex').array,copy.geometry.getAttribute('skinIndex').array);
  assert.notEqual(piece.geometry.index!.array,copy.geometry.index!.array);
  assert.notEqual(piece.skeleton,copy.skeleton);
  assert.notEqual(piece.material,copy.material);
  assert.deepEqual(piece.geometry.getAttribute('skinWeight').array,cold.pieces[i].geometry.getAttribute('skinWeight').array);
 }
 const original=live.pieces.map(p=>p.geometry.index!.array.slice());
 for(const part of parts){
  prepared.a.setLost(limbBits[part]);
  for(const [i,piece] of live.pieces.entries())assert.deepEqual(piece.geometry.index!.array,original[i]);
  live.a.setLost(limbBits[part]);cold.a.setLost(limbBits[part]);
  const rim=(group:T.Group)=>(group.getObjectByName('lining-'+part) as T.Mesh).geometry;
  assert.ok(rim(live.group).index!.count>0);
  for(const worker of [prepared,cold]){
   assert.deepEqual(rim(live.group).index!.array,rim(worker.group).index!.array);
   for(const [i,piece] of live.pieces.entries()){
    const n=piece.geometry.drawRange.count,g=worker.pieces[i].geometry;
    assert.equal(g.drawRange.count,n);
    assert.deepEqual(g.index!.array.subarray(0,n),piece.geometry.index!.array.subarray(0,n));
   }
  }
  live.a.setLost(0);
 }
});

test('different 3D cuts share a packed roughness/bump texture and leave a closed lining',()=>{
 const mat=createWoundMaterial();
 assert.ok(mat.bumpMap&&mat.bumpMap===mat.roughnessMap);
 const pixels=(mat.bumpMap as T.DataTexture).image;
 assert.equal(pixels.width,512);assert.equal(pixels.height,512);
 const packed=pixels.data as Uint8Array;
 let minimum=255,maximum=0;
 for(let i=1;i<packed.length;i+=4){minimum=Math.min(minimum,packed[i]);maximum=Math.max(maximum,packed[i]);}
 assert.ok(minimum>=50&&maximum===255,'coarse cloth roughness must saturate instead of wrapping to glossy black');
 const signatures=new Set<string>();
 for(const part of parts){
  const g=createWoundGeometry(part,.075),p=g.getAttribute('position');
  assert.ok(g.index&&g.index.count<4500&&g.index.count>2500);
  assert.ok(p.count<g.index.count/4,'adjacent surface triangles must reuse the same attributes');
  assert.ok(g.userData.lining.count>100);
  const size=g.boundingBox!.getSize(new T.Vector3());
  signatures.add(size.toArray().map(n=>n.toFixed(5)).join('/'));
  if(part!=='head')assert.ok(size.y>.041);
  g.dispose();
 }
 assert.equal(signatures.size,5);mat.dispose();
});

test('both cut ends follow the posed mill rig and reduced detail survives a corpse bake',async t=>{
 const {root,anatomy}=fixture(t);
 anatomy.setLost(31);
 for(const part of parts){
  const source=root.getObjectByName('wound-'+part)!;
  const piece=anatomy.detach(part)!;
  assert.ok(source.visible&&piece);
  const cap=piece.getObjectByName('wound-'+part)!;
  const direction=(o:T.Object3D)=>new T.Vector3(0,1,0).applyQuaternion(o.getWorldQuaternion(new T.Quaternion()));
  assert.ok(source.getWorldPosition(new T.Vector3()).distanceTo(cap.getWorldPosition(new T.Vector3()))<1e-5);
  assert.ok(direction(source).dot(direction(cap))<-.999);
  piece.traverse(o=>{if(o instanceof T.Mesh){
   o.geometry.dispose();
   for(const material of Array.isArray(o.material)?o.material:[o.material])material.dispose();
  }});
 }
 const tissue=root.getObjectByName('tissue-head') as T.Mesh;
 const stain=root.getObjectByName('wicking-head') as T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>;
 assert.equal(stain.material.map?.name,'mill-seam');
 wickEdge(stain,0);
 const first=stain.material.alphaTest;
 wickEdge(stain,.31);
 const middle=stain.material.alphaTest;
 wickEdge(stain,.62);
 assert.ok(first>middle&&middle>stain.material.alphaTest);
 anatomy.setLost(31,true);
 assert.equal(stain.visible,false);
 assert.ok(tissue.geometry.drawRange.start>0);
 const frozen=await freezeRemains(root),neck=frozen.getObjectByName('tissue-head') as T.Mesh;
 const rim=frozen.getObjectByName('lining-head');
 assert.ok(rim&&rim.parent===neck,'the hidden neck must not leave a ring on an intact corpse');
 const cured=frozen.getObjectByName('wicking-head');
 assert.ok(cured&&cured.parent===neck&&!cured.visible&&!cured.castShadow);
 assert.ok(neck.geometry.drawRange.start>0);
 setWoundDetail(frozen,false);
 assert.ok(cured.visible&&!stain.visible);
 assert.equal(neck.geometry.drawRange.start,0);
 assert.ok(tissue.geometry.drawRange.start>0);
 anatomy.setLost(31,false);
 assert.equal(stain.visible,true);
 assert.equal(tissue.geometry.drawRange.start,0);
 frozen.traverse(o=>{if(o instanceof T.Mesh)o.geometry.dispose();});
});

test('a remote cut preserves every face triangle and scalp coordinate before the next render',t=>{
 const {root,anatomy,actor}=fixture(t);
 const live=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh&&o.geometry.hasAttribute('portrait'))!;
 const original=live.geometry.index!.array.slice();
 actor.position.set(17,1.3,-13);actor.rotation.y=.75;
 anatomy.setLost(limbBits.head);
 const cut=anatomy.detach('head')!;
 t.after(()=>cut.traverse(o=>{if(o instanceof T.Mesh){
  o.geometry.dispose();
  for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();
 }}));
 actor.updateMatrixWorld(true);cut.updateMatrixWorld(true);
 const detached=cut.children.find((o):o is T.Mesh=>o instanceof T.Mesh&&o.geometry.hasAttribute('portrait'))!;
 const captured=detached.geometry,index=captured.index!,skin=live.geometry;
 const keep=skin.index!.array,limit=skin.drawRange.count;
 assert.equal(limit+index.count,original.length);
 assert.ok(captured.getAttribute('position').count<index.count/2);
 const actual=new T.Vector3(),expected=new T.Vector3();
 let kept=0,corner=0;
 for(let i=0;i<original.length;i+=3){
  if(kept<limit&&original[i]===keep[kept]&&original[i+1]===keep[kept+1]&&original[i+2]===keep[kept+2]){
   kept+=3;continue;
  }
  for(let j=0;j<3;j++){
   const from=original[i+j],to=index.getX(corner++);
   if(corner%19)continue;
   live.getVertexPosition(from,expected).applyMatrix4(live.matrixWorld);
   detached.getVertexPosition(to,actual).applyMatrix4(detached.matrixWorld);
   assert.ok(expected.distanceTo(actual)<1e-5);
   for(const key of ['uv','color','portrait','roots']){
    const src=skin.getAttribute(key),dst=captured.getAttribute(key);
    for(let k=0;k<src.itemSize;k++)assert.equal(src.getComponent(from,k),dst.getComponent(to,k));
   }
  }
 }
 assert.equal(corner,index.count);
});

test('both sides of a cut meet at the posed neck, sleeve or trouser boundary, including after a turn',t=>{
 const {root,anatomy,actor}=fixture(t);
 actor.position.set(13,.91,-9);actor.rotation.y=.62;
 anatomy.setLost(31);
 for(const part of parts){
  const joint=root.getObjectByName(part==='head'?'head':part.startsWith('arm')?'upperarm01.'+part.at(-1):'upperleg01.'+part.at(-1))!;
  joint.rotateZ(.48);joint.rotateX(-.24);
  const piece=anatomy.detach(part)!;
  piece.updateMatrixWorld(true);
  const live=root.getObjectByName('lining-'+part),other=piece.getObjectByName('lining-'+part);
  const cap=root.getObjectByName('tissue-'+part);
  assert.ok(live instanceof T.SkinnedMesh&&other instanceof T.Mesh&&cap instanceof T.Mesh);
  const a=new T.Vector3(),b=new T.Vector3();
  const n=live.geometry.getAttribute('position').count;
  const rows=6;
  assert.equal(n%rows,0);
  assert.ok(n>60);
  assert.equal(n,other.geometry.getAttribute('position').count);
  for(const rim of [live,other]){
   const stain=rim.getObjectByName('wicking-'+part);
   assert.ok(stain instanceof T.Mesh&&!stain.castShadow);
   const uv=stain.geometry.attributes.uv;
   let edges=0,wet=0;
   for(let i=0;i<uv.count;i++){
    if(uv.getY(i)<.55)wet++;
    if(uv.getY(i)>.0002)continue;
    stain.getVertexPosition(i,a).applyMatrix4(stain.matrixWorld);
    let d=Infinity;
    for(let j=0;j<n;j+=rows){
     rim.getVertexPosition(j,b).applyMatrix4(rim.matrixWorld);
     d=Math.min(d,a.distanceTo(b));
    }
    assert.ok(d<1e-5,'wicking must start on the actual animated boundary');
    edges++;
   }
   assert.ok(edges>20&&wet>edges);
  }
  if(part==='head'){
   const ids=live.geometry.index!,vertices=live.geometry.attributes.position;
   let rise=0,count=0;
   for(let i=0;i<ids.count;i+=6*(rows-1)){
    rise+=Math.abs(vertices.getY(ids.getX(i))-vertices.getY(ids.getX(i+1)));
    count++;
   }
   assert.ok(count>=32&&rise/count<.006,'the cut must follow complete face pairs around the neck');
  }
  for(let i=0;i<n;i+=rows){
   live.getVertexPosition(i,a).applyMatrix4(live.matrixWorld);
   other.getVertexPosition(i,b).applyMatrix4(other.matrixWorld);
   assert.ok(a.distanceTo(b)<1e-5,'detached hem drifted away from the jacket');
   if(part==='head'){
    const profile=new T.Vector3(),outer=cap.worldToLocal(a).y;
    const crease=cap.worldToLocal(live.getVertexPosition(i+2,profile).applyMatrix4(live.matrixWorld)).y;
    const lip=cap.worldToLocal(live.getVertexPosition(i+1,profile).applyMatrix4(live.matrixWorld)).y;
    assert.ok(lip>Math.min(outer,crease),'skin edge must roll into the lining');
   }
   cap.worldToLocal(live.getVertexPosition(i+rows-1,a).applyMatrix4(live.matrixWorld));
   assert.ok(a.y<0&&a.y>-.18&&Math.hypot(a.x,a.z)<.87,'uncovered rim');
  }
  piece.traverse(o=>{if(o instanceof T.Mesh){
   o.geometry.dispose();
   for(const material of Array.isArray(o.material)?o.material:[o.material])material.dispose();
  }});
 }
 const previous=root.getObjectByName('lining-armR') as T.SkinnedMesh;
 let releases=0;
 previous.geometry.addEventListener('dispose',()=>releases++);
 anatomy.setLost(0);
 assert.equal(releases,1);
 for(const part of parts)assert.equal(root.getObjectByName('lining-'+part),undefined);
});

test('a live release keeps the first pose, relaxes the grip and settles both ends of all four limbs',t=>{
 const {root,anatomy}=fixture(t);
 for(const part of ['armR','armL','legR','legL'] as const){
  const piece=anatomy.detach(part)!,center=piece.position.clone(),holder=new T.Group();
  const y=part.startsWith('arm')?1.28:.65;
  const item:BodyPartItem={...identity,id:'loose-'+part,corpseId:null,part,x:0,y,z:0,pitch:.1,yaw:.33,roll:.13,
   vx:.5,vy:1,vz:.5,spinX:3,spinY:2,spinZ:4,state:'flying',carrierId:null,throwerId:null,spawnedAt:1000};
  orientLimb(piece,item);holder.add(piece);
  const patches:number[][]=[];
  const motion=createLimbMotion(holder,piece,item,center,undefined,(...v)=>patches.push(v));
  const socket=piece.getObjectByName('wound-'+part)!;
  const shell=piece.children.find(o=>o instanceof T.Mesh) as T.Mesh;
  const pos=shell.geometry.getAttribute('position') as T.BufferAttribute;
  const captured=pos.array.slice(),a=new T.Vector3(),b=new T.Vector3();
  motion.update(item,1000,0,0);
  assert.deepEqual(pos.array,captured);
  assert.ok(socket.getWorldPosition(a).distanceTo(root.getObjectByName('wound-'+part)!.getWorldPosition(b))<1e-5);
  const nearest=(key:string)=>{
   let best=Infinity,index=0;root.getObjectByName(key)!.getWorldPosition(a);
   for(let i=0;i<pos.count;i++){
    const d=b.fromBufferAttribute(pos,i).distanceToSquared(a);
    if(d<best){best=d;index=i;}
   }
   return index;
  };
  const wrist=nearest('wrist.R'),digit=nearest('finger4-3.R');
  const landmarks=part.startsWith('arm')?['wrist','finger2-1','finger3-1','finger5-1','finger2-3']
   .map(name=>nearest(name+'.'+part.at(-1))):[];
  function fingerDepth(){
   const [base,index,middle,little,tip]=landmarks.map(id=>new T.Vector3().fromBufferAttribute(pos,id));
   const palm=middle.sub(base).cross(little.sub(index)).normalize().multiplyScalar(part==='armR'?1:-1);
   return tip.sub(index).dot(palm);
  }
  const heldDepth=landmarks.length?fingerDepth():0;
  const span=()=>a.fromBufferAttribute(pos,wrist).distanceTo(b.fromBufferAttribute(pos,digit));
  const grip=span();
  motion.update(item,1310,0,0);
  if(part==='armR')assert.ok(span()>grip+.012,'the ring finger stayed curled around the missing stock');
  if(landmarks.length){
   const depth=fingerDepth();
   assert.ok(depth>.021&&depth<.058,'index finger should curl towards the palm');
   if(part==='armR')assert.ok(depth>heldDepth+.017,'the trigger finger remained extended');
  }
  assert.notDeepEqual(pos.array,captured);
  const version=pos.version;
  motion.update(item,1310,0,0);assert.equal(pos.version,version);
  assert.equal(patches.length,0);
  Object.assign(item,{state:'ground',x:3,y:.1,z:1,pitch:Math.PI/2,roll:0});
  motion.update(item,1660,0,0);patches.length=0;motion.update(item,2100,0,0);
  const contacts=patches.splice(0);
  assert.ok(contacts.length>=2&&contacts.length<=5);
  assert.ok(contacts.every(([x,h,z,yaw,w,d,fade])=>Math.hypot(x-3,z-1)<.75&&h===0&&
   Number.isFinite(yaw)&&w>.3&&d>.45&&fade>0&&fade<1));
  assert.ok(contacts.some(v=>v[6]>.62));
  assert.ok(Math.abs(floorProjection(holder)-.004)<1e-5);
  assert.deepEqual(holder.position.toArray(),[3,.1,1]);
  const origin=socket.getWorldPosition(a),edge=part.startsWith('arm')?.357:.507;
  let near=Infinity,far=Infinity;
  piece.traverse(m=>{
   if(!(m instanceof T.Mesh))return;
   const points=m.geometry.attributes.position;
   for(let i=0;i<points.count;i++){
    b.fromBufferAttribute(points,i).applyMatrix4(m.matrixWorld);
    if(b.distanceTo(origin)<edge)near=Math.min(near,b.y);else far=Math.min(far,b.y);
   }
  });
  assert.ok(near<.011&&far<.011,JSON.stringify({part,near,far}));
  const atRest=pos.version;
  motion.update(item,2410,0,0);assert.equal(pos.version,atRest);
  assert.deepEqual(patches,contacts);patches.length=0;
  motion.held();const held=pos.version,relaxed=pos.array.slice();
  motion.held();assert.equal(pos.version,held);
  Object.assign(item,{state:'flying',spawnedAt:3000,y:1.4});
  motion.update(item,3000,0,0);assert.deepEqual(pos.array,relaxed);
  motion.update(item,3310,0,0);
  assert.equal(patches.length,0);
  assert.notDeepEqual(pos.array,relaxed);
  if(part==='armR')assert.ok(span()>grip+.012);
  piece.traverse(o=>{if(o instanceof T.Mesh){
   o.geometry.dispose();
   for(const material of Array.isArray(o.material)?o.material:[o.material])material.dispose();
  }});
 }
});

test('a fresh limb sheds blood from its moving socket and emits one landing splash',t=>{
 const {root,anatomy}=fixture(t);
 const piece=anatomy.detach('armR')!,center=piece.position.clone(),holder=new T.Group();
 t.after(()=>piece.traverse(o=>{if(o instanceof T.Mesh){
  o.geometry.dispose();
  for(const material of Array.isArray(o.material)?o.material:[o.material])material.dispose();
 }}));
 const item:BodyPartItem={...identity,id:'stream',corpseId:null,part:'armR',x:0,y:1.28,z:0,pitch:.1,yaw:.33,roll:.13,
  vx:.5,vy:1,vz:.5,spinX:3,spinY:2,spinZ:4,state:'flying',carrierId:null,throwerId:null,spawnedAt:1000};
 orientLimb(piece,item);holder.add(piece);
 const socket=piece.getObjectByName('wound-armR')!;
 const samples:{p:T.Vector3;v:T.Vector3;impact:boolean}[]=[];
 const motion=createLimbMotion(holder,piece,item,center,(p,v,axis,ground,impact)=>{
  assert.ok(Math.abs(axis.length()-1)<1e-6);
  assert.ok(impact?Math.abs(p.y-ground-.009)<1e-5:p.distanceTo(socket.getWorldPosition(new T.Vector3()))<1e-5);
  samples.push({p:p.clone(),v:v.clone(),impact});
 });
 for(const ms of [0,20,50,50,67,101,151])motion.update(item,1000+ms,ms*.001,0);
 assert.equal(samples.length,3);
 assert.ok(samples[0].p.distanceTo(samples[2].p)>.025);
 assert.ok(samples[0].v.distanceTo(samples[2].v)>.01);
 motion.update(item,1210,.15,0,false);assert.equal(samples.length,3);
 Object.assign(item,{state:'ground',x:1,y:.1,z:0});
 for(const ms of [1230,1300,1500,2700])motion.update(item,ms,0,0);
 assert.deepEqual(samples.map(s=>s.impact),[false,false,false,true]);
 motion.held();item.state='flying';item.spawnedAt=3000;
 for(const ms of [3000,3060,3120])motion.update(item,ms,0,0);
 assert.equal(samples.length,4);
 assert.ok(root.getObjectByName('wound-armR'));
});

test('fresh head detaches in the current pose, rolls to rest and preserves the network origin',t=>{
 const {root,anatomy}=fixture(t);
 const scene=new T.Scene(),props=createRemainsScene(scene,new T.PerspectiveCamera(),new T.Group(),'foundry',()=>root);
 t.after(()=>props.dispose());
 const item:BodyPartItem={...identity,id:'head-a',corpseId:null,part:'head',x:0,y:1.55,z:0,pitch:.1,yaw:.33,roll:.13,
  vx:.5,vy:1,vz:.5,spinX:3,spinY:2,spinZ:4,state:'flying',carrierId:null,throwerId:null,spawnedAt:1000};
 const snapshot={now:1000,matchId:'sample',bodyParts:[item],corpses:[],aidTents:[],players:[],events:[]} as unknown as Snapshot;
 anatomy.setLost(limbBits.head);props.sync(snapshot);
 assert.ok(props.isPartReady(item.id),'did not capture the original pose synchronously');
 props.update(0,null,1/60);
 const part=scene.getObjectByName(item.id)!;
 const hair=part.getObjectByName('foundry-hair') as T.Mesh,original=root.getObjectByName('foundry-hair') as T.Mesh;
 assert.ok(hair.geometry.drawRange.count>0);
 assert.equal(hair.geometry.getAttribute('groom').count,original.geometry.getAttribute('groom').count);
 const eyes=part.getObjectByName('foundry-eyes') as T.Mesh<T.BufferGeometry,T.Material>;
 const sourceEyes=root.getObjectByName('foundry-eyes') as T.Mesh<T.BufferGeometry,T.Material>;
 assert.equal(eyes.material.customProgramCacheKey(),sourceEyes.material.customProgramCacheKey());
 const cap=part.getObjectByName('wound-head')!,source=root.getObjectByName('wound-head')!;
 assert.ok(cap.getWorldPosition(new T.Vector3()).distanceTo(source.getWorldPosition(new T.Vector3()))<1e-5);
 const before=part.quaternion.clone();
 Object.assign(item,{state:'ground',x:1,y:.1,z:2,pitch:Math.PI/2,roll:0});
 snapshot.now=1600;props.sync(snapshot);props.update(0,null,1/60);
 assert.ok(before.angleTo(part.quaternion)<1e-6);
 snapshot.now=2000;props.sync(snapshot);props.update(0,null,1/60);
 assert.deepEqual(part.position.toArray(),[1,.1,2]);
 assert.ok(Math.abs(floorProjection(part)-.004)<1e-5);
 const tissue=part.getObjectByName('tissue-head') as T.Mesh;
 props.setReducedGore(true);props.update(0,null,1/60);
 assert.ok(tissue.geometry.drawRange.start>0);
 props.setReducedGore(false);
 assert.equal(tissue.geometry.drawRange.start,0);
});

test('the frozen corpse exposes its actual oriented root and keeps both closure states',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 t.mock.method(T.ImageLoader.prototype,'loadAsync',async()=>({width:8,height:8}));
 t.mock.method(globalThis,'fetch',async(url:string)=>{
  if(!['/shooter/characters/humanoid.json','/shooter/animations/locomotion.json','/shooter/characters/greatcoat/foundry.json'].includes(url))return new Response(null,{status:404});
  return new Response(Uint8Array.from(readFileSync('public'+url)));
 });
 const corpse:Corpse={...identity,id:'corpse-a',x:2,y:0,z:1,yaw:.5,pitch:0,crouching:false,createdAt:0,
  lost:limbBits.armR,carrierId:null,shield:0,harvesterId:null,harvestUntil:0,medicalUntil:0,tentId:null};
 const snapshot={now:2000,matchId:'sample',bodyParts:[],corpses:[corpse],aidTents:[],players:[],events:[]} as unknown as Snapshot;
 const props=createRemainsScene(new T.Scene(),new T.PerspectiveCamera(),new T.Group(),'foundry',()=>undefined);
 t.after(()=>props.dispose());
 props.setReducedGore(true);props.sync(snapshot);
 assert.equal(props.corpseRoot(corpse.id),undefined);
 for(let i=0;i<250&&!props.isReady(corpse.id);i++)await new Promise(r=>setTimeout(r,10));
 props.update(0,null,1/60);
 const body=props.corpseRoot(corpse.id);assert.ok(body);
 assert.ok(new T.Vector3(0,0,-1).applyQuaternion(body.quaternion).y>.99);
 const arm=body.getObjectByName('tissue-armR') as T.Mesh;
 assert.ok(arm.visible&&arm.geometry.drawRange.start>0);
 props.setReducedGore(false);
 assert.equal(arm.geometry.drawRange.start,0);
 const neck=body.getObjectByName('tissue-head')!;
 assert.equal(neck.visible,false);
 corpse.lost|=limbBits.head;props.sync(snapshot);props.update(0,null,1/60);
 assert.ok(neck.visible&&props.corpseRoot(corpse.id)===body);
});
