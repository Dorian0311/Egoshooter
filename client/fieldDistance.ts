import * as T from 'three';
import type {GLTF} from 'three/examples/jsm/loaders/GLTFLoader.js';

// The standard material already computes the full blended matrix to skin its
// normals. Reuse it for the position after morphing, and only fetch palette
// entries which contribute. Depth materials use Three's unmodified path.
const prepared=new WeakSet<T.MeshStandardMaterial>();
export function prepareFieldSkinning(material:T.MeshStandardMaterial){
 if(prepared.has(material))return;
 prepared.add(material);
 const compile=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.customProgramCacheKey=()=>key+'-field-skinning-v1';
 material.onBeforeCompile=function(shader,renderer){
  compile.call(this,shader,renderer);
  if(!shader.vertexShader.includes('#include <skinnormal_vertex>'))return;
  shader.vertexShader=shader.vertexShader
   .replace('#include <skinbase_vertex>',`
    #ifdef USE_SKINNING
     mat4 boneMatX = getBoneMatrix(skinIndex.x);
     mat4 boneMatY = skinWeight.y == 0.0 ? mat4(0.0) : getBoneMatrix(skinIndex.y);
     mat4 boneMatZ = skinWeight.z == 0.0 ? mat4(0.0) : getBoneMatrix(skinIndex.z);
     mat4 boneMatW = skinWeight.w == 0.0 ? mat4(0.0) : getBoneMatrix(skinIndex.w);
    #endif`)
   .replace('#include <skinning_vertex>',`
    #ifdef USE_SKINNING
     transformed = (skinMatrix * vec4(transformed, 1.0)).xyz;
    #endif`);
 };
 material.needsUpdate=true;
}

type Levels=readonly [Uint16Array,Uint16Array];
const indices=new WeakMap<T.BufferGeometry,Levels>();
const templates=new WeakMap<T.BufferGeometry,T.BufferGeometry>();

// Preserve the complete hierarchy for IK, aiming and attachments. Only
// matrices with nonzero vertex weights need a slot in the GPU bone texture.
function compactPalette(meshes:T.SkinnedMesh[]){
 const rig=meshes[0]?.skeleton;
 if(!rig||meshes.some(m=>m.skeleton!==rig))return;
 const keep=new Uint8Array(rig.bones.length);
 const geometry=new Set(meshes.map(m=>m.geometry));
 for(const g of geometry){
  const skin=g.getAttribute('skinIndex'),weights=g.getAttribute('skinWeight');
  if(!skin||!weights||skin.itemSize!==4||weights.itemSize!==4)return;
  for(let i=0;i<skin.count;i++)for(let j=0;j<4;j++){
   if(weights.getComponent(i,j)!==0)keep[skin.getComponent(i,j)]=1;
  }
 }
 const ids=rig.bones.map((_,i)=>i).filter(i=>keep[i]);
 if(!ids.length||ids.length===keep.length)return;
 const remap=new Uint16Array(keep.length);
 ids.forEach((source,slot)=>{remap[source]=slot;});
 const palette=new T.Skeleton(ids.map(i=>rig.bones[i]),ids.map(i=>rig.boneInverses[i]));
 for(const g of geometry){
  const skin=g.getAttribute('skinIndex');
  const data=ids.length<=256?new Uint8Array(skin.count*4):new Uint16Array(skin.count*4);
  for(let i=0;i<skin.count;i++)for(let j=0;j<4;j++)data[i*4+j]=remap[skin.getComponent(i,j)];
  g.setAttribute('skinIndex',new T.BufferAttribute(data,4));
 }
 for(const mesh of meshes)mesh.skeleton=palette;
}

// The extra glTF accessors reference the existing, fully weighted vertices.
// Older assets without these accessors can always use their full mesh.
export async function readFieldLevels(model:GLTF){
 const pending:Promise<void>[]=[];
 const meshes:T.SkinnedMesh[]=[];
 model.scene.traverse(mesh=>{
  if(!(mesh instanceof T.SkinnedMesh))return;
  meshes.push(mesh);
  const geometry=mesh.geometry as T.BufferGeometry;
  const ids=geometry.userData.fieldIndices as number[]|undefined;
  if(!ids||ids.length!==2)return;
  pending.push(Promise.all(ids.map(id=>model.parser.getDependency('accessor',id))).then(([medium,far])=>{
   const vertices=geometry.getAttribute('position').count;
   for(const level of [medium,far]){
    if(!(level.array instanceof Uint16Array)||level.count%3||!level.count||
     level.count>geometry.index!.count||level.array.some((i:number)=>i>=vertices))throw Error('Invalid field mesh indices');
   }
   indices.set(geometry,[medium.array,far.array]);
  }));
 });
 await Promise.all(pending);
 compactPalette(meshes);
}

// Only the positions of simulated fabric and the mutable injury indices need
// separate memory. Three removes attribute buffers when a geometry is disposed,
// so detach borrowed streams before releasing an instance.
export function fieldGeometry(template:T.BufferGeometry,dynamic:boolean){
 const geometry=new T.BufferGeometry();
 for(const [name,attribute] of Object.entries(template.attributes)){
  geometry.setAttribute(name,dynamic&&name==='position'?attribute.clone():attribute);
 }
 geometry.setIndex(template.index!.clone());
 geometry.morphAttributes=template.morphAttributes;
 geometry.morphTargetsRelative=template.morphTargetsRelative;
 geometry.boundingSphere=template.boundingSphere?.clone()??null;
 geometry.boundingBox=template.boundingBox?.clone()??null;
 templates.set(geometry,template);
 return {geometry,dispose(){
  for(const key of Object.keys(geometry.attributes))if(geometry.attributes[key]===template.attributes[key])geometry.deleteAttribute(key);
  geometry.morphAttributes={};
  geometry.dispose();
 }};
}

// A single skinned draw for all distant uniform pieces. Build one immutable
// vertex stream and two compact indices per uniform, shared across the crowd.
const tiles:Record<string,number>={'Field finish':0,Insignia:0,Skin:1,blouse:2,breeches:3,Eyes:-1};
type Batch={geometry:T.BufferGeometry[];material:T.MeshStandardMaterial;users:number};
const batches=new WeakMap<T.BufferGeometry,Map<boolean,Batch>>();

function atlasOf(surfaces:T.SkinnedMesh[]){
 if(typeof document==='undefined')return null;
 const canvas=document.createElement('canvas');
 canvas.width=canvas.height=1024;
 const ctx=canvas.getContext('2d');
 if(!ctx)return null;
 ctx.fillStyle='white';ctx.fillRect(0,0,1024,1024);
 for(const mesh of surfaces){
  const material=mesh.material as T.MeshStandardMaterial;
  const tile=tiles[material.name];
  if(tile<0||!material.map?.image||material.name==='Insignia')continue;
  ctx.drawImage(material.map.image,(tile%2)*512+4,Math.floor(tile/2)*512+4,504,504);
 }
 const map=new T.CanvasTexture(canvas);
 map.flipY=false;map.colorSpace=T.SRGBColorSpace;
 return map;
}

function pack(surfaces:T.SkinnedMesh[]):Batch{
 const streams=['position','normal','color','uv','skinIndex','skinWeight'] as const;
 const geometry=[new T.BufferGeometry(),new T.BufferGeometry()];
 const parts=surfaces.map(mesh=>{
  const source=templates.get(mesh.geometry)!;
  const levels=indices.get(source)??[source.index!.array,source.index!.array];
  return {source,levels,tile:tiles[(mesh.material as T.Material).name]};
 });
 let vertices=0;
 const kept=parts.map(({source,levels})=>{
  const remap=new Int32Array(source.attributes.position.count).fill(-1);
  for(const level of levels)for(const i of level)if(remap[i]<0)remap[i]=vertices++;
  return remap;
 });
 for(const key of streams){
  const size=parts[0].source.attributes[key].itemSize;
  const data=key==='skinIndex'?new Uint8Array(vertices*size):new Float32Array(vertices*size);
  for(const [i,{source,tile}] of parts.entries()){
   const attr=source.attributes[key],remap=kept[i];
   for(let j=0;j<remap.length;j++){
    const dest=remap[j]*size;
    if(dest<0)continue;
    if(key==='uv'){
     data[dest]=tile<0?.001:(tile%2*512+4+504*attr.getX(j))/1024;
     data[dest+1]=tile<0?.001:(Math.floor(tile/2)*512+4+504*attr.getY(j))/1024;
    }else{
     for(let k=0;k<size;k++)data[dest+k]=attr.getComponent(j,k);
    }
   }
  }
  const attribute=new T.BufferAttribute(data,size);
  for(const g of geometry)g.setAttribute(key,attribute);
 }
 for(const [lod,g] of geometry.entries()){
  const count=parts.reduce((sum,p)=>sum+p.levels[lod].length,0);
  const buffer=vertices<65536?new Uint16Array(count):new Uint32Array(count);
  let at=0;
  for(const [i,part] of parts.entries())for(const index of part.levels[lod])buffer[at++]=kept[i][index];
  g.setIndex(new T.BufferAttribute(buffer,1));
 }
 const material=new T.MeshStandardMaterial({map:atlasOf(surfaces),vertexColors:true,roughness:.79});
 prepareFieldSkinning(material);
 return {geometry,material,users:0};
}

export function fieldDistance(root:T.Group,skins:T.SkinnedMesh[]){
 const surfaces=skins.filter(mesh=>templates.has(mesh.geometry));
 const first=surfaces[0];
 if(!first||!surfaces.some(mesh=>indices.has(templates.get(mesh.geometry)!)))return;
 const key=templates.get(first.geometry)!;
 const badges=surfaces.some(mesh=>(mesh.material as T.Material).name==='Insignia');
 const group=batches.get(key)??new Map<boolean,Batch>();
 const batch=group.get(badges)??pack(surfaces);
 group.set(badges,batch);batches.set(key,group);batch.users++;
 const proxy=new T.SkinnedMesh(batch.geometry[0],batch.material);
 proxy.name='field-distance';proxy.userData.nonAnatomic=true;
 proxy.bind(first.skeleton,first.bindMatrix);proxy.boundingSphere=first.boundingSphere;
 proxy.castShadow=first.castShadow;proxy.receiveShadow=first.receiveShadow;proxy.visible=false;
 root.add(proxy);
 root.userData.fieldProxy=proxy;
 let current=0;
 return {
  update(ppm:number,zoom:boolean){
   const pixels=ppm*1.8;
   const intact=surfaces.every(({geometry})=>geometry.drawRange.count>=geometry.index!.count);
   const next=zoom||!intact||pixels>(current===0?192:222)?0:pixels>(current===2?101:86)?1:2;
   if(next===current)return;
   current=next;
   if(next)proxy.geometry=batch.geometry[next-1];
   for(const mesh of surfaces)mesh.visible=next===0;
   root.userData.fieldDistant=proxy.visible=next!==0;
   root.userData.fieldWeaponProxy=next===2;
  },
  showBothForUpload(){
   const visible=proxy.visible,full=surfaces.map(mesh=>mesh.visible);
   proxy.visible=true;
   for(const mesh of surfaces)mesh.visible=true;
   return ()=>{proxy.visible=visible;surfaces.forEach((mesh,i)=>{mesh.visible=full[i];});};
  },
  dispose(){
   for(const mesh of surfaces)mesh.visible=true;
   root.userData.fieldDistant=root.userData.fieldWeaponProxy=false;
   delete root.userData.fieldProxy;
   proxy.removeFromParent();
   if(--batch.users)return;
   for(const g of batch.geometry)g.dispose();
   batch.material.map?.dispose();batch.material.dispose();
   group.delete(badges);
  }
 };
}
