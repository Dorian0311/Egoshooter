import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {fieldMotion,type FieldData} from '../client/fieldActors';
import {Game,makePlayer} from '../shared/game';
import {SHOTGUN_ID} from '../shared/weapons';
import {TAKEDOWN_CUT,TAKEDOWN_END,sampleTakedown,type Takedown} from '../shared/takedown';
import {createActorReaction} from '../client/actorReaction';
import {proneHeight} from '../client/crawlRest';
import {proneOffset} from '../shared/remains';
import {createAnatomy} from '../client/anatomy';
import {passiveLimb} from '../client/passiveLimb';
import {createTakedownCamera,takedownHint} from '../client/takedownView';
import {createCombatMarks} from '../client/combatMarks';
import {attachClothMark} from '../client/clothMark';
import {prepareMillFabric,createFabricBleed} from '../client/millStains';
import {createHuman} from '../client/humanoid';
import {getWorld} from '../shared/world';

const data={
 ...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
 motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8')),
 coat:JSON.parse(readFileSync('public/shooter/characters/greatcoat/foundry.json','utf8')),
};
async function infantry(side:'de'|'us'):Promise<FieldData>{
 // Keep the original bind pose, skins and clips. Image decoding needs a browser.
 const bytes=readFileSync('public/shooter/models/field-1944/'+side+'-infantry.glb');
 const end=20+bytes.readUInt32LE(12);
 const header=JSON.parse(bytes.toString('utf8',20,end));
 header.materials=header.materials.map(({name}:{name:string})=>({name}));
 delete header.images;delete header.textures;
 const json=JSON.stringify(header);
 assert.ok(Buffer.byteLength(json)<=end-20);
 bytes.fill(32,20,end);bytes.write(json,20);
 const model=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'');
 return {field:model.scene,motion:fieldMotion(data.motion,model.animations)};
}
function rig(t:TestContext,id:string,field?:FieldData,map:'foundry'|'cologne'|'alpine'=field?'cologne':'foundry'){
 const p=makePlayer(id,id,id==='a'?'de':'fr');
 Object.assign(p,{x:0,z:0,y:0,yaw:0,grounded:true,uniform:'foundry-rust'});
 const m=new T.MeshStandardMaterial(),g=new T.Group();
 if(field)p.uniform=p.team==='de'?'de-field':'us-field';
 else if(map==='alpine')p.uniform=p.team==='de'?'de-panzer':'fr-alpine';
 const h=createHuman(field??(map==='alpine'?{...data,coat:undefined}:data),p.team,map,m,p.uniform,false,id);
 const reaction=createActorReaction(h.group,p.uniform);g.add(h.group);
 const bone=(s:string)=>h.group.getObjectByName(s)!;
 function step(ms:number,dt:number,partner?:ReturnType<typeof createActorReaction>){
  g.position.set(p.x,p.y,p.z);g.rotation.set(0,p.yaw,0);
  reaction.restore();h.update(p,ms,dt,ms);reaction.update(p,ms,false,partner);g.updateMatrixWorld(true);
 }
 t.after(()=>{reaction.dispose();h.dispose();m.dispose();});
 return {p,g,h,bone,reaction,step};
}
function action(yaw:number):Takedown{
 return {source:'a',sourceLife:1,target:'b',targetLife:1,started:0,
  x:3,y:0,z:5,yaw,fromX:3+1.18*Math.sin(yaw),fromZ:5+1.18*Math.cos(yaw),fromYaw:yaw,fromPitch:0,aside:.68};
}

test('a grounded death keeps the last pose, lands face down and matches the frozen rig',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const [id,field] of [['a',await infantry('de')],['b',await infantry('us')],['a',undefined],['b',undefined]] as const){
  const {p,h,g,bone,step,reaction}=rig(t,id,field);
  Object.assign(p,{prone:true,x:18,y:1.75,z:9,yaw:id==='a'?2.17:-.95});
  for(let i=0;i<60;i++)step(i*1000/60,1/60);
  const names=['root','lowerleg01.R','foot.L','head','wrist.L','wrist.R'];
  const joints=names.map(bone),v=new T.Vector3();
  const last=joints.map(obj=>obj.getWorldPosition(new T.Vector3()));
  const meshes:{mesh:T.SkinnedMesh;ids:number[]}[]=[];
  h.group.traverse(o=>{
   if(o instanceof T.SkinnedMesh&&!o.userData.nonAnatomic&&o.geometry.index)
    meshes.push({mesh:o,ids:Array.from(new Set(o.geometry.index.array))});
  });
  p.hp=0;g.translateZ(proneOffset);g.rotateX(-Math.PI/2);g.position.y+=proneHeight;
  for(let i=0;i<=24;i++){
   h.group.userData.fallProgress=i/24;
   reaction.restore();h.update(p,1000+i*30,.03);g.updateMatrixWorld(true);
   for(const [j,obj] of joints.entries()){
    obj.getWorldPosition(v);
    assert.ok(last[j].distanceTo(v)<(i?.126:.0001),obj.name+' jumped at '+i);
    last[j].copy(v);
   }
   if(i%3===0){
    let low=Infinity;
    for(const {mesh,ids} of meshes)for(const ix of ids){
     mesh.getVertexPosition(ix,v).applyMatrix4(mesh.matrixWorld);
     low=Math.min(low,v.y-p.y);
    }
    assert.ok(low>-.006&&low<.027,'forward fall at '+i+' low point '+low);
   }
  }
  const material=new T.MeshStandardMaterial();
  const template=createHuman(field??data,p.team,field?'cologne':'foundry',material,p.uniform,false,p.id,'remains');
  t.after(()=>{template.dispose();material.dispose();});
  template.update(p,0,1/60,0);
  for(const name of names){
   const baked=template.group.getObjectByName(name)!.getWorldPosition(new T.Vector3());
   assert.ok(g.worldToLocal(bone(name).getWorldPosition(v)).distanceTo(baked)<.001,name+' changed at handover');
  }
 }
});

test('a leg injury folds the actual stride into the crawl hit volumes with a supported garment and hands',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const de=await infantry('de'),us=await infantry('us');
 for(const [field,side,speed,hz,unarmed] of [
  [undefined,'b',0,60,false],[undefined,'a',1.8,60,true],
  [de,'a',1.8,30,false],[de,'a',0,60,true],[us,'b',6.2,120,false],[us,'b',0,60,true],
 ] as const){
  const {p,h,g,bone,step}=rig(t,side,field);
  const a=createAnatomy(h.group);t.after(()=>a.dispose());
  const dt=1/hz,v=new T.Vector3(),head=bone('head'),foot=bone('foot.R'),knee=bone('lowerleg01.R');
  p.yaw=side==='a'?-.63:1.75;p.x=4;p.z=-11;p.y=1.3;
  p.crouching=speed===1.8;p.sprinting=speed>5;
  const move=(d:number)=>{p.x-=Math.sin(p.yaw)*d;p.z-=Math.cos(p.yaw)*d;};
  for(let i=0;i<hz;i++){move(dt*speed);step(i*1000*dt,dt);}
  const track=[knee,foot,head,bone('wrist.L'),bone('wrist.R')];
  const last=track.map(b=>b.getWorldPosition(new T.Vector3()));
  p.injuries.lost=8;p.injuries.lastDamageAt=1000;a.setLost(8);
  p.crouching=p.sprinting=false;
  if(unarmed){p.hp=0;p.downedUntil=31000;}
  const meshes:{mesh:T.SkinnedMesh;ids:number[]}[]=[];
  h.group.traverse(o=>{
   if(!(o instanceof T.SkinnedMesh)||o.userData.nonAnatomic||!o.geometry.index)return;
   const {index,drawRange}=o.geometry;
   const ids=index!.array.subarray(drawRange.start,drawRange.start+drawRange.count);
   meshes.push({mesh:o,ids:Array.from(new Set(ids))});
  });
  for(let i=0;i<=hz*1.6;i++){
   const seconds=i*dt;if(seconds>1&&!unarmed)move(dt*1.05);
   step(1000+seconds*1000,dt);
   for(const [j,b] of track.entries()){
    b.getWorldPosition(v);
    assert.ok(last[j].distanceTo(v)<(i?dt*8.6:.012),b.name+' shifted at '+seconds+'s');
    last[j].copy(v);
   }
   if(i===Math.round(.8*hz)||i===Math.round(.55*hz)||i===Math.round(1.38*hz)){
    let low=Infinity,hands=Infinity;
    for(const {mesh,ids} of meshes){
     const pos=mesh.geometry.getAttribute('position');
     for(const j of ids){
      mesh.getVertexPosition(j,v).applyMatrix4(mesh.matrixWorld);
      const y=v.y-p.y;
      low=Math.min(y,low);
      if(Math.abs(pos.getX(j))>.45&&pos.getY(j)<1.07)hands=Math.min(hands,y);
     }
    }
    assert.ok(low>-.006&&low<.021,'lowest surface '+low+' at '+seconds+'s');
    if(unarmed&&seconds>.7)assert.ok(hands<.012,'palm height '+hands);
   }
   if(seconds>.78){
    g.worldToLocal(head.getWorldPosition(v));
    assert.ok(v.y>.31&&v.y<.55&&Math.abs(v.x)<.14&&v.z<-.42&&v.z>-.7,'head position '+v.toArray());
   }
  }
 }
});

test('the open mouth has a recessed interior, fixed upper arch and moving lower teeth on each uniform',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const [id,field] of [['a',await infantry('de')],['b',await infantry('us')],['a',undefined]] as const){
  const {p,h,bone,step}=rig(t,id,field);
  const mesh=h.group.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh&&
   (Array.isArray(o.material)?!!o.geometry.attributes.portrait:o.material.name==='Skin'))!;
  const {position,uv,color,portrait,skinWeight,skinIndex}=mesh.geometry.attributes;
  const head=bone('head') as T.Bone,jaw=bone('jaw') as T.Bone,skel=mesh.skeleton;
  const bind=skel.boneInverses[skel.bones.indexOf(head)].clone().invert();
  const lower=skel.bones.indexOf(jaw),teeth:number[][]=[[],[]],inside=new Set<number>();
  for(let i=0;i<position.count;i++){
   if(field?uv.getX(i)>=0:portrait.getX(i)<1.5)continue;
   inside.add(i);
   if(color.getY(i)>.036)teeth[Number(skinIndex.getY(i)===lower&&skinWeight.getY(i)===1)].push(i);
  }
  assert.ok(teeth.every(row=>row.length>100));
  if(field)assert.equal(mesh.geometry.morphAttributes.position![0].count,position.count);
  const index=mesh.geometry.index!.array;
  function pose(){
   const inv=bind.clone().multiply(head.matrixWorld.clone().invert()).multiply(mesh.matrixWorld);
   return Array.from({length:position.count},(_,i)=>position.getY(i)>1.52&&position.getY(i)<1.635&&position.getZ(i)<-.07?
    mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(inv):undefined);
  }
  step(7000,.016);const closed=pose();
  p.injuries.lost=4;p.injuries.lastDamageAt=7000;
  step(7210,.016);const open=pose();
  const shift=teeth.map(row=>row.reduce((sum,i)=>sum+closed[i]!.y-open[i]!.y,0)/row.length);
  assert.ok(Math.abs(shift[0])<.00001&&shift[1]>.005);
  for(const x of [-.018,-.003,.009,.017]){
   const ray=new T.Ray(new T.Vector3(x,1.591,-.21),new T.Vector3(0,0,1)),hit=new T.Vector3();
   let contact=-1,z=0;
   for(let j=0;j<index.length;j+=3){
    const a=open[index[j]],b=open[index[j+1]],c=open[index[j+2]];
    if(a&&b&&c&&ray.intersectTriangle(a,b,c,true,hit)&&hit.z<z){contact=index[j];z=hit.z;}
   }
   assert.ok(inside.has(contact)&&z<-.1&&z>-.159,'the lip opening must terminate within the mouth');
  }
 }
});

test('the stitched trouser rim follows only the injured thigh all the way to the ground',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const [id,field] of [['a',await infantry('de')],['b',await infantry('us')],['a',undefined]] as const){
  for(const [part,bit] of [['legL',8],['legR',16]] as const){
   const {p,h,bone,step}=rig(t,id,field);
   const injury=createAnatomy(h.group);t.after(()=>injury.dispose());
   for(let i=0;i<30;i++)step(1000*i/60,1/60);
   p.injuries.lost=bit;p.injuries.lastDamageAt=500;injury.setLost(bit);
   const rim=bone('lining-'+part) as T.SkinnedMesh,cap=bone('wound-'+part);
   const center=new T.Vector3(),v=new T.Vector3(),prior=new T.Vector3();
   const count=rim.geometry.attributes.position.count;
   assert.ok(count>=21*6);
   for(let i=0;i<80;i++){
    step(500+1000*i/60,1/60);
    if(i%3)continue;
    cap.getWorldPosition(center);
    for(let j=0;j<count;j++){
     rim.getVertexPosition(j,v).applyMatrix4(rim.matrixWorld);
     if(j%6===0)assert.ok(v.distanceTo(center)<.135,'the other leg pulled the trouser rim');
     else assert.ok(v.distanceTo(prior)<.026,'overstretched lining');
     assert.ok(v.y>=0,'the lining went through the floor');
     prior.copy(v);
    }
   }
  }
 }
});

test('late model loading keeps local cut surfaces independent of map position and facing',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const field of [undefined,await infantry('de'),await infantry('us')]){
  const id=field===undefined?'b':'a';
  const fit=(x:number,yaw:number)=>{
   const {g,h,bone}=rig(t,id,field);
   g.position.set(x,x*.03,-x*.45);g.rotation.y=yaw;
   // The scene can place this group before its first draw.
   const anatomy=createAnatomy(h.group);anatomy.setLost(31);
   t.after(()=>anatomy.dispose());
   g.updateMatrixWorld(true);
   const inverse=h.group.matrixWorld.clone().invert();
   return ['head','armR','legL','armL','legR'].map(part=>{
    const cap=bone('tissue-'+part);
    assert.ok(bone('lining-'+part));
    return new T.Matrix4().multiplyMatrices(inverse,cap.matrixWorld).elements;
   });
  };
  const expected=fit(0,0);
  for(const actual of [fit(0,Math.PI),fit(17,.62)]){
   for(const [i,row] of actual.entries())for(let j=0;j<16;j++)
    assert.ok(Math.abs(row[j]-expected[i][j])<1e-5,'the world transform changed the fitted socket');
  }
 }
});

test('an arm impact draws the shoulders in before the gaze settles, keeping the surviving wrist on the pistol',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const field of [undefined,await infantry('us')])for(const side of [-1,1]){
  const {h,g,p,bone,reaction,step}=rig(t,'b',field);
  const wrist=bone(side>0?'wrist.L':'wrist.R'),head=bone('head'),gun=h.group.userData.fieldWeaponMount as T.Object3D;
  p.injuries.lost=side>0?4:2;p.weapon=1;
  const localWrist=()=>gun.worldToLocal(wrist.getWorldPosition(new T.Vector3()));
  const hit={id:'a',target:p.id,weapon:SHOTGUN_ID,life:p.life,bodyPart:side>0?'armR' as const:'armL' as const};
  const source=new T.Vector3(0,0,1);
  step(1200,.016);step(2000,.016);
  reaction.hit({...hit,type:'hit',healthLoss:68},p,2000,source);
  reaction.hit({...hit,type:'sever'},p,2000,source);
  for(const ms of [2075,2430,2490,2600,3300]){
   reaction.restore();h.update(p,ms,.016,ms);g.updateMatrixWorld(true);
   const v=localWrist(),neutral=head.getWorldPosition(new T.Vector3());
   reaction.update(p,ms,false);g.updateMatrixWorld(true);
   const delta=head.getWorldPosition(new T.Vector3()).sub(neutral);
   assert.ok(localWrist().distanceTo(v)<.00001);
   if(ms===2075)assert.ok(delta.z>.009);
   else if(ms===3300)assert.ok(delta.length()<.0001);
   else{
    const gaze=new T.Vector3(0,0,-1).applyQuaternion(head.getWorldQuaternion(new T.Quaternion()));
    assert.ok(gaze.y<-.42&&gaze.x*side>.11);
    assert.ok(delta.y<-.038&&delta.x*side>.035);
   }
  }
 }
});

test('field cuffs in the foundry tuck the old lining while keeping the original palm intact',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 // The two imported gloves share bind points with the body atlas. Its
 // categories distinguish leather from lining independently of bone weights.
 const point=new T.Vector3(),v=new T.Vector3(),category=new Map<string,number>();
 const key=(p:T.Vector3)=>p.toArray().map(n=>Math.round(n*1e3)).join('/');
 for(let i=0;i<data.positions.length;i+=3){
  point.fromArray(data.positions,i);if(Math.abs(point.x)>.42)category.set(key(point),data.categories[i/3]);
 }
 for(const side of ['us','de'] as const){
  const field=await infantry(side);
  const {h}=rig(t,side==='us'?'b':'a',field,'foundry');
  const label=side+'-infantry_1';
  const base=(field.field.getObjectByName(label) as T.SkinnedMesh).geometry.attributes.position;
  const mesh=h.group.getObjectByName(label) as T.SkinnedMesh;
  const fitted=mesh.geometry.attributes.position;
  assert.notEqual(base.array,fitted.array);
  let tucked=0,preserved=0;
  for(const i of new Set(mesh.geometry.index!.array)){
   point.fromBufferAttribute(base,i);
   if(Math.abs(point.x)<.424||point.y<.91||point.y>1.18)continue;
   const code=category.get(key(point));
   if(code===undefined)continue;
   const delta=v.fromBufferAttribute(fitted,i).distanceTo(point);
   if(code===1){assert.ok(delta<1e-6,'glove pinched at '+i);preserved++;}
   if(code===0){assert.ok(delta>.01,'lining exposed at '+i);tucked++;}
  }
  assert.ok(tucked>=240&&preserved>3500);
 }
});

test('paired footwork supports the advance and each available exit on the real boot soles',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const de=await infantry('de'),us=await infantry('us');
 for(const [kit,hz,x,z,side,turn] of [
  [undefined,30,-.65,1.30,-.68,-.46],[undefined,60,.54,1.4,0,.4],[undefined,120,0,1.2,.68,0],
  [de,60,0,1.2,-.68,0],[us,60,-.65,1.3,.68,-.46],
  [undefined,60,1.18,.99,-.68,1.14],[us,60,-1.18,.99,.68,-1.34],[de,60,.16,.17,.68,1.36]
 ] as const){
  const a=rig(t,kit===us?'b':'a',kit),yaw=1.21,s=Math.sin(yaw),c=Math.cos(yaw);
  const event=action(yaw);
  event.source=a.p.id;event.target='partner';event.aside=side;
  event.fromX=event.x+x*c+z*s;event.fromZ=event.z+z*c-x*s;event.fromYaw+=turn;
  const soles:{mesh:T.SkinnedMesh;i:number;last:T.Vector3}[][]=[[],[]];
  a.h.group.traverse(o=>{
   if(!(o instanceof T.SkinnedMesh)||o.userData.nonAnatomic)return;
   const p=o.geometry.getAttribute('position');
   for(const i of new Set<number>(o.geometry.index?.array??[])){
    if(p.getY(i)<.032)soles[+(p.getX(i)>0)].push({mesh:o,i,last:new T.Vector3(0,3,0)});
   }
  });
  assert.ok(soles.every(s=>s.length>4));
  const point=new T.Vector3();
  const prev=new T.Vector3(),now=new T.Vector3(),peak=[0,0],exit=[0,0];
  const l=a.bone('foot.L'),r=a.bone('foot.R'),base=new T.Vector3(),span=new T.Vector3();
  let lifted=0,slide=0,fall=0,spacing=Infinity;
  a.p.takedown=event;
  for(let i=0;i<2.66*hz;i++){
   const time=1000*i/hz;
   event.cut=time>=TAKEDOWN_CUT;a.p.crouching=time<=145;
   sampleTakedown(event,time,a.p);a.step(time,1/hz);
   let support=Infinity;
   for(const [foot,vertices] of soles.entries()){
    let low=Infinity,slip=0,count=0;
    for(const v of vertices){
     v.mesh.getVertexPosition(v.i,point).applyMatrix4(v.mesh.matrixWorld);
     if(point.y<.006&&v.last.y<.006){
      slip+=Math.hypot(point.x-v.last.x,point.z-v.last.z);count++;
     }
     v.last.copy(point);low=Math.min(low,point.y);
    }
    support=Math.min(support,low);
    const heights=time<TAKEDOWN_CUT?peak:exit;
    heights[foot]=Math.max(heights[foot],low);
    if(count)slide=Math.max(slide,slip/count);
   }
   lifted=Math.max(lifted,support);
   assert.ok(support>-.006);
   r.getWorldPosition(span).sub(l.getWorldPosition(base));
   spacing=Math.min(spacing,span.x*Math.cos(a.p.yaw)-span.z*Math.sin(a.p.yaw));
   a.bone('root').getWorldPosition(now);
   if(i)fall=Math.max(fall,hz*Math.abs(now.y-prev.y));
   prev.copy(now);
  }
  assert.ok(lifted<.009,'both soles airborne '+lifted);
  assert.ok(slide<.009,'planted sole displacement '+slide);
  assert.ok(peak.every(x=>x>.04));
  assert.ok(exit.every(x=>side?x>.043:x<.009));
  assert.ok(fall<2.7,'pelvis speed '+fall);
  assert.ok(spacing>.14,'crossed boots '+spacing);
 }
});

test('interrupting the approach or grip plants each boot and releases both actors without a pose jump',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const de=await infantry('de'),us=await infantry('us');
 for(const [kit,enemy,stop,hz] of [
  [undefined,undefined,268,60],[de,us,195,60],[undefined,undefined,485,120],[us,de,936,30]
 ] as const){
  const a=rig(t,kit===us?'b':'a',kit),b=rig(t,kit===us?'a':'b',enemy);
  const event=action(0);
  event.source=a.p.id;event.target=b.p.id;
  Object.assign(b.p,{x:event.x,z:event.z});
  a.p.takedown=b.p.takedown=event;
  const tracked=[a,b].flatMap(rig=>['root','head','wrist.L','wrist.R','foot.L','foot.R','lowerleg01.L','lowerleg01.R'].map(rig.bone));
  const history=tracked.map(()=>({p:new T.Vector3(),q:new T.Quaternion()}));
  const pos=new T.Vector3(),rot=new T.Quaternion();
  let speed=0,spin=0;
  for(let i=0;i<Math.ceil((stop+675)*hz/1e3);i++){
   const now=i*1000/hz;
   if(now<stop){
    sampleTakedown(event,now,a.p);a.p.crouching=now<=145;
   }else a.p.takedown=b.p.takedown=undefined;
   b.step(now,1/hz);a.step(now,1/hz,b.reaction);
   for(const [n,bone] of tracked.entries()){
    bone.getWorldPosition(pos);bone.getWorldQuaternion(rot).normalize();
    if(now>=stop){
     speed=Math.max(speed,pos.distanceTo(history[n].p)*hz);
     spin=Math.max(spin,rot.angleTo(history[n].q)*hz);
    }
    history[n].p.copy(pos);history[n].q.copy(rot);
   }
  }
  assert.ok(speed<5.4,'interrupted joint speed '+speed);
  assert.ok(spin<19,'interrupted joint rotation '+spin);
  assert.equal(a.bone('mill-knife').visible,false);
  for(const leg of ['L','R'])assert.ok(a.bone('foot.'+leg).getWorldPosition(pos).y<.12);
 }
});

test('the supporting hand wraps the dressed shoulder while the other hand reaches and withdraws',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const de=await infantry('de'),us=await infantry('us');
 for(const [giver,receiver,dy] of [[undefined,undefined,0],[de,us,.18],[us,de,-.18],[de,undefined,.18],[de,undefined,-.18]] as const){
  const map=giver&&!receiver?'alpine':receiver===us?'foundry':receiver?'cologne':'foundry';
  const a=rig(t,giver===us?'b':'a',giver,map),b=rig(t,receiver===de?'a':'b',receiver,map);
  const take=action(giver===us?-.73:.46);
  take.source=a.p.id;take.target=b.p.id;take.y=dy;
  Object.assign(a.p,{takedown:take,crouching:true,weapon:17});
  Object.assign(b.p,{takedown:take,x:take.x,y:dy,z:take.z,yaw:take.yaw});
  const skin=(r:ReturnType<typeof rig>,kit?:FieldData)=>(kit?r.g.getObjectByName(kit===de?'de-infantry_1':'us-infantry_1'):
   r.h.group.children.find(o=>o instanceof T.SkinnedMesh)) as T.SkinnedMesh;
  const glove=skin(a,giver),blocking=skin(b,receiver);
  const samples=(mesh:T.SkinnedMesh,match:RegExp)=>[...new Set(mesh.geometry.index!.array)].filter(i=>
   match.test(mesh.skeleton.bones[mesh.geometry.attributes.skinIndex.getX(i)].name));
  const pad=samples(blocking,/^finger2-3\.L$/),handle=samples(glove,/^(finger|metacarpal).*\.R$/);
  const touch=()=>{
   const p=new T.Vector3(),near=pad.map(i=>
    blocking.getVertexPosition(i,new T.Vector3()).applyMatrix4(blocking.matrixWorld));
   let min=Infinity;
   for(const i of handle){
    glove.getVertexPosition(i,p).applyMatrix4(glove.matrixWorld);
    for(const point of near)min=Math.min(min,p.distanceToSquared(point));
   }
   return Math.sqrt(min);
  };
  const coats=(receiver?[b.g.getObjectByName(receiver===de?'de-infantry_3':'us-infantry_3'),
   b.g.getObjectByName(receiver===de?'de-infantry_1':'us-infantry_1')]:
   map==='alpine'?[blocking,b.g.getObjectByName('Feldbluse')]:
   [b.h.group.children.filter(o=>o instanceof T.SkinnedMesh)[1]]) as T.SkinnedMesh[];
  const contact=()=>{
   const base=b.bone('upperarm01.L').getWorldPosition(new T.Vector3());
   const surface:{face:T.Triangle;box:T.Box3;normal:T.Vector3}[]=[];
   for(const coat of coats){
    const v:T.Vector3[]=[],index=coat.geometry.index!.array;
    const vertex=(i:number)=>v[i]??=coat.getVertexPosition(i,new T.Vector3()).applyMatrix4(coat.matrixWorld);
    for(let i=0;i<index.length;i+=3){
     const x=vertex(index[i]);if(x.distanceToSquared(base)>.29**2)continue;
     const face=new T.Triangle(x,vertex(index[i+1]),vertex(index[i+2]));
     const normal=face.getNormal(new T.Vector3());
     if(normal.y>0)surface.push({face,normal,box:new T.Box3().setFromPoints([x,face.b,face.c])});
    }
   }
   const v=new T.Vector3(),q=new T.Vector3(),gaps=Array(5).fill(Infinity);
   for(const i of new Set(glove.geometry.index!.array)){
    const name=glove.skeleton.bones[glove.geometry.attributes.skinIndex.getX(i)].name;
    if(!/^finger[1-5]-[123]\.L$/.test(name))continue;
    glove.getVertexPosition(i,v).applyMatrix4(glove.matrixWorld);
    for(const {face,normal,box} of surface){
     if(v.x<box.min.x||v.x>box.max.x||v.z<box.min.z||v.z>box.max.z||box.max.y<base.y-.11)continue;
     const signed=q.subVectors(v,face.a).dot(normal);
     if(!face.containsPoint(q.copy(v).setY(v.y-signed/normal.y)))continue;
     const digit=Number(name[6])-1;
     gaps[digit]=Math.min(gaps[digit],signed<0?signed:signed/normal.y);
    }
   }
   assert.ok(Math.min(...gaps)>-.004&&gaps.filter(d=>Math.abs(d)<.0035).length>=4,JSON.stringify({dy,gaps}));
  };
  const palm=b.bone('wrist.L');
  let closest=Infinity,final=0,travel=0;
  const arm=[a.bone('wrist.L'),a.bone('lowerarm01.L'),palm,b.bone('lowerarm01.L')];
  const last=arm.map(()=>new T.Quaternion()),q=new T.Quaternion();
  for(let i=0;i<=76;i++){
   const now=Math.min(i*1000/60,TAKEDOWN_CUT);
   a.p.crouching=now<=145;
   sampleTakedown(take,now,a.p);b.step(now,1/60);a.step(now,1/60,b.reaction);
   if(i===58||i===76){
    contact();
    if(receiver)for(const {h,bone} of [a,b]){
     const cuff=bone('lowerarm02.R').getObjectByName('Ärmelbund') as T.Mesh;
     const pos=cuff.geometry.attributes.position as T.BufferAttribute,revision=pos.version;
     h.group.userData.refitCuffs();
     assert.equal(pos.version,revision,'the cuff still followed the weapon pose');
    }
   }
   if(i>=57&&i<=65)closest=Math.min(closest,touch());
   if(i===76)final=touch();
   for(let j=0;j<arm.length;j++){
    arm[j].getWorldQuaternion(q).normalize();
    if(i>9)travel=Math.max(travel,q.angleTo(last[j])*60);
    last[j].copy(q);
   }
  }
  assert.ok(closest<.01&&final>.11&&travel<17,JSON.stringify({dy,closest,final,travel}));
 }
});

test('the blade follows the fist in actor space and reaches the animated collar on the same cut at 30, 60 and 120 Hz',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const de=await infantry('de'),us=await infantry('us');
 for(const [hz,field,dy] of [[30,false,0],[60,false,0],[120,false,0],[60,true,0],[30,true,-.18],[60,false,.18],
  [60,'uphill',.18],[60,'downhill',-.18]] as const){
  const a=field==='uphill'?rig(t,'b',undefined,'alpine'):rig(t,'a',field?de:undefined);
  const b=field==='uphill'?rig(t,'a',de,'alpine'):field==='downhill'?rig(t,'b',undefined,'alpine'):rig(t,'b',field?us:undefined);
  const take=action((hz-44)*.025);
  take.source=a.p.id;take.target=b.p.id;take.y=dy;
  a.p.takedown=b.p.takedown=take;
  Object.assign(b.p,{x:take.x,y:dy,z:take.z,yaw:take.yaw});
  const wrist=new T.Vector3(),hand=new T.Vector3(),q=new T.Quaternion(),offset=new T.Vector3();
  const joints=[a.bone('wrist.L'),a.bone('wrist.R'),b.bone('lowerarm01.R'),b.bone('wrist.R')];
  const previous=joints.map(()=>new T.Quaternion());
  for(let i=0;i<=Math.ceil(hz*TAKEDOWN_CUT/1000);i++){
   const now=Math.min(i*1000/hz,TAKEDOWN_CUT);
   sampleTakedown(take,now,a.p);b.step(now,1/hz);a.step(now,1/hz,b.reaction);
   for(let j=0;j<joints.length;j++){
    const turn=joints[j].getWorldQuaternion(q).normalize();
    if(i)assert.ok(turn.angleTo(previous[j])*hz<17,JSON.stringify({hz,field,dy,now,j}));
    previous[j].copy(turn);
   }
   if(now<400)continue;
   const knife=a.bone('mill-knife');
   assert.ok(knife.visible);
   assert.equal(b.bone('mill-knife'),undefined);
   assert.equal(a.bone('held-weapon').visible,false);
   const bone=a.bone('wrist.R');
   hand.subVectors(knife.getWorldPosition(hand),bone.getWorldPosition(wrist)).applyQuaternion(bone.getWorldQuaternion(q).invert());
   if(!offset.lengthSq())offset.copy(hand);
   assert.ok(offset.distanceTo(hand)<1e-5);
   const elbow=a.bone('lowerarm01.R').getWorldPosition(new T.Vector3());
   const forearm=wrist.clone().sub(elbow);
   const palm=a.bone('finger3-1.R').getWorldPosition(hand).sub(wrist);
   const bend=palm.angleTo(forearm);
   assert.ok(bend<(now<950?.82:dy>0?.69:.43),JSON.stringify({hz,field,dy,now,bend}));
   if(now>=960){
    const arm=new T.Line3(wrist,elbow);
    const grip=b.bone('wrist.R').getWorldPosition(hand);
    const spacing=arm.closestPointToPoint(grip,true,new T.Vector3()).distanceTo(grip);
    assert.ok(spacing>.102&&spacing<.122,JSON.stringify({hz,field,dy,now,spacing}));
   }
   if(now===TAKEDOWN_CUT){
    const target=b.bone('neck01').getWorldPosition(wrist).lerp(b.bone('head').getWorldPosition(hand),.108);
    const local=knife.worldToLocal(target);
    assert.ok(Math.abs(local.y-.234)<.001&&Math.hypot(local.x,local.z)<.001,JSON.stringify({hz,field,dy,local}));
   }
  }
  a.p.takedown=undefined;a.step(TAKEDOWN_END,1/hz);
  assert.equal(a.bone('mill-knife').visible,false);
  assert.equal(a.bone('held-weapon').visible,true);
 }
});

test('prepared glove and collar use private drawing buffers and respect changed garment indices',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const {h}=rig(t,'a'),root=h.group;
 const neck=attachClothMark(root,{part:'body',x:0,y:1.393,side:-1});
 assert.ok(neck);
 const jacket=neck.fabric,g=jacket.geometry;
 const patch=()=>{
  const stain=createFabricBleed(jacket,0,1.393,true);
  assert.ok(stain);
  const object=root.getObjectByName('soaked-fabric');
  assert.ok(object instanceof T.SkinnedMesh);
  const geometry=object.geometry;
  stain.dispose();
  return geometry;
 };
 const before=patch(),children=root.children.length;
 assert.ok(prepareMillFabric(root));
 assert.equal(root.children.length,children);
 const first=patch();
 assert.deepEqual(first.index?.array,before.index?.array);
 for(const name of Object.keys(before.attributes)){
  assert.deepEqual(first.attributes[name].array,before.attributes[name].array);
  first.attributes[name].setX(0,0);
 }
 const second=patch();
 for(const name of Object.keys(before.attributes))
  assert.deepEqual(second.attributes[name].array,before.attributes[name].array);
 const {start,count}=g.drawRange;
 g.setDrawRange(0,0);
 assert.equal(createFabricBleed(jacket,0,1.393,true),undefined);
 g.setDrawRange(start,count);
 assert.ok(g.index);
 const original=g.index.array.slice();
 g.index.array.fill(0);g.index.needsUpdate=true;
 const missing=createFabricBleed(jacket,0,1.393,true);
 if(missing){
  const reduced=root.getObjectByName('soaked-fabric');
  assert.ok(reduced instanceof T.SkinnedMesh&&reduced.geometry.attributes.position.count===1);
  missing.dispose();
 }
 g.index.array.set(original);g.index.needsUpdate=true;
 assert.deepEqual(patch().index?.array,before.index?.array);
});

test('contact transfers to the moving glove and cuff only after a confirmed cue, on both uniform rigs',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const field of [undefined,await infantry('de')]){
  const {p,h,g,step,reaction}=rig(t,'a',field),take=action(.72);
  prepareMillFabric(h.group);
  p.takedown=take;
  step(1190,.016);
  const patches:T.SkinnedMesh[]=[],sources:T.SkinnedMesh[]=[];
  h.group.traverse(o=>{
   if(o instanceof T.SkinnedMesh)(o.name==='soaked-cuff'?patches:sources).push(o);
  });
  assert.equal(patches.length,2);
  const visible=(expected:boolean)=>assert.ok(patches.every(o=>o.visible===expected));
  visible(false);
  step(1320,.016);visible(false);
  take.cut=true;
  step(1321,.016);visible(true);
  const wet=patches[0].material as T.MeshBasicMaterial;
  assert.equal(wet.map?.name,'blade-transfer');
  assert.ok(patches.every(o=>o.material===wet));
  const v=new T.Vector3(),w=new T.Vector3(),n=new T.Vector3();
  for(const patch of patches){
   const {position,normal}=patch.geometry.attributes;
   assert.ok(position.count>120&&position.count<2700);
   const i=Math.floor(position.count/2);
   v.fromBufferAttribute(position,i).addScaledVector(n.fromBufferAttribute(normal,i),-.00048);
   let closest=Infinity,other:T.SkinnedMesh|undefined,k=0;
   for(const source of sources){
    if(source.skeleton!==patch.skeleton)continue;
    const original=source.geometry.attributes.position;
    for(let j=0;j<original.count;j++){
     const d=w.fromBufferAttribute(original,j).distanceToSquared(v);
     if(d<closest){closest=d;other=source;k=j;}
    }
   }
   assert.ok(other&&closest<1e-12);
   for(const now of [1350,1490,1720,2160]){
    sampleTakedown(take,now,p);step(now,.016);g.updateMatrixWorld(true);
    patch.localToWorld(patch.getVertexPosition(i,v));
    other.localToWorld(other.getVertexPosition(k,w));
    assert.ok(v.distanceTo(w)<.00051);
   }
  }
  assert.ok((patches[0].material as T.MeshBasicMaterial).alphaTest<wet.alphaTest);
  p.takedown=undefined;step(TAKEDOWN_END,.016);visible(true);
  reaction.reset();visible(false);
  p.takedown=take;step(1450,.016);visible(true);
  reaction.restore();reaction.update(p,1450,true);visible(false);
  step(1460,.016);visible(true);
  p.takedown=undefined;p.life++;step(1510,.016);visible(false);
  reaction.dispose();assert.ok(patches.every(o=>o.parent===null));
 }
});

test('both field cuffs stay on the captured forearm and follow the wrist independently of the live actor',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const side of ['de','us'] as const){
  const {h,step}=rig(t,side==='de'?'a':'b',await infantry(side));
  const anatomy=createAnatomy(h.group);t.after(anatomy.dispose);
  for(let i=0;i<42;i++)step(1000*i/60,1/60);
  for(const part of ['armL','armR'] as const){
   const limb=anatomy.detach(part)!;
   const trim=limb.getObjectByName('Ärmelbund');
   assert.ok(trim instanceof T.Mesh);
   const p=trim.geometry.attributes.position,first=new T.Vector3(),last=new T.Vector3();
   const original=p.array.slice(),read=(i:number)=>first.fromBufferAttribute(p,i).clone();
   const width=read(0).distanceTo(read(20)),flex=passiveLimb(limb);
   assert.ok(flex);
   flex.flight(0);
   assert.deepEqual(p.array,original);
   for(const time of [.04,.15,.29,.48,.84]){
    flex.flight(time);
    assert.ok(Math.abs(read(0).distanceTo(read(20))-width)<1e-5);
    assert.ok(Number.isFinite(last.fromBufferAttribute(p,p.count-1).lengthSq()));
   }
   assert.ok(read(0).distanceTo(last.fromArray(original))>.04,'the wool cuff stayed in the launch pose');
   const resting=p.array.slice();
   step(1310,1/60);
   assert.deepEqual(p.array,resting);
   limb.traverse(o=>{if(o instanceof T.Mesh){
    o.geometry.dispose();
    for(const material of Array.isArray(o.material)?o.material:[o.material])material.dispose();
   }});
  }
 }
});

test('the first falling frame keeps both hands in place and releases them independently',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const {p,step,h,bone}=rig(t,'b'),take=action(.43);
 p.takedown=take;p.yaw=take.yaw;
 const hands=['wrist.R','wrist.L','finger2-3.L','finger2-3.R'].map(bone);
 const position=()=>hands.map(j=>j.getWorldPosition(new T.Vector3()));
 for(let ms=0;ms<TAKEDOWN_CUT;ms+=20)step(ms,.02);
 const before=position();
 take.cut=true;p.diedAt=TAKEDOWN_CUT;p.hp=0;
 h.group.userData.fallProgress=0;
 step(TAKEDOWN_CUT,.02);
 let previous=position();
 previous.forEach((v,i)=>assert.ok(v.distanceTo(before[i])<.01));
 for(let t=10;t<=450;t+=10){
  h.group.userData.fallProgress=T.MathUtils.smoothstep(t,0,720);
  step(TAKEDOWN_CUT+t,.01);
  const current=position();
  current.forEach((v,i)=>assert.ok(v.distanceTo(previous[i])<.08));
  previous=current;
 }
 assert.ok(previous[0].distanceTo(before[0])>.2);
 assert.ok(previous[1].distanceTo(before[1])>.2);
});

test('the action camera chooses the open side of cover and keeps the collar inside the frame',()=>{
 const take=action(0),camera=new T.PerspectiveCamera(72,16/9,.05,350);
 const world={...getWorld('foundry'),boxes:[{x:3.58,y:1,z:5,w:.18,h:2.5,d:4}]};
 const control=createTakedownCamera();
 for(const ms of [0,370,860,1115,TAKEDOWN_CUT]){
  control.frame(camera,take,ms,world,false);camera.updateMatrixWorld(true);
  assert.ok(camera.position.x<3);
  const target=new T.Vector3(3,1.53,5).project(camera);
  assert.ok(Math.max(Math.abs(target.x),Math.abs(target.y))<.8);
 }
 const p=makePlayer('a','P','de'),v=makePlayer('b','V','fr');
 Object.assign(p,{x:3,y:0,z:6,crouching:true,grounded:true,yaw:0});
 Object.assign(v,{x:3,y:0,z:5,grounded:true,yaw:0});
 assert.equal(takedownHint(p,[p,v],world,4000,0)?.id,'takedown:b');
 assert.equal(takedownHint(p,[p,v],world,4000,Math.PI),undefined);
});

test('the recovering actor leaves the fall visible for either sidestep through landing',()=>{
 const camera=new T.PerspectiveCamera(72,16/9,.05,350);
 const world={...getWorld('foundry'),boxes:[]};
 for(const aside of [.68,-.68,0]){
  const take={...action(0),aside,cut:true};
  const control=createTakedownCamera();
  for(let t=0;t<=2070;t+=15){
   control.frame(camera,take,take.started+t,world,false);
   camera.updateMatrixWorld(true);
   if(t<1650)continue;
   const step=T.MathUtils.smoothstep(t,TAKEDOWN_CUT,TAKEDOWN_CUT+460);
   const roll=T.MathUtils.smoothstep(t,TAKEDOWN_CUT,TAKEDOWN_CUT+720)*Math.PI/2;
   const chest=new T.Vector3(take.x+aside*step,1.15,take.z+.42).project(camera);
   const collar=new T.Vector3(take.x,1.51*Math.cos(roll)+.25*roll/(Math.PI/2),take.z+1.51*Math.sin(roll)).project(camera);
   const seconds=(t-TAKEDOWN_CUT)/1000;
   const item=new T.Vector3(take.x+.04,Math.max(.115,1.675+.24*seconds-4.9*seconds**2),take.z-.925*seconds).project(camera);
   for(const p of [chest,collar,item])assert.ok(Math.max(Math.abs(p.x),Math.abs(p.y))<.91);
   assert.ok(Math.abs(chest.x-collar.x)>.145,'silhouette overlap at '+t+'ms');
  }
 }
});

test('collar spill starts at the lapel, runs down the tunic and follows field cloth without a second chest cut',async t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 for(const field of [undefined,await infantry('de')]){
  const {p,h,step}=rig(t,'b',field),scene=new T.Scene();
  const marks=createCombatMarks(scene,()=>h.group,()=>undefined);
  t.after(()=>marks.clear());
  step(1190,.016);
  marks.sever({id:'a',target:p.id,type:'sever',life:p.life,bodyPart:'head'},p,1260);
  marks.update(1300,.016);
  const patch=h.group.getObjectByName('soaked-fabric');
  assert.ok(patch instanceof T.SkinnedMesh);
  assert.equal(scene.getObjectByName('mill-stain-slash'),undefined);
  const mat=patch.material as T.MeshBasicMaterial,map=mat.map as T.DataTexture;
  assert.equal(map.name,'mill-collar');
  const {width,height,data}=map.image;
  let early=0,late=0,low=0;
  for(let i=3;i<data.length;i+=4){
   if(data[i]>255*mat.alphaTest)early++;
   if(i<width*height&&data[i]>255*mat.alphaTest)low++;
  }
  assert.equal(low,0);
  const stream=patch.geometry.attributes.position as T.BufferAttribute;
  const version=stream.version;
  for(let i=0;i<60;i++){
   p.z-=.06;step(1316+i*16.67,1/60);marks.update(1316+i*16.67,1/60);
  }
  const wet=patch.material as T.MeshBasicMaterial;
  for(let i=3;i<data.length;i+=4)if(data[i]>255*wet.alphaTest)late++;
  assert.ok(early>0&&late>early*4);
  if(field)assert.ok(stream.version>version);
  marks.clear();assert.equal(patch.parent,null);
 }
});

test('chest, upper arm and leg marks stay on the skinned mesh and follow a life into its frozen body',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const {p,h,g,step}=rig(t,'b'),scene=new T.Scene(),group=new T.Group();
 const game=new Game('CUT',600000,'foundry',()=>.5);
 const victim=game.add(p.id,'V');Object.assign(victim,p);game.state.phase='playing';
 const body=new T.Group(),surface=new T.Group();
 const marks=createCombatMarks(scene,(id,life)=>id===victim.id&&life===victim.life?h.group:undefined,id=>id==='body'?body:undefined);
 t.after(()=>marks.clear());
 for(const part of ['body','armL','armR','legL','legR'] as const){
  const y=part==='body'?1.04:part.startsWith('arm')?1.26:.5;
  const place=attachClothMark(h.group,{x:0,y,side:-1,part});assert.ok(place);place(group);
  assert.ok(Math.abs(group.position.y-y)<.003&&group.position.z<-.025);
 }
 step(10,1/60);
 victim.injuries.abdomen={at:20,offset:0};
 marks.sync(game.state,false);marks.update(200,1/60);
 const effect=scene.getObjectByName('abdominal-effect')!;
 assert.ok(effect.visible&&effect.position.z<-.05);
 const fabric=h.group.getObjectByName('soaked-fabric');
 assert.ok(fabric instanceof T.SkinnedMesh);
  const dye=fabric.material;
  assert.ok(dye instanceof T.MeshBasicMaterial&&dye.transparent&&dye.premultipliedAlpha);
  assert.equal(dye.blendSrc,T.DstColorFactor);
  assert.equal(dye.blendDst,T.OneMinusSrcAlphaFactor);
  assert.equal(dye.depthWrite,false);
 const skin=fabric.geometry.getAttribute('skinWeight');
 assert.ok(skin.count>6&&skin.count<4000);
 for(let i=0;i<skin.count;i++)assert.ok(Math.abs(skin.getX(i)+skin.getY(i)+skin.getZ(i)+skin.getW(i)-1)<1e-5);
 const before=effect.position.clone();g.position.x=2;
 marks.update(250,1/60);assert.ok(Math.abs(effect.position.x-before.x-2)<1e-5);
 const e={id:'a',type:'hit',target:victim.id,weapon:SHOTGUN_ID,point:[0,1.32,-.13],bodyPart:'body'} as const;
 for(let i=1;i<30;i++)marks.impact({...e,point:[...e.point]},victim,250+i,new T.Vector3(0,0,1));
 assert.equal(scene.children.length,2);
 const life=victim.life;
 game.operation.remains.recordDeath(victim);
 const c=game.state.corpses[0];c.id='body';assert.equal(c.sourceLife,life);
 const mesh=new T.Mesh(new T.BoxGeometry(.4,.7,.29,5,5,2),new T.MeshStandardMaterial());
 surface.name='frozen-corpse';mesh.geometry.translate(0,1.18,0);surface.add(mesh);body.add(surface);
 body.position.set(1,.25,1);body.rotation.x=Math.PI/2;
 victim.life++;victim.injuries={...victim.injuries,abdomen:undefined};
 marks.sync(game.state,false);marks.update(1100,1/60);
 assert.ok(effect.visible&&Math.abs(effect.position.x-1)<.01&&effect.position.y>.38);
 assert.equal(fabric.parent,null);
 assert.ok(surface.getObjectByName('soaked-fabric') instanceof T.Mesh);
 game.state.corpses=[];marks.sync(game.state,false);assert.equal(scene.children.length,0);
 assert.equal(surface.getObjectByName('soaked-fabric'),undefined);
 mesh.geometry.dispose();mesh.material.dispose();
});
