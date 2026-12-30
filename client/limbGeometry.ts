import * as T from 'three';
import {ConvexHull} from 'three/examples/jsm/math/ConvexHull.js';
import type {BodyPart} from '../shared/injuries';
import {captureLimbPose} from './passiveLimb';

type Group={start:number;count:number;materialIndex:number};
type Source={mesh:T.Mesh;parts:BodyPart[];indices:Uint32Array;groups:Group[]};
type Region={points:Uint32Array;lookup:Uint16Array|Uint32Array;triangles:Uint16Array|Uint32Array;corners:Uint32Array;groups:Group[]};
export type PoseReader=(index:number,target:T.Vector3)=>T.Vector3;
const identity=new T.Matrix4();
const regions=new WeakMap<BodyPart[],Map<BodyPart,Region>>();
const channels=new WeakMap<Uint32Array,WeakMap<object,{width:number;data:Float32Array}>>();
const packedCount=new WeakMap<object,number>();
const hulls=new WeakMap<object,{position:object;points:T.BufferAttribute}>();

// Every extremum of a rigidly transformed strand mesh is on its convex
// hull. Compute it once for the immutable haircut, never on a hit. Retain
// original float32 coordinates and index order for contact ties.
export function prepareHairBounds(position:T.BufferAttribute|T.InterleavedBufferAttribute,indices:Uint32Array){
 if(!(position instanceof T.BufferAttribute)||position.version||position.count<1024||
    position.normalized||!(position.array instanceof Float32Array)||position.itemSize!==3)return;
 const seen=new Uint8Array(position.count),vertices:T.Vector3[]=[];
 for(const i of indices)if(!seen[i]){
  seen[i]=1;vertices.push(new T.Vector3().fromBufferAttribute(position,i));
 }
 if(vertices.length!==position.count)return;
 const outer=new Set<T.Vector3>(),hull=new ConvexHull().setFromPoints(vertices);
 for(const face of hull.faces)for(let k=0;k<3;k++)outer.add(face.getEdge(k).head().point);
 if(!outer.size)return;
 const data=new Float32Array(outer.size*3);
 let offset=0;
 for(const v of vertices)if(outer.has(v)){v.toArray(data,offset);offset+=3;}
 hulls.set(indices,{position:position.array,points:new T.BufferAttribute(data,3)});
}

export function projectionPoints(g:T.BufferGeometry,mode:'bounds'|'floor'|'strips'){
 const {index,drawRange,attributes:{position}}=g;
 if(!index||index.version||drawRange.start||drawRange.count<index.count||!position)return;
 // Region vertices are already in first-corner order, even after flexion.
 if(mode!=='bounds'&&packedCount.get(index.array)===position.count)return position;
 if(mode==='strips')return;
 const hull=hulls.get(index.array);
 if(hull&&hull.position===position.array&&position instanceof T.BufferAttribute&&!position.version)return hull.points;
}

// A cut reuses vertices on the same side of each UV seam. The source's
// index is mutable as injuries accumulate, so always use its uncut copy.
function region(source:Source,part:BodyPart){
 const {parts,indices}=source;
 let cuts=regions.get(parts);
 if(!cuts){cuts=new Map();regions.set(parts,cuts);}
 const existing=cuts.get(part);
 if(existing)return existing;
 const size=source.mesh.geometry.getAttribute('position').count;
 const lookup=size>65535?new Uint32Array(size):new Uint16Array(size),points=new Uint32Array(size),groups:Group[]=[];
 const triangles=size>65535?new Uint32Array(indices.length):new Uint16Array(indices.length);
 let count=0,length=0;
 for(const group of source.groups){
  const start=length;
  for(let n=group.start;n<group.start+group.count;n+=3){
   if(parts[n/3]!==part)continue;
   for(let i=n;i<n+3;i++){
    const id=indices[i];
    if(!lookup[id]){points[count]=id;lookup[id]=++count;}
    triangles[length++]=lookup[id]-1;
   }
  }
  if(length>start)groups.push({start,count:length-start,materialIndex:group.materialIndex});
 }
 const corners=new Uint32Array(count);
 for(let i=0;i<length;i++)corners[triangles[i]]++;
 const result={groups,lookup,points:points.slice(0,count),triangles:triangles.slice(0,length),corners};
 packedCount.set(result.triangles,count);
 cuts.set(part,result);
 return result;
}

function copyAttributes(mesh:T.Mesh,points:Uint32Array,geometry:T.BufferGeometry){
 let packed=channels.get(points);
 for(const [key,a] of Object.entries(mesh.geometry.attributes)){
  if(key==='position'||key==='normal'||key==='skinIndex'||key==='skinWeight')continue;
  // UVs and authored colour channels are shared by the same uniform.
  // Keep the posed attributes and all GPU handles private to this item.
  const w=a.itemSize,source=a instanceof T.BufferAttribute&&a.usage===T.StaticDrawUsage&&
   a.version===0&&a.array instanceof Float32Array&&!a.normalized?a.array:undefined;
  const cache=source&&packed?.get(source);
  if(cache&&cache.width===w){
   geometry.setAttribute(key,new T.BufferAttribute(cache.data.slice(),w));
   continue;
  }
  const values=new Float32Array(points.length*w);
  if(source){
   for(let i=0;i<points.length;i++){
    const base=points[i]*w;
    for(let k=0;k<w;k++)values[i*w+k]=source[base+k];
   }
   if(!packed){packed=new WeakMap();channels.set(points,packed);}
   packed.set(source,{width:w,data:values.slice()});
  }else{
   for(let i=0;i<points.length;i++)for(let k=0;k<w;k++)values[i*w+k]=a.getComponent(points[i],k);
  }
  geometry.setAttribute(key,new T.BufferAttribute(values,w));
 }
}

type SkinTable={indices:Uint16Array;weights:Float32Array|Float64Array;joints:number[]};
const bindings=new WeakMap<Uint32Array,WeakMap<object,{source:object;table:SkinTable}>>();

// The packed palette is a property of the original bone weights, not the
// pose. Both the first capture and its subsequent motion use these slots.
function skinTable(mesh:T.SkinnedMesh,points:Uint32Array){
 const {skinIndex,skinWeight}=mesh.geometry.attributes;
 const reusable=skinIndex instanceof T.BufferAttribute&&skinWeight instanceof T.BufferAttribute&&
  skinIndex.usage===T.StaticDrawUsage&&skinWeight.usage===T.StaticDrawUsage&&
  !skinIndex.version&&!skinWeight.version&&skinIndex.itemSize===4&&skinWeight.itemSize===4&&
  !skinIndex.normalized&&!skinWeight.normalized&&skinIndex.array instanceof Uint16Array&&skinWeight.array instanceof Float32Array;
 const cache=bindings.get(points),hit=reusable?cache?.get(skinIndex.array):undefined;
 if(hit&&hit.source===skinWeight.array)return hit.table;
 const lookup=new Uint32Array(mesh.skeleton.bones.length),joints:number[]=[];
 const indices=new Uint16Array(points.length*4);
 const weights=reusable?new Float32Array(indices.length):new Float64Array(indices.length);
 for(let i=0;i<points.length;i++){
  const index=points[i];
  for(let k=0;k<4;k++){
   const w=skinWeight.getComponent(index,k);if(!w)continue;
   const joint=skinIndex.getComponent(index,k);
   if(!lookup[joint])lookup[joint]=joints.push(joint);
   indices[i*4+k]=lookup[joint]-1;weights[i*4+k]=w;
  }
 }
 const table={indices,weights,joints};
 if(reusable){
  const next=cache??new WeakMap<object,{source:object;table:SkinTable}>();
  next.set(skinIndex.array,{source:skinWeight.array,table});
  bindings.set(points,next);
 }
 return table;
}

// Evaluate a skin matrix once for each joint in the part. The renderer
// can skip invisible meshes, so the current bone worlds are authoritative.
function skinPose(mesh:T.SkinnedMesh,points:Uint32Array,positions:Float32Array|Float64Array,normals:Float32Array,raw?:Float32Array){
 const {position,normal}=mesh.geometry.attributes;
 const table=skinTable(mesh,points),{weights,indices,joints}=table;
 const {bones,boneInverses}=mesh.skeleton;
 const matrices=joints.map(j=>new T.Matrix4().multiplyMatrices(bones[j].matrixWorld,boneInverses[j]).multiply(mesh.bindMatrix));
 const toNormal=new T.Matrix3().getNormalMatrix(mesh.matrixWorld)
  .multiply(new T.Matrix3().setFromMatrix4(mesh.bindMatrixInverse));
 const n=new T.Vector3();
 for(let i=0;i<points.length;i++){
  const index=points[i];
  const x=position.getX(index),y=position.getY(index),z=position.getZ(index);
  const a=normal.getX(index),b=normal.getY(index),c=normal.getZ(index);
  if(raw){
   const off=i*6;
   raw[off]=x;raw[off+1]=y;raw[off+2]=z;
   raw[off+3]=a;raw[off+4]=b;raw[off+5]=c;
  }
  let px=0,py=0,pz=0,nx=0,ny=0,nz=0;
  for(let k=4*i;k<4*i+4;k++){
   const w=weights[k];if(!w)continue;
   const e=matrices[indices[k]].elements;
   px+=(x*e[0]+y*e[4]+z*e[8]+e[12])*w;
   py+=(x*e[1]+y*e[5]+z*e[9]+e[13])*w;
   pz+=(x*e[2]+y*e[6]+z*e[10]+e[14])*w;
   nx+=(a*e[0]+b*e[4]+c*e[8])*w;
   ny+=(a*e[1]+b*e[5]+c*e[9])*w;
   nz+=(a*e[2]+b*e[6]+c*e[10])*w;
  }
  positions[i*3]=px;positions[i*3+1]=py;positions[i*3+2]=pz;
  n.set(nx,ny,nz).applyNormalMatrix(toNormal);
  normals[i*3]=n.x;normals[i*3+1]=n.y;normals[i*3+2]=n.z;
 }
 return {matrices,toNormal,table};
}

export function capturePart(source:Source,part:BodyPart,center:T.Vector3,readers?:Map<T.Mesh,PoseReader>){
 const {mesh}=source,{triangles,points,groups,corners,lookup}=region(source,part);
 if(!triangles.length)return;
 const geometry=new T.BufferGeometry();
 geometry.setIndex(new T.BufferAttribute(triangles,1));
 for(const g of groups)geometry.addGroup(g.start,g.count,g.materialIndex);
 const normal=mesh.geometry.getAttribute('normal');
 const positions=new Float32Array(points.length*3),normals=new Float32Array(positions.length);
 const skinned=mesh instanceof T.SkinnedMesh;
 if(skinned&&normal&&mesh.bindMode===T.AttachedBindMode&&!mesh.morphTargetInfluences?.some(Boolean)){
  const raw=part.startsWith('arm')||part.startsWith('leg')?new Float32Array(points.length*6):undefined;
  // The cut edge and its wet fabric use the same vertices as the piece.
  // Keep the posed values at full precision until both have been fitted,
  // especially on actors far from the origin. No pose survives the cut.
  const world=readers&&mesh.bindMatrix.equals(identity)?new Float64Array(positions.length):positions;
  const {matrices,toNormal,table}=skinPose(mesh,points,world,normals,raw);
  if(readers&&world!==positions){
   positions.set(world);
   readers.set(mesh,(i,v)=>lookup[i]?v.fromArray(world,3*(lookup[i]-1)).applyMatrix4(mesh.bindMatrixInverse):mesh.getVertexPosition(i,v));
  }
  if(raw)captureLimbPose(part,mesh,geometry,matrices,toNormal,table,raw);
 }else{
  const matrix=new T.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const v=new T.Vector3(),n=new T.Vector3(),base=new T.Vector3();
  for(let i=0;i<points.length;i++){
   const j=points[i];
   mesh.getVertexPosition(j,v);
   if(normal){
    n.fromBufferAttribute(normal,j);
    if(skinned){
     n.multiplyScalar(.001).add(base.fromBufferAttribute(mesh.geometry.getAttribute('position'),j));
     mesh.applyBoneTransform(j,n).sub(v);
    }
    n.applyNormalMatrix(matrix).toArray(normals,i*3);
   }
   v.applyMatrix4(mesh.matrixWorld).toArray(positions,i*3);
  }
 }
 // The world centre is weighted by triangle corners as in the original
 // mesh, keeping the launch point and held-item grip unchanged.
 for(let i=0;i<corners.length;i++){
  const j=i*3,n=corners[i];
  center.x+=n*positions[j];center.y+=n*positions[j+1];center.z+=n*positions[j+2];
 }
 geometry.setAttribute('position',new T.BufferAttribute(positions,3));
 if(normal)geometry.setAttribute('normal',new T.BufferAttribute(normals,3));
 else geometry.computeVertexNormals();
 copyAttributes(mesh,points,geometry);
 return geometry;
}
