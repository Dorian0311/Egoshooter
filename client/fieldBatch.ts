import * as T from 'three';
import {packJoint,preparedPalette} from './fieldPose';
import {eyeData,instanceEyes} from './millEyes';
import {foundryCasterMaterials} from './foundryCasterMaterials';

type Soldier=T.SkinnedMesh<T.BufferGeometry,T.MeshStandardMaterial>;
const limit=64;
const identity=new T.Matrix4();

// One row per soldier, three RGBA texels per affine joint. Only the unused
// bottom row (0,0,0,1) is omitted. Skin weights and positions stay unchanged.
export function writeFieldPalette(data:Float32Array,row:number,mesh:T.SkinnedMesh,scratch:T.Matrix4,stride=mesh.skeleton.bones.length){
 const {bones,boneInverses}=mesh.skeleton;
 let dest=row*stride*12;
 const prepared=preparedPalette(mesh);
 if(prepared){data.set(prepared,dest);return;}
 const bind=!mesh.bindMatrix.equals(identity);
 for(let i=0;i<bones.length;i++){
  scratch.multiplyMatrices(bones[i].matrixWorld,boneInverses[i]);
  if(bind)scratch.multiply(mesh.bindMatrix);
  packJoint(data,dest,scratch);
  dest+=12;
 }
}

type Palette={value:T.DataTexture|null};
function poseMaterial(material:T.Material,uniform:Palette,base:{value:number}){
 material.customProgramCacheKey=()=>'field-palette-2';
 material.onBeforeCompile=shader=>{
  shader.uniforms.fieldPalette=uniform;
  shader.uniforms.fieldBaseRow=base;
  shader.vertexShader=shader.vertexShader
   .replace('#include <skinning_pars_vertex>',`
    attribute vec4 skinIndex;
    attribute vec4 skinWeight;
    uniform highp sampler2D fieldPalette;
    uniform int fieldBaseRow;
    mat3x4 rows(float index){
     int x=int(index)*3,y=fieldBaseRow+gl_InstanceID;
     return mat3x4(texelFetch(fieldPalette,ivec2(x,y),0),
                   texelFetch(fieldPalette,ivec2(x+1,y),0),
                   texelFetch(fieldPalette,ivec2(x+2,y),0));
    }`)
   .replace('#include <skinbase_vertex>',`
    mat3x4 pose=rows(skinIndex.x)*skinWeight.x;
    if(skinWeight.y!=0.0)pose+=rows(skinIndex.y)*skinWeight.y;
    if(skinWeight.z!=0.0)pose+=rows(skinIndex.z)*skinWeight.z;
    if(skinWeight.w!=0.0)pose+=rows(skinIndex.w)*skinWeight.w;`)
   .replace('#include <skinnormal_vertex>',`
    objectNormal=vec4(objectNormal,0.0)*pose;
    #ifdef USE_TANGENT
     objectTangent=vec4(objectTangent,0.0)*pose;
    #endif`)
   .replace('#include <skinning_vertex>','transformed=vec4(transformed,1.0)*pose;');
 };
}

function createBatch(scene:T.Scene,sample:Soldier,palette:Palette,release:()=>void){
 const source=sample.geometry,bones=sample.skeleton.bones.length;
 const geometry=new T.InstancedBufferGeometry();
 for(const [name,attribute] of Object.entries(source.attributes))geometry.setAttribute(name,attribute);
 geometry.setIndex(source.index);
 geometry.boundingSphere=new T.Sphere(new T.Vector3(),1);
 const material=sample.material.clone();
 const mesh=new T.Mesh(geometry,material);
 mesh.name='field-formation';
 mesh.frustumCulled=false;mesh.visible=false;
 mesh.castShadow=sample.castShadow;mesh.receiveShadow=sample.receiveShadow;
 mesh.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
 mesh.customDistanceMaterial=new T.MeshDistanceMaterial();
 const materials=[material,mesh.customDepthMaterial,mesh.customDistanceMaterial];
 const actors:Soldier[]=[],scratch=new T.Matrix4();
 const base={value:0};
 for(const m of materials)poseMaterial(m,palette,base);
 scene.add(mesh);
 source.addEventListener('dispose',release);
 return {
  actors,bones,
  draw(data:Float32Array,start:number,stride:number){
   base.value=start;
   for(let i=0;i<actors.length;i++){
    writeFieldPalette(data,start+i,actors[i],scratch,stride);
    actors[i].visible=false;
   }
   geometry.instanceCount=actors.length;
   mesh.visible=true;
  },
  restore(){
   if(mesh.visible)for(const actor of actors)actor.visible=true;
   mesh.visible=false;actors.length=0;
  },
  dispose(){
   source.removeEventListener('dispose',release);
   mesh.removeFromParent();
   // The original geometry owns every vertex buffer.
   geometry.setIndex(null);
   for(const name of Object.keys(geometry.attributes))geometry.deleteAttribute(name);
   geometry.dispose();
   for(const m of materials)m.dispose();
  }
 };
}

// The equipped world meshes are immutable clones. Keep their per-actor
// mounts (including recoil, stance and reload IK) and submit just the matrices.
function weaponBatches(scene:T.Scene){
 // These meshes are created after the scene's initial shadow registration.
 const casters=foundryCasterMaterials();
 type Entry={mesh:T.InstancedMesh;items:T.Mesh[];release:()=>void;eyes?:ReturnType<typeof instanceEyes>};
 const groups=new Map<T.BufferGeometry|number|T.BufferAttribute['array']|'collar'|'eyes',Entry>();
 function collect(o:T.Object3D,kind?:'hair'|'collar'|'eyes'){
  if(!(o instanceof T.Mesh)||o instanceof T.SkinnedMesh||o instanceof T.InstancedMesh||
    o.children.length||!o.layers.isEnabled(0)||Array.isArray(o.material)||o.material.transparent||
    o.morphTargetInfluences||o.matrixWorld.determinant()<=0)return;
  if(kind==='eyes'&&(!eyeData.has(o)||!o.material.visible||o.castShadow||!o.receiveShadow))return;
  // Only proxies from the fixed field-kit shapes carry the numeric key.
  const source=o.geometry as T.BufferGeometry;
  const key=kind==='hair'?source.getAttribute('position').array:kind??o.userData.fieldProxyIndex??source;
  let group=groups.get(key);
  if(!group){
   // Injuries edit individual index buffers in place. Keep an intact copy
   // for the shared hair/collar draw. Weapons already own immutable buffers.
   const mesh=new T.InstancedMesh(kind?source.clone():source,o.material.clone(),limit);
   mesh.name=kind?'mill-'+kind:'field-weapons';mesh.visible=false;mesh.frustumCulled=false;
   mesh.castShadow=o.castShadow;mesh.receiveShadow=o.receiveShadow;
   mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
   const unregister=casters.registerCasters(mesh);
   const release=()=>{
    unregister();
    source.removeEventListener('dispose',release);
    mesh.removeFromParent();mesh.dispose();(mesh.material as T.Material).dispose();
    if(kind)mesh.geometry.dispose();
    groups.delete(key);
   };
   source.addEventListener('dispose',release);
   const eyes=kind==='eyes'?instanceEyes(mesh,o):undefined;
   scene.add(mesh);group={mesh,items:[],release,eyes};groups.set(key,group);
  }
  if(group.items.length<limit)group.items.push(o);
 }
 return {
  collect,
  draw(){
   for(const {mesh,items,eyes} of groups.values()){
    if(items.length<2)continue;
    eyes?.(items);
    for(let i=0;i<items.length;i++){
     mesh.setMatrixAt(i,items[i].matrixWorld);items[i].visible=false;
    }
    mesh.count=items.length;
    mesh.instanceMatrix.needsUpdate=true;
    mesh.visible=true;
   }
  },
  restore(){
   for(const {mesh,items} of groups.values()){
    if(mesh.visible)for(const item of items)item.visible=true;
    items.length=0;mesh.visible=false;
   }
  },
  dispose(){for(const group of groups.values())group.release();casters.dispose();}
 };
}

// Three runs scene.onBeforeRender after world-matrix propagation. Restrict
// grouping to the ordinary world pass. Overrides (e.g. normals) and asset
// warm-up still see each original skinned mesh, including its own skeleton.
export function fieldBatches(scene:T.Scene,avatars:Map<string,T.Group>){
 const batches=new Map<T.BufferGeometry,ReturnType<typeof createBatch>>();
 const weapons=weaponBatches(scene);
 const palette:Palette={value:null};
 let stride=0,capacity=0,data=new Float32Array(0);
 const before=scene.onBeforeRender,after=scene.onAfterRender;
 let active=false;
 function restore(){weapons.restore();for(const batch of batches.values())batch.restore();}
 scene.onBeforeRender=function(...args){
  before.apply(this,args);
  if(!active||scene.overrideMaterial||avatars.size<2||args[0].xr.isPresenting)return;
  for(const avatar of avatars.values()){
   const rig=avatar.userData.human?.group as T.Group|undefined;
   if(!avatar.visible||!rig?.visible||!(rig.userData.fieldUniform||rig.userData.millKit||rig.userData.periodKit))continue;
   const mount=rig.userData.fieldWeaponMount as T.Group|undefined;
   if(mount?.parent===rig&&mount.visible)mount.traverseVisible(weapons.collect);
   const kit=rig.userData.millKit;
   if(kit){
    if(avatar.userData.target?.injuries?.lost===0){
     for(const kind of ['hair','collar','eyes'] as const){
      const part=kit[kind] as T.Mesh;
      let node:T.Object3D|null=part;
      while(node!==rig&&node?.visible)node=node.parent;
      if(node===rig)weapons.collect(part,kind);
     }
    }
    continue;
   }
   const proxy=rig.userData.fieldProxy as Soldier|undefined;
   if(!proxy?.visible||!rig.userData.fieldDistant)continue;
   const source=proxy.geometry;
   let batch=batches.get(source);
   if(!batch){
    batch=createBatch(scene,proxy,palette,()=>{
     const found=batches.get(source);
     if(found){found.restore();found.dispose();batches.delete(source);}
    });
    batches.set(source,batch);
   }
   if(batch.actors.length<limit)batch.actors.push(proxy);
  }
  weapons.draw();
  // Geometry and uniform variants share a single upload. Keep the row
  // stride large enough for the longest skeleton, including on LOD changes.
  let rows=0,width=0;
  for(const batch of batches.values())if(batch.actors.length>=2){
   rows+=batch.actors.length;width=Math.max(width,batch.bones);
  }
  if(!rows)return;
  if(rows>capacity||width>stride){
   capacity=Math.max(capacity,4,T.MathUtils.ceilPowerOfTwo(rows));
   stride=Math.max(stride,width);
   palette.value?.dispose();
   data=new Float32Array(12*stride*capacity);
   palette.value=new T.DataTexture(data,3*stride,capacity,T.RGBAFormat,T.FloatType);
  }
  let start=0;
  for(const batch of batches.values())if(batch.actors.length>=2){
   batch.draw(data,start,stride);
   start+=batch.actors.length;
  }
  palette.value!.needsUpdate=true;
 };
 scene.onAfterRender=function(...args){
  restore();after.apply(this,args);
 };
 return {begin(){active=true;},end(){active=false;restore();},dispose(){
  restore();scene.onBeforeRender=before;scene.onAfterRender=after;
  for(const batch of batches.values())batch.dispose();
  batches.clear();palette.value?.dispose();weapons.dispose();
 }};
}
