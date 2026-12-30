import * as T from 'three';

// Three inserts the sky at the head of the sorted opaque list. Its cube
// shader writes z=w. The hall's depth-only draws can therefore reject sky
// fragments indoors, before any material writes colour or uses blending.
// Scope the change to this world pass and keep Three's own weather shader.
type DrawList=ReturnType<T.WebGLRenderer['renderLists']['get']>;
export function skyAfterHallDepth(list:DrawList,hall=true){
 const original=list.unshift;
 let sky:T.Material|undefined;
 list.unshift=function(object,geometry,material,order,z,group){
  original.call(this,object,geometry,material,order,z,group);
  if(sky||material.name!=='BackgroundCubeMaterial'||material.depthTest||material.depthWrite||
     material.depthFunc!==T.LessEqualDepth||this.opaque[0]?.object!==object)return;
  const items=this.opaque;
  let index=1;
  if(hall){
   while(index<items.length&&items[index].material.name==='mill-depth')index++;
  }else{
   // Outdoors, use the depth the opaque geometry already wrote. Stop at
   // the first draw that might need the sky as a colour destination.
   while(index<items.length){
    const m=items[index].material;
    if(!m.depthWrite||!m.depthTest||!m.colorWrite||m.stencilWrite||m.transparent||
       (m.depthFunc!==T.LessEqualDepth&&m.depthFunc!==T.LessDepth)||
       (m.blending!==T.NoBlending&&m.blending!==T.NormalBlending))break;
    index++;
   }
  }
  if(index===1)return;
  const cube=items[0];
  items.copyWithin(0,1,index);
  items[index-1]=cube;
  sky=material;sky.depthTest=true;
 };
 return ()=>{
  list.unshift=original;
  if(sky)sky.depthTest=false;
 };
}

// Only positions affect depth. Weld the exact float32 triples split by UV,
// material and hard normal seams, retaining every index in winding order.
function depthGeometry(meshes:T.Mesh[]){
 let vertices=0,count=0;
 for(const {geometry} of meshes){
  const n=geometry.getAttribute('position').count;
  vertices+=n;count+=geometry.index?.count??n;
 }
 const points=new Float32Array(vertices*3),indices=new Uint32Array(count);
 const table=new Uint32Array(T.MathUtils.ceilPowerOfTwo(vertices*2)),mask=table.length-1;
 let cursor=0,used=0;
 for(const {geometry} of meshes){
  const position=geometry.getAttribute('position').array as Float32Array;
  const bits=new Uint32Array(position.buffer,position.byteOffset,position.length);
  const local=new Uint32Array(position.length/3);
  for(let i=0;i<position.length;i+=3){
   // Collisions are resolved by checking all three coordinates. No rounding.
   let slot=(Math.imul(bits[i],73856093)^Math.imul(bits[i+1],19349663)^Math.imul(bits[i+2],83492791))>>>0;
   slot=(slot^(slot>>>16))&mask;
   while(table[slot]){
    const p=(table[slot]-1)*3;
    if(points[p]===position[i]&&points[p+1]===position[i+1]&&points[p+2]===position[i+2])break;
    slot=(slot+1)&mask;
   }
   if(!table[slot]){
    const p=used*3;
    points[p]=position[i];points[p+1]=position[i+1];points[p+2]=position[i+2];
    table[slot]=++used;
   }
   local[i/3]=table[slot]-1;
  }
  const index=geometry.index?.array;
  if(index)for(let i=0;i<index.length;i++)indices[cursor++]=local[index[i]];
  else{indices.set(local,cursor);cursor+=local.length;}
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.BufferAttribute(points.slice(0,used*3),3));
 geometry.setIndex(new T.BufferAttribute(used<65535?new Uint16Array(indices):indices,1));
 geometry.computeBoundingSphere();
 return geometry;
}

// The hall's baked batches have fixed visibility and identity transforms.
// Keep movable, cutout or independently transformed surfaces separate.
export function primeHallDepth(hall:T.Group){
 const material=new T.MeshBasicMaterial({colorWrite:false,fog:false,toneMapped:false});
 material.name='mill-depth';
 const occluders:T.Mesh[]=[],owned:T.BufferGeometry[]=[],casters:T.Mesh[]=[];
 const identity=new T.Matrix4(),batches:[T.Mesh[],T.Mesh[]]=[[],[]];
 function attach(parent:T.Object3D,geometry:T.BufferGeometry,cast=false){
  const depth=new T.Mesh(geometry,material);
  depth.matrixAutoUpdate=false;
  depth.layers.mask=parent.layers.mask;
  depth.castShadow=cast;
  depth.renderOrder=-100;
  parent.add(depth);
  depth.updateWorldMatrix(true,false);
  occluders.push(depth);
 }
 for(const batch of hall.children){
  if(!(batch instanceof T.Mesh)||batch instanceof T.InstancedMesh||batch instanceof T.SkinnedMesh||batch.matrixAutoUpdate)continue;
  const surface=batch.material;
  if(!(surface instanceof T.MeshStandardMaterial)||surface.transparent||surface.alphaTest||surface.alphaHash||
   !surface.visible||!surface.depthWrite||!surface.depthTest||surface.side!==T.FrontSide||
   surface.displacementMap||surface.clippingPlanes||surface.polygonOffset||surface.wireframe)continue;
  const geometry=batch.geometry,position=geometry.getAttribute('position');
  if(batch.visible&&batch.matrix.equals(identity)&&batch.layers.mask===hall.layers.mask&&
   !batch.customDepthMaterial&&surface.shadowSide===null&&position instanceof T.BufferAttribute&&
   position.array instanceof Float32Array&&position.itemSize===3&&!geometry.morphAttributes.position&&
   geometry.drawRange.start===0&&geometry.drawRange.count===Infinity){
   batches[Number(batch.castShadow)].push(batch);
  }else attach(batch,geometry);
 }
 for(const meshes of batches){
  if(meshes.length<2){if(meshes.length)attach(meshes[0],meshes[0].geometry);continue;}
  const geometry=depthGeometry(meshes),cast=meshes[0].castShadow;
  owned.push(geometry);attach(hall,geometry,cast);
  // The merged caster retains Three's standard back-face shadow material.
  if(cast)for(const mesh of meshes){casters.push(mesh);mesh.castShadow=false;}
 }
 return ()=>{
  for(const mesh of casters)mesh.castShadow=true;
  for(const depth of occluders)depth.removeFromParent();
  for(const geometry of owned)geometry.dispose();
  material.dispose();
 };
}
