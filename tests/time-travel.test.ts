import {test} from 'node:test';
import assert from 'node:assert/strict';
import {closeSync,openSync,readFileSync,readSync} from 'node:fs';
import * as T from 'three';
import {Game,neutral} from '../shared/game';
import {SHOTGUN_ID} from '../shared/weapons';
import {TAKEDOWN_CUT,TAKEDOWN_END,takedownTarget} from '../shared/takedown';
import {difference,mergeSnapshot} from '../shared/protocol';
import {createTakedownCamera,takedownHint} from '../client/takedownView';
import {createHuman} from '../client/humanoid';
import {uniforms} from '../shared/uniforms';
import {createBloodTrails} from '../client/bloodTrails';
import {getWorld} from '../shared/world';
import {dressFieldRig} from '../client/periodDetail';
import {fieldCuffs,fitPeriodSleeves} from '../client/periodTailoring';

const maps=['frontline','cologne','alpine'] as const;
function match(map:typeof maps[number]){
 const game=new Game('ERA',600000,map,()=>.5);
 const a=game.add('a','A'),b=game.add('b','B');
 assert.ok(game.selectLoadout(a.id,[SHOTGUN_ID,0,1,2,7]));
 game.ready(a.id,true,1000);game.ready(b.id,true,1000);game.tick(4000);game.tick(7000);
 Object.assign(a,{x:-5,y:0,z:-.8,yaw:0,pitch:0,crouching:true});
 Object.assign(b,{x:-5,y:0,z:-2,yaw:0,pitch:0});
 return {game,a,b};
}

for(const map of maps){
 test(map+' accepts the shotgun and replicates the same hit on the actor and remains',()=>{
  const {game,a,b}=match(map);
  game.tick(7000);
  const old=structuredClone(game.state);
  game.shoot(a,{...neutral(2),time:7000,weapon:SHOTGUN_ID},7000);
  assert.equal(a.ammo,1);
  assert.equal(b.hp,0);
  assert.equal(game.state.events.find(e=>e.type==='hit')?.trauma,'abdomen');
  const next=mergeSnapshot(old,JSON.parse(JSON.stringify(difference(old,game.state))))!;
  assert.ok(next.players[1].injuries.abdomen);
  assert.deepEqual(next.players[1].injuries.abdomen,next.corpses[0].abdomen);
 });
 test(map+' shares prompt, collision checks, external camera and action timing',()=>{
  const {game,a,b}=match(map),world=game.world(),t=game.state.now;
  const blocked={...world,boxes:[...world.boxes,{x:-5,y:1,z:-1.4,w:2,h:2,d:.08,kind:'wall'}]};
  assert.equal(takedownTarget(a,[a,b],blocked,t),undefined);
  assert.equal(takedownTarget(a,[a,{...b,kind:'resident'}],world,t),undefined);
  const hint=takedownHint(a,game.state.players,world,t,0);
  assert.equal(hint?.id,'takedown:b');
  assert.ok(game.interact(a.id,hint!.id));
  const camera=new T.PerspectiveCamera(65,16/9,.03,350),view=createTakedownCamera();
  for(const ms of [0,650,TAKEDOWN_CUT-1,TAKEDOWN_CUT,2200]){
   game.tick(t+ms);
   assert.ok(a.takedown);
   view.frame(camera,a.takedown,t+ms,world,false);
   assert.ok(camera.position.distanceTo(new T.Vector3(a.x,a.y+1.6,a.z))>.3);
   assert.ok(camera.quaternion.toArray().every(Number.isFinite));
   assert.equal(b.hp>0,ms<TAKEDOWN_CUT);
  }
  assert.equal(game.state.bodyParts.filter(p=>p.part==='head').length,1);
  game.tick(t+TAKEDOWN_END);
  assert.equal(a.takedown,undefined);
 });
}

test('the approach cannot step into the Rhine from the bridge',()=>{
 const {game,a,b}=match('cologne');
 a.z=9.95;b.z=9.68;
 assert.equal(takedownTarget(a,[a,b],game.world(),7000),undefined);
});

test('the webbing remains sewn to the moving jacket and the rear pouch follows the belt',()=>{
 const data={...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
  motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8'))};
 const {b}=match('alpine');
 const cloth=new T.MeshStandardMaterial(),actor=createHuman(data,'fr','alpine',cloth,'fr-alpine',false,b.id);
 try{
  const tunic=actor.group.getObjectByName('Feldbluse') as T.SkinnedMesh;
  const body=actor.group.children.find(o=>o instanceof T.SkinnedMesh&&o!==tunic) as T.SkinnedMesh;
  assert.ok(tunic?.isSkinnedMesh&&tunic.skeleton===body.skeleton);
  const position=tunic.geometry.getAttribute('position'),weights=tunic.geometry.getAttribute('skinWeight');
  const anchors:number[]=[],pouch:number[]=[],pt=new T.Vector3(),vec=new T.Vector4();
  for(let i=0;i<position.count;i++){
   vec.set(weights.getX(i),weights.getY(i),weights.getZ(i),weights.getW(i));
   assert.ok(Math.abs(vec.x+vec.y+vec.z+vec.w-1)<1e-6&&Math.min(vec.x,vec.y,vec.z,vec.w)>=0);
   const {x,y,z}=pt.fromBufferAttribute(position,i);
   // Front and rear ends of both suspenders, clear of the pockets.
   if(Math.abs(y-.985)<.00001&&Math.abs(x)<.13&&Math.abs(x)>.06&&Math.abs(z)>.08)anchors.push(i);
   if(x>.04&&y>.92&&y<1.04&&z>.168)pouch.push(i);
  }
  assert.ok(anchors.length>=40&&pouch.length>60);
  const before=body.geometry.getAttribute('position'),index=body.geometry.index!;
  const waist:number[]=[];
  for(let j=0;j<index.count;j+=3){
   const i=index.getX(j);
   if(Math.abs(before.getY(i)-.98)<.15&&Math.abs(before.getX(i))<.24)waist.push(j);
  }
  const posed:T.Vector3[]=[],face=new T.Triangle(),near=new T.Vector3();
  const vertex=(i:number)=>body.getVertexPosition(i,posed[i]??=new T.Vector3());
  for(let i=0;i<73;i++){
   b.crouching=i>=16&&i<53;
   b.z-=.042;actor.update(b,7000+i*1000/60,1/60,7000+i*1000/60,2);
   actor.group.updateMatrixWorld(true);
   if(i%12)continue;
   const gaps=anchors.map(()=>Infinity),points=anchors.map(k=>tunic.getVertexPosition(k,new T.Vector3()));
   for(const j of waist){
    face.set(vertex(index.getX(j)),vertex(index.getX(j+1)),vertex(index.getX(j+2)));
    for(let n=0;n<points.length;n++){
     const v=points[n];
     gaps[n]=Math.min(gaps[n],face.closestPointToPoint(v,near).distanceToSquared(v));
    }
   }
   assert.ok(Math.max(...gaps)<.009**2,'floating strap '+Math.sqrt(Math.max(...gaps)));
   const latch=points[anchors.findIndex(k=>position.getX(k)>0&&position.getZ(k)>0)];
   let closest=Infinity;
   for(const k of pouch)closest=Math.min(closest,tunic.getVertexPosition(k,pt).distanceTo(latch));
   assert.ok(closest<.092,'detached case '+closest);
  }
 }finally{actor.dispose();cloth.dispose();}
});

test('the alpine uniform keeps its cut, working joints and colours with detailed skin',()=>{
 const data={...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
  skinImage:{},clothImage:{},faceImage:{},periodImage:{},
  motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8'))};
 const {b}=match('alpine');
 const cloth=new T.MeshStandardMaterial(),actor=createHuman(data,'fr','alpine',cloth,'fr-alpine',false,b.id);
 try{
  const body=actor.group.children.find(o=>o instanceof T.SkinnedMesh) as T.SkinnedMesh<T.BufferGeometry,T.MeshStandardMaterial[]>;
  assert.equal(body.material[0].color.getHexString(),uniforms['fr-alpine'].color.slice(1));
  const clothShader=compile(body.material[0]),skinShader=compile(body.material[1]);
  const texture=clothShader.uniforms.periodSurface.value as T.Texture;
  assert.equal(texture.name,'period-detail-4k');
  assert.equal(texture,skinShader.uniforms.periodSurface.value);
  assert.equal(texture.colorSpace,T.NoColorSpace);
  assert.ok(skinShader.uniforms.faceAtlas.value);
  assert.match(skinShader.fragmentShader,/hidePoint/);
  assert.doesNotMatch(clothShader.fragmentShader,/hidePoint/);
  assert.match(skinShader.fragmentShader,/vMapUv \* 1\.0\)\.a/);
  assert.match(clothShader.fragmentShader,/vMapUv \* 1\.65\)\.r/);
  assert.ok(body.geometry.hasAttribute('portrait')&&body.material[1].bumpMap);
  assert.ok(actor.group.userData.articulatedFall);
  assert.equal(actor.group.userData.millKit,undefined);
  const badge=actor.group.getObjectByName('Jagdhorn') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;
  const crown=actor.group.getObjectByName('Tarte') as T.Mesh;
  assert.ok(crown&&badge&&badge.parent===crown.parent);
  const relief=badge.geometry.getAttribute('position'),normal=badge.geometry.getAttribute('normal');
  const pin=new T.Vector3(),ray=new T.Raycaster(),direction=new T.Vector3(0,0,1);
  // Probe visible brass from the exterior in the headgear's own space.
  const fabric=new T.Mesh(crown.geometry,crown.material);
  let crest=0;
  for(let i=0;i<relief.count;i+=3){
   if(normal.getZ(i)>-.52)continue;
   pin.fromBufferAttribute(relief,i);
   ray.set(new T.Vector3(pin.x,pin.y,-.25),direction);
   const hit=ray.intersectObject(fabric,false)[0];
   assert.ok(hit);
   const height=hit.point.z-pin.z;
   assert.ok(height>.00018&&height<.0044,'badge intersects or floats '+height);
   crest++;
  }
  assert.ok(crest>72);

  const ankle=actor.group.getObjectByName('foot.L')!,before=new T.Vector3();
  for(let i=0;i<24;i++){
   b.z-=.046;actor.update(b,7000+i*16,1/60,7000+i*16,2);
   actor.group.updateMatrixWorld(true);
   if(!i)ankle.getWorldPosition(before);
  }
  assert.ok(ankle.getWorldPosition(new T.Vector3()).distanceTo(before)>.01);
  assert.ok(actor.group.getObjectByName('wrist.R')!.matrixWorld.elements.every(Number.isFinite));
 }finally{actor.dispose();cloth.dispose();}
});

test('a fitted blouse follows the distal arm without altering shared skin weights or fingers',()=>{
 const g=new T.BufferGeometry();
 const right=new T.Bone(),wrist=new T.Bone(),finger=new T.Bone();
 right.name='lowerarm02.R';wrist.name='wrist.R';finger.name='finger1-1.R';
 const ids=new T.Uint16BufferAttribute([1,0,0,0,2,1,0,0],4);
 const weights=new T.Float32BufferAttribute([.7,.3,0,0,.8,.2,0,0],4);
 const pos=new T.Float32BufferAttribute([.49715,1.10126,-.2106,.48,1.08,-.267],3);
 g.setAttribute('position',pos.clone());g.setAttribute('skinIndex',ids);g.setAttribute('skinWeight',weights);
 fitPeriodSleeves(g,undefined,[right,wrist,finger]);
 assert.equal(g.getAttribute('skinIndex').getX(0),0);
 assert.equal(g.getAttribute('skinWeight').getX(0),1);
 assert.equal(ids.getX(0),1);assert.ok(weights.getX(0)<.71);
 const trim=new T.BufferGeometry();
 trim.setAttribute('position',pos.clone());trim.setAttribute('skinIndex',ids);trim.setAttribute('skinWeight',weights);
 const thumb=new T.Vector3().fromBufferAttribute(pos,1);
 fitPeriodSleeves(trim,undefined,[right,wrist,finger],true);
 assert.ok(new T.Vector3().fromBufferAttribute(trim.getAttribute('position'),1).equals(thumb));
 g.dispose();trim.dispose();
});

test('both glove seams follow wrist rotation without moving the wool or collapsing the hand',()=>{
 const bones=new Map<string,T.Bone>();
 for(const side of ['L','R']){
  const forearm=new T.Bone(),wrist=new T.Bone();
  forearm.add(wrist);wrist.position.y=.134;
  bones.set('wrist.'+side,wrist);
  for(const digit of [2,5]){
   const knuckle=new T.Bone();
   knuckle.position.set(digit===2?.036:-.036,.11,0);
   bones.set('finger'+digit+'-1.'+side,knuckle);wrist.add(knuckle);
  }
 }
 const cuffs=fieldCuffs(bones,'#556051');
 for(const side of ['L','R']){
  const wrist=bones.get('wrist.'+side)!;
  const mesh=wrist.parent!.getObjectByName('Ärmelbund') as T.Mesh;
  const p=mesh.geometry.getAttribute('position') as T.BufferAttribute;
  const first=new T.Vector3().fromBufferAttribute(p,0);
  const end=new T.Vector3().fromBufferAttribute(p,p.count-1).sub(wrist.position);
  for(const angle of [1.32,-1.47,0]){
   wrist.rotation.set(angle,.32*angle,.07);
   cuffs.update();
   const edge=new T.Vector3().fromBufferAttribute(p,p.count-1).sub(wrist.position);
   assert.ok(edge.distanceTo(end.clone().applyQuaternion(wrist.quaternion))<1e-6);
   assert.ok(first.equals(new T.Vector3().fromBufferAttribute(p,0)));
   assert.ok(mesh.geometry.getAttribute('normal').array.every(Number.isFinite));
   const version=p.version;
   cuffs.update();
   assert.equal(p.version,version);
  }
 }
 cuffs.dispose();
 for(const side of ['L','R'])assert.equal(bones.get('wrist.'+side)!.parent!.children.length,1);
});

function compile(material:T.MeshStandardMaterial){
 const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
 material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0],{} as T.WebGLRenderer);
 return shader;
}

test('4096 x 4096 material has independent skin data and one lifetime across imported field rigs',()=>{
 const file=openSync('public/shooter/characters/period-detail-4k.webp','r'),header=Buffer.alloc(30);
 try{assert.equal(readSync(file,header),header.length);}finally{closeSync(file);}
 assert.equal(header.toString('ascii',12,16),'VP8X');
 assert.ok(header[20]&16);
 assert.deepEqual([header.readUIntLE(24,3)+1,header.readUIntLE(27,3)+1],[4096,4096]);
 const map=new T.Texture(),source=new T.MeshStandardMaterial({map,name:'blouse'});
 const model=()=>{const group=new T.Group();group.add(new T.SkinnedMesh(new T.BufferGeometry(),source));return group;};
 const first=model(),second=model(),detail=new T.Texture();
 const a=dressFieldRig(first,detail),b=dressFieldRig(second,detail);
 const material=(first.children[0] as T.SkinnedMesh).material as T.MeshStandardMaterial;
 assert.equal(material,(second.children[0] as T.SkinnedMesh).material);
 assert.notEqual(material,source);
 assert.equal(compile(material).uniforms.periodSurface.value,detail);
 assert.equal(compile(source).uniforms.periodSurface,undefined);
 let releases=0;material.addEventListener('dispose',()=>releases++);
 a();assert.equal(releases,0);b();assert.equal(releases,1);
 source.dispose();map.dispose();detail.dispose();
});

test('outdoor effects retain map coverage and the upper floor height',()=>{
 const world=getWorld('frontline'),scene=new T.Scene(),trails=createBloodTrails(scene,world);
 try{
  const pools=trails.batches[1],dir=new T.Vector3(0,0,-1);
  const house=world.buildings.find(b=>b.upper&&Math.abs(b.x)>50)!;
  trails.impact({type:'kill',id:'a',point:[house.x,5,house.z]},dir);
  const pose=new T.Matrix4();pools.getMatrixAt(0,pose);
  assert.ok(Math.abs(pose.elements[13]-4.128)<.005);
  const edges=pools.geometry.getAttribute('millClip');
  assert.ok(edges.getX(0)<house.x&&edges.getZ(0)>house.x);
 }finally{trails.dispose();}
});
