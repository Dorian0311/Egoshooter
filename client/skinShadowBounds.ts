import * as T from 'three';
import {clothMovement} from './fieldCloth';

type Attribute=T.BufferAttribute|T.InterleavedBufferAttribute;
function revision(attr:Attribute){
 return attr instanceof T.InterleavedBufferAttribute?attr.data.version:attr.version;
}
type JointBox={joint:number;box:T.Box3};
const cache=new WeakMap<Attribute,{weights:Attribute;indices:Attribute;morph?:Attribute;relative:boolean;
 p:number;w:number;i:number;m:number;boxes:JointBox[]|null}>();
const point=new T.Vector3(),end=new T.Vector3(),part=new T.Box3(),jointTransform=new T.Matrix4(),toShadow=new T.Matrix4();

// Each skinned point is a convex combination of the poses of its influencing
// bones. Enclose those positions in light space instead of skinning every
// vertex on the CPU. Invalid weights or unknown deformers force a full redraw.
function partition(positions:Attribute,weights:Attribute,indices:Attribute,morph:Attribute|undefined,relative:boolean,margin:number){
 const boxes=new Map<number,T.Box3>();
 for(let v=0;v<positions.count;v++){
  point.fromBufferAttribute(positions,v);
  if(morph){
   end.fromBufferAttribute(morph,v);
   if(relative)end.add(point);
  }
  let sum=0;
  for(let k=0;k<4;k++){
   const w=weights.getComponent(v,k);
   if(w===0)continue;
   const i=indices.getComponent(v,k);
   if(!Number.isInteger(i)||i<0||!(w>0))return null;
   let box=boxes.get(i);
   if(!box){box=new T.Box3();boxes.set(i,box);}
   box.expandByPoint(point);
   if(morph)box.expandByPoint(end);
   sum+=w;
  }
  if(!(Math.abs(sum-1)<.00001))return null;
 }
 // The first sample may itself already be at one end of the cloth travel.
 return Array.from(boxes,([joint,box])=>({joint,box:box.expandByScalar(2*margin)}));
}

export function skinShadowBounds(mesh:T.SkinnedMesh,projection:T.Matrix4,out:T.Box3){
 const g=mesh.geometry,positions=g.getAttribute('position'),weights=g.getAttribute('skinWeight'),indices=g.getAttribute('skinIndex');
 if(!positions||!weights||!indices||weights.itemSize!==4||indices.itemSize!==4||
   positions.count!==weights.count||positions.count!==indices.count||!mesh.skeleton||
   mesh.customDepthMaterial?.onBeforeCompile&&
   mesh.customDepthMaterial.onBeforeCompile!==T.Material.prototype.onBeforeCompile)return false;
 // A blink interpolates between the base shape and one target. Include
 // both endpoints in each affected joint, even while the eye is open.
 const targets=g.morphAttributes.position,morph=targets?.[0],relative=g.morphTargetsRelative;
 const t=mesh.morphTargetInfluences?.[0]??0;
 if(morph&&(targets!.length!==1||morph.count!==positions.count||!(t>=0&&t<=1)))return false;
 const margin=clothMovement(positions);
 const p=margin?-1:revision(positions),w=revision(weights),i=revision(indices),m=morph?revision(morph):0;
 let entry=cache.get(positions);
 if(!entry||entry.indices!==indices||entry.weights!==weights||entry.p!==p||entry.i!==i||entry.w!==w||
    entry.morph!==morph||entry.m!==m||entry.relative!==relative){
  entry={weights,indices,p,w,i,m,morph,relative,boxes:partition(positions,weights,indices,morph,relative,margin)};
  cache.set(positions,entry);
 }
 if(!entry.boxes)return false;
 out.makeEmpty();
 toShadow.multiplyMatrices(projection,mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
 const {bones,boneInverses}=mesh.skeleton;
 for(const {joint,box} of entry.boxes){
  if(!bones[joint]||!boneInverses[joint])return false;
  jointTransform.multiplyMatrices(bones[joint].matrixWorld,boneInverses[joint])
   .multiply(mesh.bindMatrix).premultiply(toShadow);
  out.union(part.copy(box).applyMatrix4(jointTransform));
 }
 return !out.isEmpty()&&Number.isFinite(out.min.x+out.min.y+out.max.x+out.max.y);
}
