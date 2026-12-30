import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {insertScalar,millSurfaces,singleSurfaceRead,singleColourRead} from '../client/millSurfaces';

test('packed hall textures preserve all normal bytes and every roughness level',()=>{
 const normal=Uint8ClampedArray.from({length:256*4},(_,i)=>(i*73+19)%256);
 const roughness=Uint8ClampedArray.from(normal,(_,i)=>i%4===1?Math.floor(i/4):11);
 const before=normal.slice();
 insertScalar(normal,roughness,1);
 for(let i=0;i<256;i++){
  const p=i*4;
  assert.deepEqual(normal.subarray(p,p+3),before.subarray(p,p+3));
  assert.equal(normal[p+3],i);
 }
 assert.throws(()=>insertScalar(normal,roughness.subarray(4),1));
 insertScalar(normal,before,0);
 for(let i=0;i<256;i++)assert.equal(normal[i*4+3],before[i*4]);
});

test('packed occlusion stays linear, leaves opacity alone and retains ambient and specular shading',()=>{
 const shader=singleColourRead(T.ShaderLib.standard.fragmentShader);
 assert.ok(shader.includes('sampledDiffuseColor.a - 1.0'));
 assert.ok(shader.includes('diffuseColor.rgb *= sampledDiffuseColor.rgb;'));
 assert.ok(shader.includes('computeSpecularOcclusion('));
 assert.ok(shader.includes('reflectedLight.indirectDiffuse *= ambientOcclusion;'));
 assert.ok(!shader.includes('texture2D( aoMap,'));
});

test('one material lookup precedes wear and preserves normal mapping in the Three shader',()=>{
 const shader=singleSurfaceRead(T.ShaderLib.standard.fragmentShader.replace('#include <roughnessmap_fragment>',
  '#include <roughnessmap_fragment>\nroughnessFactor *= wear;'));
 assert.equal(shader.match(/texture2D\( normalMap,/g)?.length,1);
 assert.ok(shader.includes('vec3 mapN = millNormalRoughness.xyz'));
 assert.ok(shader.indexOf('roughness*millNormalRoughness.a')<shader.indexOf('roughnessFactor *= wear'));
 assert.ok(shader.includes('mapN.xy *= normalScale;'));
});

test('mismatched UV transforms retain both original samplers',()=>{
 const group=new T.Group(),normal=new T.Texture(),rough=new T.Texture();
 rough.repeat.set(2,1);
 const material=new T.MeshStandardMaterial({normalMap:normal,roughnessMap:rough});
 const hook=material.onBeforeCompile;
 group.add(new T.Mesh(new T.BoxGeometry(),material));
 const surfaces=millSurfaces(group);
 surfaces.update();
 assert.equal(material.onBeforeCompile,hook);
 assert.equal(material.normalMap,normal);
 assert.equal(material.roughnessMap,rough);
 surfaces.dispose();
});
