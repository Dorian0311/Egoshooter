import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {fieldBatches} from '../client/fieldBatch';
import {foundryEyes} from '../client/foundryFighter';
import {eyeData} from '../client/millEyes';

test('mill kit preserves individual transforms, silhouettes, injuries and hidden parts',()=>{
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(),avatars=new Map<string,T.Group>();
 const controller=fieldBatches(scene,avatars);
 const stock=new T.BoxGeometry(),material=new T.MeshStandardMaterial();
 const hairTemplate=new T.BoxGeometry().getAttribute('position');
 const crew=[0,1,2,3].map(i=>{
  const avatar=new T.Group(),rig=new T.Group(),head=new T.Group(),mount=new T.Group();
  scene.add(avatar);avatar.add(rig);rig.add(head,mount);
  avatar.position.set(i,0,-3);head.rotation.y=.27*i;
  const collar=new T.Mesh(new T.BoxGeometry(),material),hair=new T.Mesh(new T.BoxGeometry(),material);
  const rifle=new T.Mesh(stock,material);
  const eyes=foundryEyes([new T.Vector3(-.031,0,0),new T.Vector3(.031,0,0)],i%3);
  eyeData.get(eyes)!.sight.set(.38*i,-.41*i);
  eyeData.get(eyes)!.optics.set(.2*i,2+i*.1);
  rifle.castShadow=rifle.receiveShadow=true;
  if(i<3)hair.geometry.setAttribute('position',hairTemplate);
  head.add(hair,eyes);rig.add(collar);mount.add(rifle);
  mount.position.set(.03*i,1.3,-.24);
  rig.userData.millKit={hair,collar,eyes};
  rig.userData.fieldWeaponMount=mount;
  avatar.userData.target={injuries:{lost:0}};
  avatar.userData.human={group:rig};
  avatars.set(String(i),avatar);
  return {avatar,head,hair,collar,eyes,rifle};
 });
 const render=()=>{
  scene.updateMatrixWorld(true);
  controller.begin();
  scene.onBeforeRender({xr:{isPresenting:false}} as T.WebGLRenderer,scene,camera,stock,material,new T.Group());
 };
 const batch=(name:string)=>scene.getObjectByName(name) as T.InstancedMesh;
 try{
  render();
  assert.equal(batch('mill-collar').count,4);
  const hair=batch('mill-hair'),rifle=batch('field-weapons');
  assert.equal(hair.count,3);
  assert.ok(crew[3].hair.visible);
  assert.equal(rifle.count,4);
  assert.ok(rifle.castShadow&&rifle.receiveShadow);
  const matrix=new T.Matrix4();
  const eyes=batch('mill-eyes');
  assert.equal(eyes.count,4);
  assert.ok(eyes.receiveShadow&&!eyes.castShadow);
  assert.equal(eyes.geometry.index!.count,crew[0].eyes.geometry.index!.count);
  assert.equal((eyes.material as T.MeshStandardMaterial).defines.MILL_EYES,1);
  assert.equal((eyes.material as T.Material).onBeforeCompile,crew[0].eyes.material.onBeforeCompile);
  function checkEyes(i:number,actor:number){
   const original=crew[actor].eyes;
   const {sight,optics,iris}=eyeData.get(original)!;
   eyes.getMatrixAt(i,matrix);
   assert.deepEqual(matrix.elements,original.matrixWorld.elements.map(Math.fround));
   const attribute=eyes.geometry.getAttribute('eyeLook');
   assert.ok(attribute instanceof T.InstancedBufferAttribute);
   const look=new T.Vector4().fromBufferAttribute(attribute,i);
   const color=new T.Vector3().fromBufferAttribute(eyes.geometry.getAttribute('eyeIris'),i);
   assert.deepEqual(look.toArray(),[sight.x,sight.y,optics.x,optics.y].map(Math.fround));
   assert.deepEqual(color.toArray(),iris.toArray().map(Math.fround));
   assert.ok(!original.visible);
  }
  for(let i=0;i<4;i++)checkEyes(i,i);
  for(let i=0;i<3;i++){
   hair.getMatrixAt(i,matrix);
   assert.deepEqual(matrix.elements,crew[i].hair.matrixWorld.elements.map(Math.fround));
   rifle.getMatrixAt(i,matrix);
   assert.deepEqual(matrix.elements,crew[i].rifle.matrixWorld.elements.map(Math.fround));
  }
  controller.end();
  assert.ok(crew.every(c=>c.hair.visible&&c.collar.visible&&c.rifle.visible&&c.eyes.visible));
  crew[0].avatar.userData.target.injuries.lost=1;
  crew[0].hair.geometry.index!.array.fill(0);
  crew[3].collar.layers.disable(0);
  render();
  assert.equal(hair.count,2);
  assert.ok(hair.geometry.index!.array.some(index=>index!==0));
  assert.equal(batch('mill-collar').count,2);
  assert.ok(crew[0].hair.visible);
  controller.end();
  crew[1].head.visible=false;
  eyeData.get(crew[2].eyes)!.sight.set(-1.3,1.26);
  render();
  assert.equal(eyes.count,2);
  checkEyes(0,2);checkEyes(1,3);
  assert.ok(crew[0].eyes.visible&&crew[1].eyes.visible);
  assert.ok(!hair.visible&&crew[2].hair.visible);
  controller.end();
  crew[0].hair.geometry.dispose();
  assert.ok(!hair.parent);
 }finally{
  controller.end();controller.dispose();
  assert.ok(!scene.getObjectByName('mill-collar'));
  assert.ok(!scene.getObjectByName('mill-eyes'));
  for(const {eyes} of crew){eyes.geometry.dispose();eyes.material.dispose();}
  stock.dispose();material.dispose();
 }
});
