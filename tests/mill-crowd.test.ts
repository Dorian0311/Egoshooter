import test,{type TestContext} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makePlayer} from '../shared/game';
import {limbBits} from '../shared/injuries';
import {createHuman} from '../client/humanoid';
import {createAnatomy} from '../client/anatomy';
import {createActorDetails} from '../client/actorDetails';
import {millCrowd} from '../client/millCrowd';
import {MillBone} from '../client/millBone';

const data={
 ...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
 motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8')),
 coat:JSON.parse(readFileSync('public/shooter/characters/greatcoat/foundry.json','utf8')),
};

function actors(t:TestContext,count=3){
 t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
 const scene=new T.Scene(),fabric=new T.MeshStandardMaterial();
 const live=new Set<T.Object3D>();
 const batch=millCrowd(scene,root=>{live.add(root);return ()=>{live.delete(root);};});
 const people=Array.from({length:count},(_,i)=>{
  const player=makePlayer('crew-'+i,'Test','fr');
  Object.assign(player,{x:i*3,y:0,z:-4,yaw:i*.63,grounded:true,sprinting:i===1,uniform:i===2?'foundry-blue':'foundry-rust'});
  const avatar=new T.Group();scene.add(avatar);avatar.userData.target=player;
  const human=createHuman(data,'fr','foundry',fabric,player.uniform,false,player.id);
  avatar.add(human.group);
  const details=createActorDetails(human.group);
  const anatomy=createAnatomy(human.group);anatomy.setLost(0);
  const originals=human.group.children.filter((m):m is T.SkinnedMesh=>m instanceof T.SkinnedMesh);
  const release=batch.register(human.group);assert.ok(release);
  return {avatar,player,human,anatomy,details,originals,release};
 });
 t.after(()=>{
  batch.dispose();
  for(const p of people){p.anatomy.dispose();p.details.dispose();p.human.dispose();}
  fabric.dispose();
 });
 assert.equal(live.size,1);
 const group=[...live][0],parts=group.children as T.SkinnedMesh[];
 return {scene,live,batch,people,group,parts};
}

test('mill joint transforms preserve matrix propagation, scale and manual overrides',()=>{
 const parents=[new T.Group(),new T.Group()],tip=new T.Object3D();
 const joints=[new MillBone(),new T.Bone()];
 for(let i=0;i<2;i++){
  const root=parents[i],joint=joints[i];
  root.add(joint);joint.add(tip.clone());
  root.rotation.set(.21,-1.34,.4);root.position.set(-5,.2,16);root.scale.set(.98,1.03,1);
  joint.rotation.set(1.33,.7,-.02);joint.position.set(.13,.41,-.09);joint.scale.set(1,1,.75);
  joint.children[0].position.set(.17,.3,.2);
 }
 function compare(){
  for(const p of parents)p.updateMatrixWorld(true);
  assert.ok(joints[0].matrix.equals(joints[1].matrix));
  assert.ok(joints[0].matrixWorld.equals(joints[1].matrixWorld));
  assert.ok(joints[0].children[0].matrixWorld.equals(joints[1].children[0].matrixWorld));
  assert.equal(joints[0].matrixWorldNeedsUpdate,joints[1].matrixWorldNeedsUpdate);
 }
 compare();
 for(const b of joints){b.matrixAutoUpdate=false;b.matrix.makeRotationZ(.35);}
 compare();
 for(const b of joints){b.matrixAutoUpdate=true;b.matrixWorldAutoUpdate=false;b.position.x+=1;}
 compare();
 for(const b of joints){b.matrixWorldAutoUpdate=true;b.parent!.matrixAutoUpdate=false;b.parent!.matrix.elements[3]=.1;}
 compare();
});

test('mill crowd keeps skin, lids, cloth weights and posed vertices in world space',t=>{
 const {scene,batch,people,group,parts}=actors(t);
 const a=new T.Vector3(),b=new T.Vector3();
 let moved=false,maxError=0;
 for(let f=0;f<112;f++){
  for(const {avatar,human,player} of people){
   player.z-=(player.sprinting?6.2:1.55)/60;player.yaw+=.005;
   avatar.position.set(player.x,player.y,player.z);
   avatar.rotation.y=player.yaw;
   human.update(player,2500+f*1000/60,1/60);
  }
  batch.begin();scene.updateMatrixWorld(true);
  if(f%12===0){
   const check=new T.Matrix4();
   for(const {originals} of people)for(const bone of originals[0].skeleton.bones){
    check.multiplyMatrices(bone.parent!.matrixWorld,bone.matrix);
    assert.ok(check.equals(bone.matrixWorld),bone.name);
   }
  }
  assert.ok(group.visible);
  assert.equal(parts.length,3);
  if(f%17===0){
   const palette=parts[0].skeleton;
   if(!palette.boneTexture)palette.computeBoneTexture();
   const version=palette.boneTexture!.version;
   palette.update();
   assert.equal(palette.boneTexture!.version,version+1);
   const upload=palette.boneMatrices.slice();
   T.Skeleton.prototype.update.call(palette);
   assert.deepEqual(upload,palette.boneMatrices);
  }
  for(const [k,part] of parts.entries()){
   assert.ok(part.castShadow&&part.receiveShadow);
   const target=part.geometry;
   assert.equal(target.drawRange.count,3*people[0].originals[k].geometry.index!.count);
   for(const [s,person] of people.entries()){
    const source=person.originals[k],shape=source.geometry;
    const pos=shape.getAttribute('position') as T.BufferAttribute;
    const base=s*pos.count;
    assert.ok(!source.visible);
    if(f===0||pos.version>0&&k===0){
     if(pos.version>0)moved=true;
     const dst=target.getAttribute('position');
     assert.deepEqual(dst.array.subarray(base*3,(base+pos.count)*3),pos.array);
     const normals=target.getAttribute('normal');
     assert.deepEqual(normals.array.subarray(base*3,(base+pos.count)*3),shape.getAttribute('normal').array);
    }
    if(f===0){
     for(const [name,attr] of Object.entries(shape.attributes)){
      if(name==='skinIndex')continue;
      const n=attr.array.length;
      assert.deepEqual(target.getAttribute(name).array.subarray(n*s,n*(s+1)),attr.array);
     }
     const index=shape.index!;
     for(let i=0;i<index.count;i++)assert.equal(target.index!.getX(s*index.count+i),base+index.getX(i));
    }
    for(let i=f%47;i<pos.count;i+=311){
     source.getVertexPosition(i,a).applyMatrix4(source.matrixWorld);
     part.getVertexPosition(base+i,b).applyMatrix4(part.matrixWorld);
     maxError=Math.max(maxError,a.distanceTo(b));
    }
   }
  }
  batch.end();
  assert.ok(!group.visible&&people.every(p=>p.originals.every(m=>m.visible)));
 }
 assert.ok(moved,'expected a real blink during the test');
 assert.ok(maxError<.00001,'world position error in metres '+maxError);
});

test('camera and injury changes only upload missing blocks while preserving triangle order',t=>{
 const {batch,people,parts}=actors(t,8);
 const blocks=parts.map((p,i)=>{
  const geometry=p.geometry,index=geometry.index!,count=people[0].originals[i].geometry.index!.count;
  const vertices=people[0].originals[i].geometry.getAttribute('position').count;
  const originals=people.map(({originals},s)=>Uint32Array.from(originals[i].geometry.index!.array,x=>x+vertices*s));
  return {index,count,geometry,originals};
 });
 function frame(mask:number,dirt:number,upload=true){
  for(const [s,p] of people.entries())p.avatar.visible=!!(mask&(1<<s));
  batch.begin();
  for(const {geometry,index,count,originals} of blocks){
   const {start,count:n}=geometry.drawRange;
   let cursor=start;
   for(const [s,source] of originals.entries())if(mask&(1<<s)){
    assert.deepEqual(index.array.subarray(cursor,cursor+count),source);
    cursor+=count;
   }
   assert.equal(cursor,start+n);
   assert.equal(index.updateRanges.reduce((a,r)=>a+r.count,0),dirt*count);
   if(upload)index.onUploadCallback();
  }
  batch.end();
 }
 frame(254,8);
 for(const mask of [255,254,252,31,248,255])frame(mask,0);
 frame(253,1,false);
 frame(255,2);
 // A released slot can appear in more than one previously used range.
 frame(253,1);
 people[0].release();
 const first=people[0].originals[0].geometry.index!;
 const a=first.array[0],b=first.array[1];
 first.array[0]=b;first.array[1]=a;
 blocks[0].originals[0][0]=b;blocks[0].originals[0][1]=a;
 const release=batch.register(people[0].human.group);assert.ok(release);
 frame(253,2);
 frame(255,1);
 release();
});

test('hidden and injured workers retain independent topology and leave no stale draws',t=>{
 const {scene,live,batch,people,group,parts}=actors(t);
 const [first,second,third]=people;
 const count=first.originals[0].geometry.index!.count;
 batch.begin();batch.end();
 second.avatar.visible=false;
 batch.begin();
 assert.equal(parts[0].geometry.drawRange.count,count*2);
 assert.equal(parts[0].geometry.index!.getX(count),2*first.originals[0].geometry.getAttribute('position').count+third.originals[0].geometry.index!.getX(0));
 assert.ok(second.originals[0].visible);
 batch.end();
 second.avatar.visible=true;
 first.anatomy.setLost(limbBits.armL);
 first.player.injuries.lost=limbBits.armL;
 batch.begin();
 assert.equal(parts[0].geometry.drawRange.count,count*2);
 assert.ok(first.originals.every(p=>p.visible));
 batch.end();
 first.anatomy.setLost(0);first.player.injuries.lost=0;
 batch.begin();
 assert.equal(parts[0].geometry.drawRange.count,count*3);
 third.release();batch.end();
 assert.ok(people.every(p=>p.originals.every(m=>m.visible)));
 first.release();batch.begin();
 assert.equal(group.visible,false);
 batch.end();
 let freed=0;
 for(const p of parts)p.geometry.addEventListener('dispose',()=>freed++);
 second.release();second.release();batch.dispose();
 assert.equal(live.size,0);
 assert.equal(freed,3);assert.equal(scene.getObjectByName('mill-workwear'),undefined);
});
