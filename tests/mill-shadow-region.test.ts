import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {millShadowRegion} from '../client/millShadowRegion';
import {setReceiverShadowScissor} from '../client/receiverShadowFrustum';

function fixture(){
 const cache=millShadowRegion(),scene=new T.Scene(),camera=new T.PerspectiveCamera();
 const sun=new T.DirectionalLight();
 sun.position.set(-70,80,55);scene.add(sun,sun.target);
 const span=120,size=6144;
 Object.assign(sun.shadow.camera,{left:-60,right:60,top:60,bottom:-60,near:1,far:300});
 sun.shadow.camera.updateProjectionMatrix();
 function frame(){
  scene.updateMatrixWorld(true);sun.shadow.updateMatrices(sun);
  const frustum=sun.shadow.getFrustum();
  const region=cache.update(scene,camera,frustum,sun.shadow.matrix,span,size);
  const rect=new T.Vector4();
  setReceiverShadowScissor(rect,frustum,region,size,size,span);
  return {rect,contains(x:number,y:number,z:number){
   const p=new T.Vector3(x,y,z),q=p.clone().applyMatrix4(sun.shadow.matrix);
   assert.ok(region.containsPoint(p));
   assert.ok(rect.x<=q.x*size&&rect.x+rect.z>=q.x*size&&rect.y<=q.y*size&&rect.y+rect.w>=q.y*size);
  }};
 }
 const mesh=new T.Mesh(new T.BoxGeometry(1,2,1),new T.MeshStandardMaterial());
 mesh.castShadow=true;scene.add(mesh);
 return {frame,mesh,sun,scene,size,cache};
}

test('unclipped actors include both eyelid positions and their previous joint pose',()=>{
 const {frame,mesh,scene,cache,size}=fixture();
 const shape=new T.BufferGeometry();
 shape.setAttribute('position',new T.Float32BufferAttribute([0,0,0,0,1,0,0,0,1],3));
 shape.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
 shape.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(12),4));
 shape.morphTargetsRelative=true;
 shape.morphAttributes.position=[new T.Float32BufferAttribute([3,0,0,0,0,0,0,0,0],3)];
 const face=new T.SkinnedMesh(shape,mesh.material),joint=new T.Bone();
 face.frustumCulled=false;face.castShadow=true;
 face.add(joint);face.bind(new T.Skeleton([joint]));scene.add(face);
 frame();
 const blink=frame();blink.contains(0,0,0);blink.contains(3,0,0);
 assert.ok(blink.rect.z<size/5&&cache.valid);
 joint.position.x=9;face.morphTargetInfluences![0]=.8;
 const moved=frame();moved.contains(0,0,0);moved.contains(12,0,0);
 assert.ok(moved.rect.z<size/2);
 face.morphTargetInfluences![0]=1.25;
 assert.equal(frame().rect.z,size);assert.equal(cache.valid,false);
});

test('light-space refresh covers both silhouettes on motion, hiding and removal',()=>{
 const {frame,mesh,scene,cache,size,sun}=fixture();
 assert.equal(frame().rect.z,size);
 assert.ok(frame().rect.z<10);
 mesh.position.set(13,1,7);mesh.rotation.y=.73;
 const moved=frame();
 moved.contains(0,0,0);moved.contains(13,1,7);
 assert.ok(moved.rect.z<size/2);
 mesh.visible=false;frame().contains(13,1,7);
 assert.ok(frame().rect.z<10);
 mesh.visible=true;frame().contains(13,1,7);
 mesh.material.visible=false;frame().contains(13,1,7);
 mesh.material.visible=true;frame().contains(13,1,7);
 scene.remove(mesh);frame().contains(13,1,7);
 assert.ok(frame().rect.z<10);
 cache.reset();assert.equal(frame().rect.z,size);
 sun.position.x+=1;assert.equal(frame().rect.w,size);
});

test('moving an instance, a change of joint pose and changed indices invalidate the correct surfaces',()=>{
 const {frame,mesh,scene,size}=fixture();
 const door=new T.InstancedMesh(mesh.geometry,mesh.material,2);
 door.castShadow=true;scene.add(door);
 door.setMatrixAt(0,new T.Matrix4().makeTranslation(-7,1,6));
 door.setMatrixAt(1,new T.Matrix4().makeTranslation(15,1,6));
 frame();assert.ok(frame().rect.z<10);
 door.setMatrixAt(0,new T.Matrix4().makeTranslation(-11,1,6));
 door.instanceMatrix.needsUpdate=true;
 const shift=frame();
 shift.contains(-7,1,6);shift.contains(-11,1,6);shift.contains(15,1,6);
 mesh.geometry.index!.needsUpdate=true;
 frame().contains(0,0,0);
 const actor=new T.SkinnedMesh(mesh.geometry,mesh.material);
 actor.castShadow=true;actor.position.set(5,0,5);
 actor.boundingSphere=new T.Sphere(new T.Vector3(0,1,0),3.5);
 scene.add(actor);frame();
 const next=frame();
 next.contains(5,1,5);next.contains(7,2,5);
 assert.ok(next.rect.z<.1*size&&next.rect.w<.1*size);
 actor.frustumCulled=false;
 assert.equal(frame().rect.z,size);
 scene.remove(actor);assert.equal(frame().rect.w,size);
 assert.ok(frame().rect.z<10);
});

test('custom instancing remains conservative on every frame and invalidates on removal',()=>{
 const {frame,mesh,scene,size}=fixture();
 const driven=new T.InstancedBufferGeometry();
 driven.setAttribute('position',mesh.geometry.getAttribute('position'));
 const proxy=new T.Mesh(driven,mesh.material);
 proxy.castShadow=true;scene.add(proxy);
 for(let i=0;i<4;i++)assert.equal(frame().rect.w,size);
 scene.remove(proxy);
 assert.equal(frame().rect.z,size);
 assert.ok(frame().rect.z<10);
});

test('instance replacement and changes to either draw count refresh old coverage',()=>{
 const {frame,mesh,scene}=fixture();
 const gate=new T.InstancedMesh(mesh.geometry.clone(),mesh.material,2);
 gate.castShadow=true;scene.add(gate);
 gate.setMatrixAt(1,new T.Matrix4().makeTranslation(17,0,9));
 frame();assert.ok(frame().rect.z<10);
 gate.geometry.setDrawRange(0,12);
 frame().contains(17,0,9);
 assert.ok(frame().rect.z<10);
 gate.instanceMatrix=new T.InstancedBufferAttribute(gate.instanceMatrix.array.slice(),16);
 gate.setMatrixAt(1,new T.Matrix4().makeTranslation(-7,1,1));
 const changed=frame();changed.contains(17,0,9);changed.contains(-7,1,1);
 gate.count=1;
 frame().contains(-7,1,1);
});

test('static grouped walls are reused until a range, face or material changes',()=>{
 const {scene,mesh,frame,cache}=fixture();
 const materials=[mesh.material.clone(),mesh.material.clone()];
 const geometry=mesh.geometry.clone();
 geometry.clearGroups();geometry.addGroup(0,18,0);geometry.addGroup(18,18,1);
 const wall=new T.Mesh(geometry,materials);
 wall.position.x=14;wall.castShadow=true;scene.add(wall);
 frame();assert.ok(cache.fixed.has(wall));
 assert.ok(frame().rect.z<10);
 for(const change of [
  ()=>{materials[1].visible=false;},
  ()=>{geometry.groups[0].count=12;},
  ()=>{geometry.groups[1].materialIndex=0;},
  ()=>{materials[0].shadowSide=T.DoubleSide;},
  ()=>{materials[1]=mesh.material.clone();},
 ]){
  change();frame().contains(14,0,0);
  assert.ok(!cache.fixed.has(wall));
  assert.ok(frame().rect.z<10);
 }
 materials[1].alphaTest=.5;
 frame().contains(14,0,0);frame().contains(14,0,0);
});

test('fixed geometry is evicted before a transform can leave a stale shadow',()=>{
 const {frame,mesh,scene,cache}=fixture();
 frame();assert.ok(cache.fixed.has(mesh));
 const epoch=cache.revision;
 frame();assert.equal(cache.revision,epoch);
 mesh.position.z+=.5;
 frame();assert.ok(!cache.fixed.has(mesh));assert.ok(cache.revision>epoch);
 frame();assert.ok(!cache.fixed.has(mesh));
 scene.remove(mesh);frame();scene.add(mesh);frame();
 assert.ok(cache.fixed.has(mesh));
 mesh.geometry.index!.needsUpdate=true;
 frame();assert.ok(!cache.fixed.has(mesh));
 cache.reset();assert.equal(cache.fixed.size,0);
});
