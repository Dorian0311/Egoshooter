import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createAbdominalEffect} from '../client/abdominalEffect';
import {attachClothMark,jacketSupport} from '../client/clothMark';

function fixture(seed=170){
 const effect=createAbdominalEffect(seed);
 const tear=effect.group.getObjectByName('jacket-tear') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;
 const folds=effect.group.getObjectByName('abdominal-folds') as T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>;
 const positions=folds.geometry.getAttribute('position') as T.BufferAttribute;
 return {...effect,tear,folds,positions};
}

function bounds(positions:T.BufferAttribute){
 const box=new T.Box3().setFromBufferAttribute(positions);
 assert.ok(Number.isFinite(box.min.lengthSq()+box.max.lengthSq()));
 return box;
}

test('seeded tear and connected folds use two opaque, dimensional meshes',t=>{
 const a=fixture(),b=fixture(),c=fixture(87231);
 t.after(()=>{a.dispose();b.dispose();c.dispose();});
 for(const f of [a,b,c]){
  assert.equal(f.group.children.length,2);
  assert.ok(!f.tear.material.transparent&&!f.folds.material.transparent);
  assert.ok(f.folds.material.clearcoat>.5);
  assert.ok(bounds(f.tear.geometry.getAttribute('position') as T.BufferAttribute).max.z>.025);
  f.group.position.y=1;
  f.update(1,1/60,0);
 }
 assert.deepEqual(a.positions.array,b.positions.array);
 assert.notDeepEqual(a.positions.array,c.positions.array);
 const uv=a.folds.geometry.getAttribute('uv'),normals=a.folds.geometry.getAttribute('normal');
 const point=new T.Vector3(),other=new T.Vector3();
 for(let i=0;i<uv.count;i++){
  assert.ok(Math.abs(point.fromBufferAttribute(normals,i).lengthSq()-1)<1e-5);
 }
 // Test the actual connected edges of both the tube and the thin
 // membrane. Consecutive storage locations may be on different sheets.
 const index=a.folds.geometry.index!;
 for(let i=0;i<index.count;i++){
  point.fromBufferAttribute(a.positions,index.getX(i));
  other.fromBufferAttribute(a.positions,index.getX(i%3===2?i-2:i+1));
  assert.ok(point.distanceTo(other)<.05,'adjacent surface rings must remain connected');
 }
});

test('the torn plies track a sloped jacket once per distinct profile, without spike triangles',t=>{
 const f=fixture();
 t.after(f.dispose);
 const {geometry:g,material}=f.tear;
 const uv=g.getAttribute('uv'),p=g.getAttribute('position') as T.BufferAttribute;
 assert.equal(uv.count,p.count);assert.ok(material.bumpMap&&material.bumpMap===material.roughnessMap);
 const rest=p.clone(),idx=g.index!,a=new T.Vector3(),b=new T.Vector3();
 let longest=0;
 for(let i=0;i<idx.count;i++){
  a.fromBufferAttribute(p,idx.getX(i));b.fromBufferAttribute(p,idx.getX(i%3===2?i-2:i+1));
  longest=Math.max(longest,a.distanceTo(b));
 }
 assert.ok(longest<.032,'overstretched torn edge '+longest);
 f.group.position.y=1;
 for(const slope of [-.24,.15]){
  const support=(x:number,y:number)=>x*slope-.28*y-.001;
  f.setSupport(support);
  for(const time of [.03,.09,.16,.28]){
   f.update(time,.016,0);
   const s=f.tear.scale.x;
   for(let i=0;i<p.count;i++){
    const expected=rest.getZ(i)*s+support(s*p.getX(i),s*p.getY(i));
    assert.ok(Math.abs(f.tear.position.z+s*p.getZ(i)-expected)<1e-6);
   }
  }
  const fitted=p.version;
  f.update(.48,.016,0);assert.equal(p.version,fitted);
 }
});

test('a staged release settles at 30 and 60 Hz and stops updating the buffers',t=>{
 const drops:number[]=[];
 for(const hz of [30,60]){
  const f=fixture();
  t.after(f.dispose);
  f.group.position.y=1;
  f.update(0,1/hz,0);
  assert.equal(f.folds.visible,false);
  let peak=0;
  for(let i=1;i<=hz*3;i++){
   f.update(i/hz,1/hz,0);
   if(i===Math.round(hz*.2))assert.ok(bounds(f.positions).max.z<.06);
   if(i===Math.round(hz*.4))assert.ok(bounds(f.positions).max.z>.065);
   if(i>hz*.4&&i<hz)peak=Math.max(peak,-bounds(f.positions).min.y);
  }
  const drop=-bounds(f.positions).min.y;
  assert.ok(drop>.17&&drop<.25&&peak>drop+.004);
  drops.push(drop);
  const version=f.positions.version;
  for(let i=1;i<=hz;i++)f.update(3+i/hz,1/hz,0);
  assert.equal(f.positions.version,version);
 }
 assert.ok(Math.abs(drops[0]-drops[1])<.01);
});

test('a sleeping effect follows a rotating parent, respects a raised floor and settles on the torso',t=>{
 const f=fixture(),anchor=new T.Group();
 t.after(f.dispose);
 anchor.add(f.group);
 const floor=1.4;
 anchor.position.y=floor+1;
 for(let i=0;i<=180;i++)f.update(i/60,1/60,floor);
 const version=f.positions.version,point=new T.Vector3();
 for(let i=1;i<=120;i++){
  const turn=T.MathUtils.smoothstep(i,4,22);
  anchor.position.y=floor+T.MathUtils.lerp(1,.08,T.MathUtils.smoothstep(i,0,14));
  anchor.rotation.x=-turn*Math.PI/2;
  f.update(3+i/60,1/60,floor);
  for(let j=0;j<f.positions.count;j++){
   point.fromBufferAttribute(f.positions,j);
   assert.ok(point.lengthSq()<.30**2);
   assert.ok(point.applyMatrix4(f.group.matrixWorld).y>=floor-1e-6);
  }
 }
 assert.ok(f.positions.version>version);
 const box=bounds(f.positions);
 assert.ok(box.max.z>.057&&box.max.z<.12&&box.min.y>-.165);
});

test('a late frame settles onto the actual sloping jacket at the hit offset',t=>{
 const f=fixture(),root=new T.Group();
 t.after(f.dispose);
 const jacket=new T.PlaneGeometry(.53,.69,40,44);
 const mesh=new T.Mesh(jacket,new T.MeshStandardMaterial());root.add(mesh);
 t.after(()=>{jacket.dispose();mesh.material.dispose();});
 const points=jacket.attributes.position;
 for(let i=0;i<points.count;i++){
  const x=points.getX(i),y=points.getY(i);
  points.setXYZ(i,x,y+1.04,-.144-.22*x+.12*y+2.35*x*x);
 }
 const hit={x:.031,y:1.04,part:'body',side:-1} as const;
 const anchor=attachClothMark(root,hit,true);
 assert.ok(anchor);
 const support=jacketSupport(anchor,hit.x,hit.y);
 assert.ok(Math.abs(support(0,0)+.001)<.0003);
 assert.ok(support(.15,-.08)<-.03&&support(.15,-.08)<support(-.15,-.08));
 f.group.rotation.x=-Math.PI*.5;f.group.position.y=.35;
 f.setSupport(support);
 f.update(1.2,0,0);
 const p=new T.Vector3();
 let resting=0,under=0;
 for(let i=0;i<f.positions.count;i++){
  p.fromBufferAttribute(f.positions,i);
  if(Math.abs(p.x)<.082&&p.y>-.063)continue;
  const d=p.z-support(p.x,p.y);
  if(d<.003&&d>-.003)resting++;
  if(d<-.006)under++;
 }
 assert.ok(resting>28,'the outer folds should make contact with the jacket');
 assert.equal(under,0);
 assert.equal(f.folds.material.bumpMap,f.folds.material.roughnessMap);
 assert.ok(f.folds.material.bumpMap instanceof T.DataTexture);
});

test('shared surface detail survives the first disposal and is released exactly once',()=>{
 const a=fixture(),b=fixture(42);
 const scene=new T.Scene();scene.add(a.group,b.group);
 let releases=0,materials=0;
 const map=a.folds.material.map!;
 assert.equal(map,b.folds.material.map);
 assert.equal(a.folds.material,b.folds.material);
 assert.notEqual(a.folds.geometry.index!.array,b.folds.geometry.index!.array);
 assert.notEqual(a.positions.array,b.positions.array);
 a.folds.material.addEventListener('dispose',()=>materials++);
 map.addEventListener('dispose',()=>releases++);
 a.dispose();a.dispose();
 assert.equal(releases,0);
 assert.equal(materials,0);
 b.update(.35,1/60,-1);
 assert.ok(b.positions.version>0);
 b.dispose();b.dispose();
 assert.equal(releases,1);
 assert.equal(materials,1);
 assert.equal(scene.children.length,0);
});

test('a repeated seed preserves both windings after another mesh changed its own indices',()=>{
 for(const seed of [0,1302]){
  const first=fixture(seed),before=first.folds.geometry.index!.array.slice();
  first.folds.geometry.index!.array.fill(0);
  first.dispose();
  const next=fixture(seed);
  try{
   assert.deepEqual(next.folds.geometry.index!.array,before);
   const g=next.tear.geometry,p=g.attributes.position;
   assert.equal(g.attributes.color.count,p.count);
   assert.equal(g.attributes.uv.count,p.count);
   for(const i of g.index!.array)assert.ok(i<p.count);
  }finally{next.dispose();}
 }
});
