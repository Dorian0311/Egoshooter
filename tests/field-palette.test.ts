import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {fieldBatches,writeFieldPalette} from '../client/fieldBatch';
import {foundryCasterMaterials} from '../client/foundryCasterMaterials';

test('different field rigs share one upload, with matching colour and depth rows on regrouping',()=>{
 const scene=new T.Scene(),camera=new T.PerspectiveCamera();
 const groups=new Map<string,T.Group>(),controller=fieldBatches(scene,groups);
 const material=new T.MeshStandardMaterial(),sources=[new T.BoxGeometry(),new T.BoxGeometry()];
 const actors=[0,0,1,1].map((kind,i)=>{
  const group=new T.Group(),bones=Array.from({length:kind?3:1},()=>new T.Bone());
  const proxy=new T.SkinnedMesh(sources[kind],material);
  proxy.bind(new T.Skeleton(bones),new T.Matrix4());
  bones.forEach((b,j)=>{b.position.set(i*10+j,1,2);b.updateMatrixWorld();});
  group.add(proxy);group.userData.human={group};
  Object.assign(group.userData,{fieldUniform:true,fieldDistant:true,fieldProxy:proxy});
  groups.set(String(i),group);scene.add(group);
  return proxy;
 });
 const webgl={xr:{isPresenting:false}} as T.WebGLRenderer;
 function draw(){
  controller.begin();
  scene.onBeforeRender(webgl,scene,camera,sources[0],material,new T.Group());
  return scene.children.filter(m=>m.visible&&m.name==='field-formation') as T.Mesh<T.InstancedBufferGeometry,T.MeshStandardMaterial>[];
 }
 function uniforms(m:T.Material){
  const shader={uniforms:{},vertexShader:'#include <skinning_pars_vertex>'} as Parameters<T.Material['onBeforeCompile']>[0];
  m.onBeforeCompile(shader,webgl);
  assert.match(shader.vertexShader,/fieldBaseRow\+gl_InstanceID/);
  return {texture:shader.uniforms.fieldPalette.value as T.DataTexture,start:shader.uniforms.fieldBaseRow.value as number};
 }
 try{
  const first=draw();
  assert.equal(first.length,2);
  const a=uniforms(first[0].material),b=uniforms(first[1].material);
  assert.equal(a.texture,b.texture);
  assert.equal(a.texture.version,1);
  assert.equal(a.texture.image.width,9);
  assert.deepEqual([a.start,b.start],[0,2]);
  for(const [i,mesh] of first.entries()){
   assert.deepEqual(uniforms(mesh.customDepthMaterial!),i?b:a);
   assert.deepEqual(uniforms(mesh.customDistanceMaterial!),i?b:a);
  }
  function checkRow(index:number,row:number){
   const actor=actors[index],expected=new Float32Array(actor.skeleton.bones.length*12);
   writeFieldPalette(expected,0,actor,new T.Matrix4());
   const floats=a.texture.image.data as unknown as Float32Array;
   assert.deepEqual(floats.slice(row*36,row*36+expected.length),expected);
  }
  actors.forEach((_,i)=>checkRow(i,i));
  controller.end();
  actors[0].visible=false;
  const second=draw();
  assert.equal(second.length,1);assert.ok(actors[1].visible);
  assert.equal(uniforms(second[0].material).start,0);
  assert.equal(a.texture.version,2);
  checkRow(2,0);checkRow(3,1);
 }finally{
  controller.end();controller.dispose();
  for(const actor of actors)actor.skeleton.dispose();
  for(const source of sources)source.dispose();
  material.dispose();
 }
});

test('depth materials are reused only for matching face morph layouts',()=>{
 const group=new T.Group(),pool=foundryCasterMaterials(),material=new T.MeshStandardMaterial();
 const skins=[0,1,1,2].map(n=>{
  const geometry=new T.BoxGeometry();
  if(n)geometry.morphAttributes.position=Array.from({length:n},()=>geometry.attributes.position.clone());
  const obj=new T.SkinnedMesh(geometry,material);
  obj.castShadow=true;group.add(obj);return obj;
 });
 const release=pool.registerCasters(group);
 const [body,left,right,other]=skins.map(m=>m.customDepthMaterial);
 assert.ok(left&&right&&other&&body);
 assert.equal(left,right);assert.notEqual(left,body);assert.notEqual(left,other);
 release();assert.ok(skins.every(m=>!m.customDepthMaterial));
 pool.dispose();material.dispose();
 for(const skin of skins)skin.geometry.dispose();
});
