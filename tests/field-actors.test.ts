import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {createHuman} from '../client/humanoid';
import {fieldMotion} from '../client/fieldActors';
import {readFieldLevels} from '../client/fieldDistance';
import {fieldBatches,writeFieldPalette} from '../client/fieldBatch';
import {thighContact} from '../client/fieldContact';
import {clothSeparation} from '../client/fieldSeparation';
import {forearmRoll} from '../client/fieldForearm';
import {createActorDetails,withBodyDistanceUpload} from '../client/actorDetails';
import {createAnatomy} from '../client/anatomy';
import {Game,makePlayer} from '../shared/game';
import {limbBits} from '../shared/injuries';
import {difference,mergeSnapshot} from '../shared/protocol';
import {uniformOptions} from '../shared/uniforms';

const motion=JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8'));

// Exercise the shipped GLB skeletons, weights and sparse morph targets in Node.
// Only texture decoding needs a browser. Keep the binary chunk byte-for-byte.
function snapshotSkin(group:T.Group){
 const surfaces:{mesh:T.SkinnedMesh;points:T.Vector3[]}[]=[];
 group.updateMatrixWorld(true);
 group.traverse(mesh=>{
  if(!(mesh instanceof T.SkinnedMesh))return;
  const points:T.Vector3[]=[];
  for(let i=0;i<mesh.geometry.attributes.position.count;i+=83){
   points.push(mesh.getVertexPosition(i,new T.Vector3()));
  }
  surfaces.push({mesh,points});
 });
 return surfaces;
}

async function asset(file:string,verifyPalette=false){
 const buf=readFileSync('public/shooter/models/field-1944/'+file+'.glb');
 const end=20+buf.readUInt32LE(12);
 const json=JSON.parse(buf.toString('utf8',20,end));
 if(file.endsWith('infantry')){
  const skin=json.materials.find((m:{name:string})=>m.name==='Skin');
  const texture=(index:number)=>json.images[json.textures[index].source].name;
  assert.equal(texture(skin.normalTexture.index),'Skin relief');
  assert.equal(texture(skin.pbrMetallicRoughness.metallicRoughnessTexture.index),'Skin roughness');
 }
 json.materials=json.materials.map(({name}:{name:string})=>({name}));
 delete json.textures;delete json.images;
 const header=JSON.stringify(json);
 assert.ok(Buffer.byteLength(header)<=end-20);
 buf.fill(32,20,end);buf.write(header,20);
 const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(buf).buffer,'');
 const elbow=verifyPalette?gltf.scene.getObjectByName('lowerarm01L'):undefined;
 if(elbow)elbow.rotation.x=.56;
 const before=verifyPalette?snapshotSkin(gltf.scene):[];
 const count=before[0]?.mesh.skeleton.bones.length;
 await readFieldLevels(gltf);
 if(verifyPalette){
  assert.ok(elbow&&count>0);
  for(const {mesh,points} of before){
   assert.ok(mesh.skeleton.bones.length<count);
   const v=new T.Vector3();
   for(let i=0;i<points.length;i++){
    assert.ok(mesh.getVertexPosition(i*83,v).distanceTo(points[i])<1e-6);
   }
  }
  elbow.rotation.x=0;gltf.scene.updateMatrixWorld(true);
 }
 return {field:gltf.scene,motion:fieldMotion(motion,gltf.animations)};
}

function meshes(root:T.Group){
 const map=new Map<string,T.SkinnedMesh>();
 root.traverse(o=>{if(o instanceof T.SkinnedMesh)map.set(o.material.name,o);});
 return map;
}

test('field palettes preserve skinned vertex positions on both posed uniforms',async()=>{
 for(const id of ['de','us'])await asset(id+'-infantry',true);
});

test('German tunic variants are optional, team restricted and synchronized',()=>{
 const game=new Game('ABC234');
 game.add('a','A');game.add('b','B');
 const before=structuredClone(game.state);
 assert.equal(game.selectUniform('a','de-ss'),true);
 assert.equal(game.selectUniform('b','de-ss'),false);
 assert.equal(mergeSnapshot(before,difference(before,game.state))!.players[0].uniform,'de-ss');
 assert.ok(uniformOptions('de','foundry').includes('de-ss'));
 assert.ok(!uniformOptions('de','storm').includes('de-ss'));
 assert.ok(uniformOptions('fr','foundry').includes('us-field'));
});

for(const team of ['de','fr'] as const)test(team+' infantry has independent skin, eye movement, blinking and bounded cloth',async()=>{
 const id=team==='de'?'de-ss':'us-field';
 const data=await asset(team==='de'?'de-infantry':'us-infantry');
 const mat=new T.MeshStandardMaterial(),p=makePlayer('probe','Test',team);
 Object.assign(p,{x:0,y:0,z:0,yaw:0,uniform:id,grounded:true});
 const a=createHuman(data,team,'foundry',mat,id);
 const b=createHuman(data,team,'foundry',mat,team==='de'?'de-field':id);
 const first=meshes(a.group),other=meshes(b.group);
 const anatomy=createAnatomy(a.group);
 try{
  assert.equal(first.has('Insignia'),team==='de');
  assert.equal(other.has('Insignia'),false);
  assert.equal(new Set([...first.values()].map(m=>m.skeleton)).size,1);
  assert.notEqual(a.group.getObjectByName('wrist.R'),b.group.getObjectByName('wrist.R'));
  const face=first.get('Skin')!,eyes=a.group.getObjectByName('eye.R')!;
  const hem=team==='de'?'blouse':'Field finish';
  const position=first.get(hem)!.geometry.getAttribute('position');
  const base=other.get(hem)!.geometry.getAttribute('position');
  assert.notEqual(position.array,base.array);
  assert.equal(face.geometry.attributes.position,other.get('Skin')!.geometry.attributes.position);
  assert.notEqual(face.geometry.index,other.get('Skin')!.geometry.index);
  const maxOffset=()=>{
   let maximum=0;
   for(let i=0;i<base.count;i++)maximum=Math.max(maximum,Math.hypot(
    position.getX(i)-base.getX(i),position.getY(i)-base.getY(i),position.getZ(i)-base.getZ(i)));
   return maximum;
  };
  let open=1,closed=0,glance=0;
  // Blink timing and gaze are intentionally different for each identity.
  for(let i=0;i<180;i++){
   a.update(p,i*1000/30,1/30);
   const shutter=face.morphTargetInfluences![0];
   open=Math.min(open,shutter);closed=Math.max(closed,shutter);
   glance=Math.max(glance,Math.abs(eyes.rotation.y));
  }
  assert.ok(closed>.98&&open===0);
  assert.ok(a.group.getObjectByName('root')!.position.y>.915);
  assert.ok(motion.clips.idle.rootPositions[1]<.9);
  assert.equal(other.get('Skin')!.morphTargetInfluences![0],0);
  assert.ok(glance>.015);
  p.sprinting=true;
  for(let i=0;i<30;i++){
   p.z-=.09;p.yaw+=.02;
   a.update(p,6000+i*16,1/60);
  }
  assert.ok(Math.abs(a.group.getObjectByName('jaw')!.rotation.x)>.005);
  assert.ok(maxOffset()>.003&&maxOffset()<.039);
  // Compare the entire animated hierarchy with Three's ordinary traversal,
  // including an attachment and an independently updated joint.
  const wrist=a.group.getObjectByName('wrist.R')!,socket=new T.Group(),tip=new T.Bone();
  socket.position.set(.03,-.05,.02);tip.position.x=.02;
  let visits=0;
  tip.updateMatrixWorld=function(force){visits++;T.Bone.prototype.updateMatrixWorld.call(this,force);};
  wrist.add(socket,tip);
  a.group.updateMatrixWorld(true);
  assert.equal(visits,1);
  const posed=new Map<T.Object3D,T.Matrix4>();
  a.group.traverse(node=>{if(node instanceof T.Bone||node===socket)posed.set(node,node.matrixWorld.clone());});
  a.group.updateWorldMatrix(true,true);
  for(const [node,world] of posed)assert.ok(world.equals(node.matrixWorld),node.name);
  wrist.remove(socket,tip);
  a.update(p,6600,1/60,6600,30);
  assert.equal(maxOffset(),0);
  assert.equal(Math.abs(eyes.rotation.y),0);
  const count=other.get('Skin')!.geometry.index!.count;
  anatomy.setLost(limbBits.head);
  assert.equal(other.get('Skin')!.geometry.index!.count,count);
  anatomy.setLost(0);
  assert.equal(face.geometry.index!.count,count);
  p.hp=0;a.update(p,6700,1/60);
  assert.equal(face.morphTargetInfluences![0],1);
  assert.ok(face.skeleton.bones.every(bone=>bone.quaternion.toArray().every(Number.isFinite)));
 }finally{anatomy.dispose();a.dispose();b.dispose();mat.dispose();}
});

test('field detail switches retain the original pose, scope resolution and damaged mesh',async()=>{
 const data=await asset('us-infantry'),material=new T.MeshStandardMaterial();
 const actor=createHuman(data,'fr','foundry',material,'us-field');
 const face=meshes(actor.group).get('Skin')!;
 const details=createActorDetails(actor.group),anatomy=createAnatomy(actor.group);
 const count=()=>{
  let total=0;
  actor.group.traverseVisible(o=>{if(o instanceof T.SkinnedMesh)total+=o.geometry.index!.count/3;});
  return total;
 };
 try{
  anatomy.setLost(0);
  const close=count();
  details.update(10,900,60);
  const medium=count();
  details.update(32,900,60);
  const far=count();
  assert.ok(far<medium&&medium<close*.52&&far<close*.22);
  assert.equal(face.visible,false);
  withBodyDistanceUpload([actor.group],()=>assert.equal(face.visible,true));
  assert.equal(count(),far);
  details.update(32,900,60,true);
  assert.equal(count(),close);
  details.update(32,900,60);
  anatomy.setLost(limbBits.head);details.update(32,900,60);
  assert.equal(face.visible,true);
  // The throat is bound to the spine. It remains in the trimmed index.
  assert.ok(face.geometry.drawRange.count>0);
  assert.ok(face.geometry.drawRange.count<face.geometry.index!.count*.15);
  anatomy.setLost(0);details.update(32,900,60);
  assert.equal(count(),far);
 }finally{
  anatomy.dispose();details.dispose();
  assert.equal(actor.group.getObjectByName('field-distance'),undefined);
  actor.dispose();material.dispose();
 }
});

test('distant squads share one surface per uniform and retain independent poses and injuries',async()=>{
 const data=await asset('de-infantry'),material=new T.MeshStandardMaterial();
 const soldiers=['de-field','de-field','de-ss'].map((id,i)=>{
  const uniform=id as 'de-field'|'de-ss';
  const actor=createHuman(data,'de','foundry',material,uniform,false,'crew-'+i);
  const details=createActorDetails(actor.group),anatomy=createAnatomy(actor.group);
  const distant=actor.group.getObjectByName('field-distance') as T.SkinnedMesh;
  const player=makePlayer('crew-'+i,'Test','de');
  player.uniform=uniform;
  details.update(32,900,60);
  actor.update(player,100,1/60);
  return {actor,details,anatomy,distant,player};
 });
 const [one,two,marked]=soldiers;
 try{
  assert.equal(one.distant.geometry,two.distant.geometry);
  assert.notEqual(two.distant.skeleton,one.distant.skeleton);
  assert.notEqual(marked.distant.geometry,two.distant.geometry);
  assert.ok(marked.distant.geometry.index!.count>two.distant.geometry.index!.count);
  assert.equal(two.actor.group.userData.fieldWeaponProxy,true);
  one.anatomy.setLost(limbBits.armL);
  one.details.update(32,900,60);two.details.update(32,900,60);
  assert.equal(one.distant.visible,false);
  assert.equal(two.distant.visible,true);
  assert.ok(two.actor.group.getObjectByName('batched-weapon-proxy'));
  two.details.update(32,900,60,true);
  assert.equal(two.actor.group.userData.fieldWeaponProxy,false);
  two.player.weapon=1;two.actor.update(two.player,133,1/30);
  two.player.weapon=0;two.actor.update(two.player,166,1/30);
  assert.equal(two.actor.group.getObjectByName('held-weapon')!.children.length,1);
 }finally{
  for(const {actor,details,anatomy} of soldiers){anatomy.dispose();details.dispose();actor.dispose();}
  material.dispose();
 }
});

test('formation uploads independent poses and restores individual draws for overrides, injuries and scope',async()=>{
 const data=await asset('us-infantry'),material=new T.MeshStandardMaterial(),scene=new T.Scene();
 const avatars=new Map<string,T.Group>(),camera=new T.PerspectiveCamera();
 const controller=fieldBatches(scene,avatars);
 const stock=new T.BoxGeometry(.04,.04,.48);
 const soldiers=[0,1,2].map(i=>{
  const human=createHuman(data,'fr','foundry',material,'us-field');
  const wrapper=new T.Group();
  scene.add(wrapper);wrapper.add(human.group);wrapper.userData.human=human;
  wrapper.position.set(1+i,0,-12-i);wrapper.rotation.y=i*.55;
  avatars.set('actor'+i,wrapper);
  const details=createActorDetails(human.group);
  details.update(25,900,60);
  const proxy=human.group.userData.fieldProxy as T.SkinnedMesh;
  human.group.getObjectByName('lowerarm01.L')!.rotation.z=.22*i;
  const mount=human.group.userData.fieldWeaponMount as T.Group;
  const rifle=new T.Mesh(stock,material);
  mount.add(rifle);mount.visible=true;mount.position.set(.13,1.3,-.24);
  return {human,details,proxy,rifle};
 });
 const webgl={xr:{isPresenting:false}} as T.WebGLRenderer;
 const begin=()=>scene.onBeforeRender(webgl,scene,camera,stock,material,new T.Group());
 try{
  scene.updateMatrixWorld(true);
  for(const [row,{proxy}] of soldiers.entries()){
   const n=proxy.skeleton.bones.length;
   const palette=new Float32Array(n*12*3);
   writeFieldPalette(palette,row,proxy,new T.Matrix4());
   const {position,skinWeight,skinIndex}=proxy.geometry.attributes;
   const v=new T.Vector3(),expected=new T.Vector3();
   for(let i=0;i<position.count;i+=113){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    v.setScalar(0);
    for(let k=0;k<4;k++){
     const a=(row*n+skinIndex.getComponent(i,k))*12,w=skinWeight.getComponent(i,k);
     for(let j=0;j<3;j++){
      const p=a+j*4;
      v.setComponent(j,v.getComponent(j)+w*(x*palette[p]+y*palette[p+1]+z*palette[p+2]+palette[p+3]));
     }
    }
    proxy.getVertexPosition(i,expected).applyMatrix4(proxy.matrixWorld);
    assert.ok(v.distanceTo(expected)<.00001);
   }
  }
  controller.begin();begin();
  const mesh=scene.getObjectByName('field-formation') as T.Mesh<T.InstancedBufferGeometry>;
  assert.equal(mesh.geometry.instanceCount,3);
  assert.ok(mesh.visible&&soldiers.every(s=>!s.proxy.visible));
  assert.ok(mesh.customDepthMaterial&&mesh.customDistanceMaterial);
  const rifles=scene.getObjectByName('field-weapons') as T.InstancedMesh;
  assert.equal(rifles.count,3);
  const instance=new T.Matrix4();
  for(let i=0;i<3;i++){
   rifles.getMatrixAt(i,instance);
   const {rifle}=soldiers[i];
   assert.ok(!rifle.visible);
   assert.ok(instance.elements.every((x,k)=>Math.abs(x-rifle.matrixWorld.elements[k])<1e-5));
  }
  controller.end();
  assert.ok(!rifles.visible&&soldiers.every(s=>s.rifle.visible));
  assert.ok(!mesh.visible&&soldiers.every(s=>s.proxy.visible));
  scene.overrideMaterial=material;
  controller.begin();begin();assert.equal(mesh.visible,false);controller.end();
  scene.overrideMaterial=null;
  soldiers[0].details.update(25,900,60,true);
  controller.begin();begin();assert.equal(mesh.geometry.instanceCount,2);controller.end();
  assert.ok(!soldiers[0].proxy.visible);
  soldiers[1].human.group.visible=false;
  controller.begin();begin();
  assert.ok(!mesh.visible&&soldiers[2].proxy.visible);
 }finally{
  controller.end();controller.dispose();stock.dispose();
  for(const {human,details} of soldiers){details.dispose();human.dispose();}
  material.dispose();
 }
 assert.equal(scene.getObjectByName('field-formation'),undefined);
 assert.equal(scene.getObjectByName('field-weapons'),undefined);
});

test('self contacts separate nonadjacent folds across cells without tearing seams or pulling pinned cloth',()=>{
 const gap=.011;
 for(const x of [-.352,-.023,0,.021,.051,.352]){
  const rest=new Float32Array([-.04,0,0,.04,0,0]);
  const moving=clothSeparation(rest,new Float32Array([1,1]));
  const xyz=new Float64Array([x-.001,0,0,x+.001,0,0]),changed=new Uint8Array(2);
  assert.equal(moving(xyz,changed),1);
  assert.ok(Math.abs(xyz[3]-xyz[0]-gap)<1e-8);
  assert.ok(Math.abs(xyz[3]+xyz[0]-2*x)<1e-8);
  assert.deepEqual([...changed],[1,1]);
  const pinned=clothSeparation(rest,new Float32Array([0,1]));
  xyz.set([x,0,0,x,0,0]);
  assert.equal(pinned(xyz,changed),1);
  assert.equal(xyz[0],x);
  assert.ok(Math.abs(xyz[3]-x-gap)<1e-8);
  const seam=clothSeparation(new Float32Array([0,0,0,.005,0,0]),new Float32Array([1,1]));
  xyz.set([x,0,0,x,0,0]);
  assert.equal(seam(xyz,changed),0);
  assert.equal(xyz[0],xyz[3]);
  // A distant point can have the same linear hash as the first one.
  xyz.set([.001,0,0,.001+16*.022,-.022,0]);
  changed.fill(0);
  assert.equal(moving(xyz,changed),0);
  assert.deepEqual([...changed],[0,0]);
  xyz.set([x,0,0,x+.704,0,0]);
  assert.equal(moving(xyz,changed),0);
 }
});

test('forearm pronation shares wrist twist and keeps the grip and fingers fixed',()=>{
 const forearm=new T.Bone(),hand=new T.Bone(),finger=new T.Bone();
 forearm.name='lowerarm02.L';forearm.add(hand);hand.add(finger);
 hand.position.set(-.07,-.06,-.1);finger.position.set(.03,0,-.085);
 forearm.rotation.set(.1,.23,-.12);
 const bind=forearm.quaternion.clone(),roll=forearmRoll(hand)!;
 hand.quaternion.setFromAxisAngle(hand.position.clone().normalize(),1.1);
 hand.rotateX(.25);
 const before=finger.getWorldPosition(new T.Vector3()),orientation=finger.getWorldQuaternion(new T.Quaternion());
 roll.apply();
 assert.ok(forearm.quaternion.angleTo(bind)>.3);
 assert.ok(finger.getWorldPosition(new T.Vector3()).distanceTo(before)<1e-7);
 assert.ok(finger.getWorldQuaternion(new T.Quaternion()).angleTo(orientation)<1e-6);
 roll.reset();
 assert.ok(forearm.quaternion.angleTo(bind)<1e-6);
});

test('the cloth solver projects a real skinned contact independently of world rotation',()=>{
 const root=new T.Group(),bones=new Map<string,T.Bone>();
 for(const side of ['L','R']){
  const hip=new T.Bone(),knee=new T.Bone();
  hip.position.set(side==='L'?-.11:.11,.95,0);
  knee.position.set(0,-.43,0);
  root.add(hip);hip.add(knee);
  bones.set('upperleg01.'+side,hip);bones.set('lowerleg01.'+side,knee);
 }
 const point={index:0,x:.081,y:.82,z:-.079,weight:1};
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute([point.x,point.y,point.z],3));
 geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute([2,0,0,0],4));
 geometry.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0],4));
 const mesh=new T.SkinnedMesh(geometry,new T.MeshStandardMaterial());
 root.add(mesh);root.updateMatrixWorld(true);
 mesh.bind(new T.Skeleton([...bones.values()]));
 const project=thighContact(mesh,bones,[point]);
 const position=geometry.getAttribute('position');
 assert.equal(project(0),0);
 assert.equal(project(1),1);
 const corrected=new T.Vector3().fromBufferAttribute(position,0);
 assert.ok(corrected.z<-.09&&corrected.z>-.105);
 position.setXYZ(0,point.x,point.y,point.z);
 root.position.set(19,3,-14);root.rotation.y=1.27;
 assert.equal(project(1),1);
 assert.ok(new T.Vector3().fromBufferAttribute(position,0).distanceTo(corrected)<1e-5);
 mesh.skeleton.dispose();geometry.dispose();mesh.material.dispose();
});

test('both reflector and casing move with the lamp trunnions',async()=>{
 const {field}=await asset('searchlight-60');
 const pivot=field.getObjectByName('Tilting_drum')!;
 assert.equal(pivot.parent?.name,'Swivel_yoke');
 assert.ok(Math.abs(pivot.position.y-1.075)<1e-5);
 const names=new Set<string>();
 pivot.traverse(o=>{if(o instanceof T.Mesh)names.add(o.material.name);});
 assert.deepEqual(names,new Set(['Reflector','Field finish']));
});
