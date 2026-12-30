import * as T from 'three';
import {applyPreparedPose} from './fieldPose';
import {fieldRigs,type FieldRig} from './fieldThreads';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {clone} from 'three/examples/jsm/utils/SkeletonUtils.js';
import type {UniformId} from '../shared/uniforms';
import {loadMotionLibrary,type MotionLibrary} from './characterMotion';
import {facialPerformance} from './foundryFighter';
import {fitMouth} from './mouthGeometry';
import {fieldCloth} from './fieldCloth';
import {fitPeriodSleeves} from './periodTailoring';
import {fieldGeometry,prepareFieldSkinning,readFieldLevels} from './fieldDistance';

type FieldUniform='de-field'|'de-ss'|'us-field';
export function isFieldUniform(id?:UniformId):id is FieldUniform{
 return id==='de-field'||id==='de-ss'||id==='us-field';
}
export type FieldData={field:T.Group;motion:MotionLibrary};
const sources=new Map<string,Promise<FieldData>>();
const instances=new WeakMap<T.Group,number>();

// Use the fitted double-support pose for idle. Keep the gameplay locomotion
// clock and the shared stride solver for turns, contact and moving transitions.
export function fieldMotion(library:MotionLibrary,clips:T.AnimationClip[]):MotionLibrary{
 const source=clips.find(clip=>clip.name==='idle');
 const translation=source?.tracks.find(track=>track.name==='root.position');
 const rotation=source?.tracks.find(track=>track.name==='root.quaternion');
 const base=library.clips.idle;
 if(!translation||!rotation||translation.times.length!==base.times.length||
  !translation.times.every((time,i)=>Math.abs(time-base.times[i])<.0001))return library;
 const idle={...base,rootPositions:Array.from(translation.values),
  rotations:{...base.rotations,root:Array.from(rotation.values)}};
 return {...library,clips:{...library.clips,idle}};
}

export function loadFieldActor(id:FieldUniform){
 const file=id==='us-field'?'us-infantry':'de-infantry';
 let pending=sources.get(file);
 if(!pending){
  pending=Promise.all([new GLTFLoader().loadAsync('/shooter/models/field-1944/'+file+'.glb'),loadMotionLibrary()])
   .then(async ([model,motion])=>{
    await readFieldLevels(model).catch(error=>console.warn('Using full field meshes',error));
    model.scene.traverse(o=>{
     if(!(o instanceof T.SkinnedMesh))return;
     const material=o.material as T.MeshStandardMaterial;
     for(const map of [material.map,material.normalMap])if(map)map.anisotropy=4;
    });
    if(!motion)throw new Error('Locomotion unavailable');
    return {field:model.scene,motion:fieldMotion(motion,model.animations)};
   }).catch(error=>{sources.delete(file);throw error;});
  sources.set(file,pending);
 }
 return pending;
}

type SurfaceMesh=T.SkinnedMesh<T.BufferGeometry,T.MeshStandardMaterial>;

// A portrait projects well on the face but has sparse texels on the throat.
// Reuse the microrelief map in bind space. The grain follows the skin through
// head turns without stretching over the jaw or swimming in world space.
function skinDetail(material:T.MeshStandardMaterial){
 if(!material.map||!material.normalMap||material.userData.fieldSkin)return;
 material.userData.fieldSkin=true;
 material.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec3 vSkinPoint;\n'+shader.vertexShader.replace(
   '#include <begin_vertex>','#include <begin_vertex>\nvSkinPoint = position;');
  shader.fragmentShader='varying vec3 vSkinPoint;\n'+shader.fragmentShader.replace(
   '#include <map_fragment>',`#include <map_fragment>
    float throat = (1.0-smoothstep(1.548,1.608,vSkinPoint.y))*smoothstep(-.125,-.073,vSkinPoint.z);
    if(vMapUv.x<0.)diffuseColor.rgb=vec3(1.);
    if(throat>.001){
     vec2 skinUV = vec2(vSkinPoint.x + .61*vSkinPoint.z, vSkinPoint.y - .38*vSkinPoint.z);
     vec2 grain = texture2D(normalMap,skinUV*vec2(1.85,3.7)+vec2(.48,-5.22)).rg-.5;
     vec3 tone = texture2D(map,vMapUv,3.6).rgb;
     float tendon = abs(vSkinPoint.x)-.022-.45*(vSkinPoint.y-1.54);
     float ridge = .065*exp(-tendon*tendon/.000065);
     diffuseColor.rgb=mix(diffuseColor.rgb,tone*(1.0+ridge+.85*grain.x+.42*grain.y),.82*throat);
    }
   `).replace('#include <opaque_fragment>',`
    if(vMapUv.x<0.)outgoingLight*=.52;
    #include <opaque_fragment>
   `);
 };
 material.needsUpdate=true;
}
export function fieldPerformance(meshes:SurfaceMesh[],named:Map<string,T.Bone>,short:boolean,phase:number,animate=true,rig?:FieldRig){
 const face=meshes.find(mesh=>mesh.material.name==='Skin')!;
 skinDetail(face.material);
 for(const mesh of meshes)prepareFieldSkinning(mesh.material);
 const blink=face.morphTargetDictionary!.Blink;
 const eyes=['eye.L','eye.R'].map(name=>named.get(name)!);
 const gaze=facialPerformance(amount=>{face.morphTargetInfluences![blink]=amount;},{
  // Rotate each cornea about its own pivot. Distances are in millimetres.
  set(x,y){
   for(const eye of eyes)eye.rotation.set(Math.atan2(y,14.7),-Math.atan2(x,14.7),0,'YXZ');
  }
 },phase,named);
 const fabric=new Map(meshes.map(mesh=>[mesh.material.name,mesh]));
 return {gaze,cloth:animate?fieldCloth(fabric,short,phase,named,rig):undefined};
}

// The standard scene traversal handles arbitrary node types. A field rig
// mostly contains contiguous Bone subtrees. Walk these with a single recursive
// function. Attachments and bones with custom methods still update normally.
function updateBoneBranch(bone:T.Bone,force?:boolean){
 if(bone.matrixAutoUpdate)bone.updateMatrix();
 if(force||bone.matrixWorldNeedsUpdate){
  if(bone.matrixWorldAutoUpdate){
   if(bone.parent)bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld,bone.matrix);
   else bone.matrixWorld.copy(bone.matrix);
  }
  bone.matrixWorldNeedsUpdate=false;
  force=true;
 }
 const children=bone.children;
 for(let i=0;i<children.length;i++){
  const child=children[i];
  if(child instanceof T.Bone&&child.updateMatrixWorld===T.Bone.prototype.updateMatrixWorld)updateBoneBranch(child,force);
  else child.updateMatrixWorld(force);
 }
}
function updateFieldRoot(this:T.Bone,force?:boolean){
 if(!applyPreparedPose(this))updateBoneBranch(this,force);
}

// One skeleton per soldier. The surface maps are common, while triangle
// partitions, morph weights, bones and simulated cloth belong to an instance.
export function fieldRig(data:FieldData,id:UniformId,phase:number,animate:boolean,period=false){
 const group=clone(data.field) as T.Group;
 group.userData.fieldUniform=true;
 group.userData.poseOffset=(phase*.61803398875)%1;
 const meshes:SurfaceMesh[]=[];
 const named=new Map<string,T.Bone>();
 const rig:FieldRig={roots:[]};
 if(animate)fieldRigs.set(group,rig);
 group.traverse(o=>{
  if(o instanceof T.SkinnedMesh)meshes.push(o);
  if(o instanceof T.Bone){
   // GLTFLoader removes punctuation from track paths (e.g. wrist.R).
   o.name=o.userData.name??o.name;
   named.set(o.name,o);
   if(animate&&!(o.parent instanceof T.Bone)&&o.updateMatrixWorld===T.Bone.prototype.updateMatrixWorld){
    o.updateMatrixWorld=updateFieldRoot;
    rig.roots.push(o);
   }
  }
 });
 const skeleton=meshes[0].skeleton;
 const owned:ReturnType<typeof fieldGeometry>[]=[];
 for(const mesh of meshes){
  if(mesh.material.name==='Insignia'&&id!=='de-ss'){mesh.removeFromParent();continue;}
  mesh.skeleton=skeleton;
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.frustumCulled=false;
  const cloth=mesh.material.name==='blouse'||mesh.material.name==='breeches'||
   (id==='us-field'&&mesh.material.name==='Field finish');
  const trim=mesh.material.name==='Field finish';
  const fitted=period&&(mesh.material.name==='blouse'||trim);
  if(mesh.material.name==='Skin')fitMouth(mesh.geometry,skeleton.bones,true);
  const instance=fieldGeometry(mesh.geometry,animate&&cloth||fitted);
  if(fitted)fitPeriodSleeves(instance.geometry,undefined,skeleton.bones,trim);
  mesh.geometry=instance.geometry;
  owned.push(instance);
 }
 const {gaze,cloth}=fieldPerformance(meshes,named,id==='us-field',phase,animate,rig);
 instances.set(data.field,(instances.get(data.field)??0)+1);
 function dispose(){
  fieldRigs.delete(group);
  skeleton.dispose();
  for(const geometry of owned)geometry.dispose();
  group.clear();
  const left=instances.get(data.field)!-1;
  instances.set(data.field,left);
  if(left)return;
  // Release GPU allocations. The decoded template stays available for respawns.
  data.field.traverse(o=>{if(o instanceof T.SkinnedMesh)o.geometry.dispose();});
  const maps=new Set<T.Texture>();
  for(const {material} of meshes){
   for(const value of Object.values(material))if(value instanceof T.Texture)maps.add(value);
   material.dispose();
  }
  for(const texture of maps)texture.dispose();
 }
 group.updateMatrixWorld(true);
 return {group,named,gaze,cloth,dispose};
}
