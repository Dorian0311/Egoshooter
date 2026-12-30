import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {primeHallDepth,skyAfterHallDepth} from '../client/foundryDepth';
import {freezeStaticTransforms} from '../client/staticTransforms';
import {SMAABlendShader,SMAAEdgesShader,SMAAWeightsShader} from 'three/examples/jsm/shaders/SMAAShader.js';
import {centreSmaa} from '../client/centreSmaa';
import {WebGLRenderLists} from 'three/src/renderers/webgl/WebGLRenderLists.js';
import {WorldRenderPass} from '../client/worldRenderPass';

test('outdoor sky uses opaque depth but still precedes every colour-dependent draw',()=>{
 const lists=new WebGLRenderLists({} as ConstructorParameters<typeof WebGLRenderLists>[0]);
 const list=lists.get(new T.Scene(),0),original=list.unshift;
 const mesh=new T.Mesh(),stone=new T.MeshStandardMaterial(),decal=new T.MeshBasicMaterial({depthWrite:false});
 const sky=new T.ShaderMaterial({name:'BackgroundCubeMaterial',depthWrite:false,depthTest:false});
 list.init();
 for(const m of [stone,stone,decal,stone])list.push(mesh,mesh.geometry,m,0,0,null);
 const restore=skyAfterHallDepth(list,false);
 list.unshift(mesh,mesh.geometry,sky,0,0,null);
 assert.deepEqual(list.opaque.map(i=>i.material),[stone,stone,sky,decal,stone]);
 assert.equal(sky.depthTest,true);
 restore();
 assert.equal(sky.depthTest,false);assert.equal(list.unshift,original);
});

test('only the sky cube follows the depth pass and renderer state is restored on failure',()=>{
 const scene=new T.Scene(),camera=new T.Camera(),pass=new WorldRenderPass(scene,camera);
 const target=new T.WebGLRenderTarget();
 scene.background=new T.Texture();
 pass.hallDepth=true;
 const lists=new WebGLRenderLists({} as ConstructorParameters<typeof WebGLRenderLists>[0]);
 const list=lists.get(scene,0),unshift=list.unshift;
 const depth=new T.MeshBasicMaterial({name:'mill-depth',colorWrite:false});
 const colour=new T.MeshBasicMaterial();
 const sky=new T.ShaderMaterial({name:'BackgroundCubeMaterial',depthWrite:false,depthTest:false});
 const mesh=new T.Mesh(new T.BoxGeometry(),colour);
 const renderer={
  xr:{isPresenting:false},sortObjects:true,capabilities:{reverseDepthBuffer:false},renderLists:lists,
  autoClear:true,autoClearColor:true,setRenderTarget(){},clear(){},
  render(){
   list.init();
   for(const material of [depth,depth,colour])list.push(mesh,mesh.geometry,material,0,0,null);
   list.unshift(mesh,mesh.geometry,sky,0,0,null);
   assert.deepEqual(list.opaque.map(i=>i.material),[depth,depth,sky,colour]);
   assert.equal(sky.depthTest,true);
   throw Error('interrupted sky');
  }
 };
 assert.throws(()=>pass.render(renderer as unknown as T.WebGLRenderer,target,target,0,false),/interrupted sky/);
 assert.equal(sky.depthTest,false);
 assert.equal(list.unshift,unshift);
 assert.equal(renderer.autoClearColor,true);
 lists.dispose();target.dispose();mesh.geometry.dispose();depth.dispose();colour.dispose();sky.dispose();
});

test('only centre taps switch to pixel reads and all four SMAA searches stay bilinear',()=>{
 const pass={
  weightsRT:new T.WebGLRenderTarget(3840,2160),
  materialEdges:new T.ShaderMaterial({fragmentShader:SMAAEdgesShader.fragmentShader}),
  materialWeights:new T.ShaderMaterial({fragmentShader:SMAAWeightsShader.fragmentShader}),
  materialBlend:new T.ShaderMaterial({fragmentShader:SMAABlendShader.fragmentShader}),
 };
 assert.equal(centreSmaa(pass),true);
 assert.equal(pass.weightsRT.texture.magFilter,T.NearestFilter);
 const edges=pass.materialEdges.fragmentShader;
 assert.equal(edges.match(/texelFetch\(colorTex/g)?.length,7);
 assert.equal(edges.match(/clamp\(p\+ivec2/g)?.length,6);
 assert.ok(edges.includes('ivec2(-2,0)')&&edges.includes('ivec2(0,2)'));
 const weights=pass.materialWeights.fragmentShader;
 assert.ok(weights.includes('if(e.r+e.g==0.)discard;'));
 const blend=pass.materialBlend.fragmentShader;
 assert.equal(blend.match(/texelFetch\(blendTex/g)?.length,3);
 assert.equal(blend.match(/texelFetch\(colorTex/g)?.length,2);
 assert.ok(blend.includes('clamp(pixel+ivec2(sign(offset)),ivec2(0),last)'));
 assert.ok(blend.includes('mix(C, Cop, s)'));
 pass.materialBlend.dispose();
 assert.equal(weights.match(/texelFetch\(edgesTex/g)?.length,1);
 assert.equal(weights.match(/texture2D\( edgesTex, texcoord, 0.0 \).rg/g)?.length,4);
 pass.materialEdges.dispose();pass.materialWeights.dispose();pass.weightsRT.dispose();
});

test('mill depth welds exact duplicates only and separates casters from noncasters',()=>{
 const hall=new T.Group();
 const a=new T.BoxGeometry(),b=a.toNonIndexed(),c=a.clone();
 // Keep a one-ULP difference across two copies of the same mesh.
 const pos=c.getAttribute('position');
 pos.setX(0,pos.getX(0)+2**-23);
 const meshes=[a,b,c,a,b].map((geometry,i)=>{
  const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial());
  mesh.castShadow=i<3;
  hall.add(mesh);freezeStaticTransforms(mesh);
  return mesh;
 });
 const release=primeHallDepth(hall);
 const proxy=hall.children.slice(meshes.length) as T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>[];
 assert.equal(proxy.length,2);
 assert.ok(meshes.every(m=>!m.castShadow));
 function triangles(geometry:T.BufferGeometry){
  const vertices=geometry.getAttribute('position'),index=geometry.index;
  return Array.from({length:index?.count??vertices.count},(_,i)=>
   new T.Vector3().fromBufferAttribute(vertices,index?index.getX(i):i).toArray());
 }
 let disposed=0;
 for(const p of proxy){
  const expected=(p.castShadow?[a,b,c]:[a,b]).flatMap(triangles);
  assert.deepEqual(triangles(p.geometry),expected);
  assert.equal(p.geometry.getAttribute('position').count,p.castShadow?9:8);
  assert.equal(p.material.colorWrite,false);
  p.geometry.addEventListener('dispose',()=>disposed++);
 }
 release();
 assert.equal(disposed,2);
 assert.deepEqual(hall.children,meshes);
 assert.deepEqual(meshes.map(m=>m.castShadow),[true,true,true,false,false]);
 for(const m of meshes)m.material.dispose();
 for(const g of [a,b,c])g.dispose();
});

test('hall depth matches the static surfaces and excludes cutouts and moving pieces',()=>{
 const hall=new T.Group();
 hall.rotation.y=.72;
 const solid=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
 solid.position.set(1,2,-3);
 solid.rotation.x=.1;
 const movable=new T.Mesh(solid.geometry,solid.material);
 hall.add(solid,movable);
 for(const options of [{alphaTest:.1},{transparent:true},{depthWrite:false},{polygonOffset:true},{side:T.DoubleSide}]){
  const panel=new T.Mesh(solid.geometry,new T.MeshStandardMaterial(options));
  hall.add(panel);
  freezeStaticTransforms(panel);
 }
 freezeStaticTransforms(solid);
 const release=primeHallDepth(hall);
 const depth=solid.children[0] as T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>;
 assert.equal(depth.geometry,solid.geometry);
 assert.equal(depth.material.colorWrite,false);
 assert.equal(depth.material.depthWrite,true);
 assert.equal(depth.castShadow,false);
 assert.ok(depth.renderOrder<solid.renderOrder);
 for(const sibling of hall.children.slice(1))assert.equal(sibling.children.length,0);
 for(const yaw of [.72,.47]){
  hall.rotation.y=yaw;
  hall.updateMatrixWorld();
  assert.ok(depth.matrixWorld.equals(solid.matrixWorld));
 }
 let disposed=0;
 solid.geometry.addEventListener('dispose',()=>disposed++);
 release();
 assert.equal(solid.children.length,0);
 assert.equal(disposed,0);
});
