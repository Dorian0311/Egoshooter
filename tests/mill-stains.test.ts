import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createMillStain,createFabricBleed,prepareMillFabric} from '../client/millStains';
import {attachClothMark} from '../client/clothMark';

type Stain=ReturnType<typeof createMillStain>;
const patch=(stain:Stain)=>stain.group.children[0] as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;

test('prepared front selects the same corners as a fresh projection and forgets a changed surface',t=>{
 const root=new T.Group(),g=new T.PlaneGeometry(.76,.71,37,29).translate(0,1.14,-.121);
 const material=new T.MeshBasicMaterial(),mesh=new T.Mesh(g,material);
 root.add(mesh);
 const keep=createMillStain(8,'scatter');
 t.after(()=>{keep.dispose();g.dispose();material.dispose();});
 const print=(x:number)=>{
  const mark=attachClothMark(root,{part:'body',x,y:1.04,side:-1},true);
  assert.ok(mark&&mark.fabric===mesh);
  const layer=createFabricBleed(mark.fabric,x,1.04);
  assert.ok(layer);
  try{
   const dye=root.getObjectByName('soaked-fabric');
   assert.ok(dye instanceof T.Mesh);
   const patch=dye.geometry as T.BufferGeometry,ids=patch.index!;
   const out:number[]=[];
   for(let i=0;i<Math.min(ids.count,patch.drawRange.count);i++){
    const j=ids.getX(i);
    for(const attr of Object.values(patch.attributes))
     for(let k=0;k<attr.itemSize;k++)out.push(attr.getComponent(j,k));
   }
   return Float32Array.from(out);
  }finally{layer.dispose();}
 };
 const offsets=[-.064,-.039,0,.027,.064],before=offsets.map(print);
 const profile=prepareMillFabric(root,true);
 assert.ok(profile);
 for(const [i,x] of offsets.entries())assert.deepEqual(print(x),before[i]);
 const distance=profile(-.035,0);
 const points=g.getAttribute('position');
 for(let i=0;i<points.count;i++)if(points.getX(i)>.02)points.setZ(i,-.144);
 points.needsUpdate=true;
 const later=prepareMillFabric(root,true);
 assert.ok(later&&later(-.035,0)>distance+.01);
 assert.notDeepEqual(print(.064),before.at(-1));
 g.setDrawRange(0,0);
 assert.equal(attachClothMark(root,{part:'body',x:0,y:1.04,side:-1},true),undefined);
 assert.equal(createFabricBleed(mesh,.017,1.04),undefined);
});

test('every mark is one curved, outward-facing mesh with a raised fabric rim',t=>{
 const limits={bullet:[.11,.14],scatter:[.16,.16],slash:[.07,.19],tear:[.18,.16]};
 const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
 for(const kind of ['bullet','scatter','slash','tear'] as const){
  const geometries=new Set<T.BufferGeometry>();
  for(let seed=0;seed<13;seed++){
   const stain=createMillStain(seed,kind);t.after(stain.dispose);
   assert.equal(stain.group.children.length,1);
   const mesh=patch(stain),g=mesh.geometry;
   assert.equal(mesh.material.transparent,false);
   assert.ok(g.index&&g.index.count<=3000);
   if(geometries.has(g))continue;
   geometries.add(g);
   g.computeBoundingBox();
   const box=g.boundingBox!,size=box.getSize(new T.Vector3());
   assert.ok(size.x<=limits[kind][0]&&size.y<=limits[kind][1]);
   assert.ok(box.min.z<0&&box.max.z>.003);
   const p=g.getAttribute('position');
   for(let i=0;i<g.index.count;i+=3){
    a.fromBufferAttribute(p,g.index.getX(i));
    b.fromBufferAttribute(p,g.index.getX(i+1));
    c.fromBufferAttribute(p,g.index.getX(i+2));
    assert.ok(b.sub(a).cross(c.sub(a)).z>0,`${kind} has a reversed face at ${i/3}`);
   }
  }
  assert.equal(geometries.size,4);
 }
});

test('thread coverage grows, then pigment darkens independently of the joint transform',t=>{
 const a=createMillStain(438,'bullet'),b=createMillStain(438,'bullet');
 t.after(a.dispose);t.after(b.dispose);
 const mark=patch(a),copy=patch(b),fresh=mark.material;
 assert.ok(fresh.map instanceof T.DataTexture);
 const texels=fresh.map.image.data as Uint8Array;
 function covered(cutoff:number){
  let count=0;
  for(let i=3;i<texels.length;i+=4)if(texels[i]>cutoff*255)count++;
  return count;
 }
 assert.equal(mark.geometry,copy.geometry);
 assert.equal(fresh,copy.material);
 const position=mark.geometry.getAttribute('position') as T.BufferAttribute;
 const version=position.version;
 a.group.position.set(1,2,3);a.group.scale.set(.6,.9,1);
 a.group.rotation.x=.8;a.group.updateMatrix();
 const anchor=a.group.matrix.clone();
 a.update(3);
 const wet=mark.material;
 assert.ok(covered(wet.alphaTest)>1.3*covered(fresh.alphaTest));
 assert.ok(wet.color.r<fresh.color.r);
 a.update(45);
 const dry=mark.material;
 assert.ok(dry.roughness>wet.roughness&&dry.color.r<wet.color.r*.35);
 assert.equal(copy.material,fresh);
 assert.equal(dry.map,fresh.map);
 a.update(600);
 assert.equal(mark.material,dry);
 assert.equal(position.version,version);
 a.group.updateMatrix();
 assert.ok(a.group.matrix.equals(anchor));
 a.update(0);
 assert.equal(mark.material,fresh);
});

test('shared fabric resources remain in use until the final mark is removed',()=>{
 const a=createMillStain(81,'slash'),b=createMillStain(90,'tear');
 const scene=new T.Scene();scene.add(a.group,b.group);
 const texture=patch(a).material.map!;
 let freed=0;
 texture.addEventListener('dispose',()=>freed++);
 assert.equal(texture,patch(b).material.map);
 a.dispose();a.dispose();
 assert.equal(freed,0);
 b.update(4);
 b.dispose();b.dispose();
 assert.equal(freed,1);
 assert.equal(scene.children.length,0);
});
