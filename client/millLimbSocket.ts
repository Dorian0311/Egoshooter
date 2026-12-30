import * as T from 'three';
import {limbBits,type BodyPart} from '../shared/injuries';
import {edgeDye} from './millEdgeDye';
import type {PoseReader} from './limbGeometry';

type MeshPartition={mesh:T.Mesh;parts:BodyPart[];indices:Uint32Array};
// Bone pivots are not generally on the seam of a coat or trouser leg.
// Classify shared vertices once per immutable partition, before any cuts.
type Edge=[number,number];
const seams=new WeakMap<BodyPart[],{labels:Uint8Array;mixed:number[];cuts:Map<BodyPart,Edge[]>}>();
function boundary(p:MeshPartition){
 const seam=seams.get(p.parts);
 if(seam)return seam;
 const labels=new Uint8Array(p.mesh.geometry.getAttribute('position').count);
 for(let i=0;i<p.indices.length;i+=3){
  const bit=limbBits[p.parts[i/3]]||64;
  labels[p.indices[i]]|=bit;labels[p.indices[i+1]]|=bit;labels[p.indices[i+2]]|=bit;
 }
 const mixed:number[]=[];
 for(let i=0;i<labels.length;i++)if(labels[i]&(labels[i]-1))mixed.push(i);
 const result={labels,mixed,cuts:new Map<BodyPart,Edge[]>()};
 seams.set(p.parts,result);
 return result;
}

const up=new T.Vector3(0,1,0);
export function fitLimbSocket(parts:MeshPartition[],inverse:T.Matrix4,part:BodyPart,cap:T.Group,nominal:number){
 const bit=limbBits[part],neck=part==='head',leg=part.startsWith('leg');
 const axis=up.clone().applyQuaternion(cap.quaternion),v=new T.Vector3();
 const points:T.Vector3[]=[];
 for(const p of parts){
  if(!(p.mesh instanceof T.SkinnedMesh))continue;
  const {labels,mixed}=boundary(p);
  for(const i of mixed){
   if(!(labels[i]&bit))continue;
   p.mesh.getVertexPosition(i,v).applyMatrix4(p.mesh.matrixWorld).applyMatrix4(inverse);
   if(v.distanceToSquared(cap.position)<(neck?.15:leg?.34:.27)**2)points.push(v.clone());
  }
 }
 if(points.length<7)return;
 const center=new T.Vector3();
 for(const p of points)center.add(p);
 center.divideScalar(points.length);

 // Estimate the opening's plane from its covariance. The strongest pair
 // of axes remains stable even when the sleeve lies nearly horizontal.
 let xx=0,xy=0,xz=0,yy=0,yz=0,zz=0;
 for(const p of points){
  const {x,y,z}=p.sub(center);
  xx+=x*x;xy+=x*y;xz+=x*z;yy+=y*y;yz+=y*z;zz+=z*z;
 }
 const a=yy*zz-yz*yz,b=xx*zz-xz*xz,c=xx*yy-xy*xy;
 const normal=new T.Vector3();
 if(a>=b&&a>=c)normal.set(a,xz*yz-xy*zz,xy*yz-xz*yy);
 else if(b>=c)normal.set(xz*yz-xy*zz,b,xy*xz-yz*xx);
 else normal.set(xy*yz-xz*yy,xy*xz-yz*xx,c);
 if(normal.dot(axis)<0)normal.negate();
 normal.normalize();
 if(normal.dot(axis)<.35)normal.copy(axis);
 cap.quaternion.setFromUnitVectors(up,normal);
 const rotation=cap.quaternion.clone().invert();
 for(const p of points)p.applyQuaternion(rotation);
 const bounds=new T.Box3().setFromPoints(points),size=bounds.getSize(v);
 const max=nominal*(neck?1.30:leg?1.87:1.75);
 const x=T.MathUtils.clamp(size.x*.534,nominal*.82,max);
 const z=T.MathUtils.clamp(size.z*.534,nominal*.82,max);
 const y=T.MathUtils.clamp(Math.max(x,z,size.y*1.52),nominal*.85,max*(neck?1:1.35));
 cap.position.copy(center).add(bounds.getCenter(v).applyQuaternion(cap.quaternion));
 return new T.Vector3(x,y,z);
}

// Connect the actual triangle boundary to the recessed lining. The
// shoulder and the upper sleeve can rotate independently after a hit.
function opening(p:MeshPartition,part:BodyPart){
 // The two sides use the same directed edges, but each side evaluates
 // its own posed vertices. Only the original topology is shared.
 const {labels,cuts}=boundary(p);
 const cached=cuts.get(part);
 if(cached)return cached;
 const bit=limbBits[part],size=labels.length;
 const edges=new Map<number,Edge>();
 const shared=(i:number)=>labels[i]!==bit&&(labels[i]&bit);
 for(let i=0;i<p.indices.length;i+=3){
  if(p.parts[i/3]!==part)continue;
  for(let n=0;n<3;n++){
   const a=p.indices[i+n],b=p.indices[i+(n+1)%3];
   if(!shared(a)||!shared(b))continue;
   const key=Math.min(a,b)*size+Math.max(a,b);
   if(!edges.delete(key))edges.set(key,[a,b]);
  }
 }
 const result=[...edges.values()];
 cuts.set(part,result);
 return result;
}

// Ignore rigid accessories and disconnected hat or face islands. Only
// a mixed, skinned boundary with the head joint can carry the neck seam.
export function neckBoundary(parts:MeshPartition[],joint:T.Bone){
 let best:T.Mesh|undefined,count=6;
 for(const p of parts){
  if(!(p.mesh instanceof T.SkinnedMesh)||!p.mesh.skeleton.bones.includes(joint))continue;
  const n=opening(p,'head').length;
  if(n>count){count=n;best=p.mesh;}
 }
 return best;
}

export function linkLimbRim(p:MeshPartition,part:BodyPart,cap:T.Group,material:T.Material,detached:boolean,
 dye?:T.MeshBasicMaterial,read?:PoseReader){
 const skin=p.mesh,anchor=cap.parent;
 if(!(skin instanceof T.SkinnedMesh)||!(anchor instanceof T.Bone)||!skin.parent)return;
 const joint=skin.skeleton.bones.indexOf(anchor);
 if(joint<0)return;
 const edges=opening(p,part);
 if(edges.length<3)return;
 const scale=cap.children[0].scale,neck=part==='head';
 const rows=6;
 cap.updateMatrix();
 const toCap=detached?
  cap.matrixWorld.clone().invert().multiply(skin.matrixWorld):
  cap.matrix.clone().invert().multiply(skin.skeleton.boneInverses[joint]).multiply(skin.bindMatrix);
 const toMesh=toCap.clone().invert();
 const position:number[]=[],tint:number[]=[],uv:number[]=[],joints:number[]=[],weights:number[]=[],index:number[]=[];
 const {skinIndex,skinWeight,position:vertices}=skin.geometry.attributes;
 const point=new T.Vector3(),v=new T.Vector3(),used=new Map<number,number>();
 const ends=new Set<number>();
 function vertex(i:number){
  const copy=used.get(i);
  if(copy!==undefined)return copy;
  const offset=position.length/3;
  used.set(i,offset);
  if(detached){if(read)read(i,point);else skin.getVertexPosition(i,point);}
  else point.fromBufferAttribute(vertices,i);
  point.applyMatrix4(toCap).divide(scale);
  const a=Math.atan2(point.z,point.x),x=Math.cos(a),z=Math.sin(a);
  const fray=.045*Math.sin(i*8.34)+.02*Math.cos(i*3.48);
  // Roll the actual skin edge through a narrow crease and a broken
  // inner fold. Neither face of the cut has a circular, planar flange.
  const fold=neck?.053*Math.sin(5*a+.6)+.041*Math.sin(9*a-.3)+fray:0;
  const sign=detached?-1:1;
  // The sleeve can twist with the arm while the cut follows its
  // shoulder. Fade the old weights into that joint over the inner rows.
  let slot=0;
  if(!detached&&!neck)for(let k=0;k<4;k++){
   if(skinIndex.getComponent(i,k)===joint){slot=k;break;}
   if(skinWeight.getComponent(i,k)<skinWeight.getComponent(i,slot))slot=k;
  }
  for(let k=0;k<rows;k++){
   if(!k)v.copy(point);
   else if(neck&&k<5){
    const r=k===1?.975+fray*.18:k===2?.935+fray*.26:k===3?.857+fold*.23:.761+fray*.34;
    v.copy(point).multiplyScalar(r);
    if(k===1)v.y=point.y+sign*(.014+.14*fold);
    if(k===2)v.y=.91*point.y+sign*(-.034+.21*fold);
    if(k===3)v.y=.51*point.y+sign*(.029+.58*fold);
    if(k===4){
     // Sink some fibres into the darker shared interior. Keep adjacent
     // ridges above its outer edge and vary their height around the arc.
     v.x=.49*v.x+.51*x*(.902+fold);v.z=.49*v.z+.51*z*(.902+fold);
     v.y=.18*point.y+sign*(.013+.95*fold);
    }
   }else if(k<5){
    // Break the bridge into a rolled textile edge, its darker lining
    // and two overlapping wet folds. Keep each row on the original
    // arc even at the long diagonal beside a trouser pocket.
    const t=k===1?.084:k===2?.324:k===3?.64:.888;
    const r=(k===1?.91:k===2?.83:k===3?.97:.862)+fray;
    const h=k===1?.043:k===2?-.096:k===3?.026:.014;
    v.set(r*x,sign*(h+fray*(k===3?1.24:.69)),r*z).lerp(point,1-t);
    if(k===1){v.x*=.967+fray*.29;v.z*=.967+fray*.29;v.y+=sign*(.019+.21*fray);}
   }else v.set(x*(.74+fray),detached?.081:-.081,z*(.74+fray));
   v.multiply(scale);
   if(detached){
    // The other cut face rotates half a turn around X.
    v.y=-v.y;v.z=-v.z;
   }else{
    v.applyMatrix4(toMesh);
    const lock=neck?Number(k===rows-1):k<2?0:k===2?.27:k===3?.65:k===4?.91:1;
    for(let n=0;n<4;n++){
     const anchorWeight=n===slot?lock:0;
     joints.push(anchorWeight?joint:skinIndex.getComponent(i,n));
     weights.push(anchorWeight+(1-lock)*skinWeight.getComponent(i,n));
    }
   }
   position.push(v.x,v.y,v.z);
   if(neck){
    const grain=(1+fray*4+fold*1.6)*(k===0?.07:k===1?.109:k===2?.018:k===3?.131:k===4?.071:.031);
    tint.push(grain,grain*(k===0?.086:.021),grain*(k===0?.091:.064));
    uv.push(.365+(.32-.02*k)*x,.5+(.38-.02*k)*z+.012*k);
   }else{
    const grain=(1+fray*4)*(k===0?.087:k===1?.133:k===2?.025:k===3?.08:k===4?.123:.018);
    tint.push(grain,grain*(k===0?.25:k===1?.13:.023),grain*(k<2?.112:.065));
    if(k<=2)uv.push(.866+.091*x,.5+.28*z+.04*k);
    else uv.push(.365+(.31-.012*k)*x,.5+.28*z+.019*k);
   }
  }
  return offset;
 }
 function join(a:number,b:number){
  for(let k=0;k<rows-1;k++)index.push(a+k,b+k,a+k+1,b+k,b+k+1,a+k+1);
 }
 for(const [a,b] of edges){
  const u=vertex(a),v=vertex(b);
  join(u,v);
  for(const k of [u,v])if(!ends.delete(k))ends.add(k);
 }
 // At a split texture seam the adjacent corners can have distinct indices.
 if(ends.size===2){
  const [u,v]=ends;
  join(v,u);
 }
 const geometry=new T.BufferGeometry();
 geometry.setIndex(index);
 geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));
 geometry.setAttribute('color',new T.Float32BufferAttribute(tint,3));
 geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 geometry.computeVertexNormals();
 let mesh:T.Mesh;
 if(detached)mesh=new T.Mesh(geometry,material);
 else{
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  const sleeve=new T.SkinnedMesh(geometry,material);
  sleeve.bindMode=skin.bindMode;sleeve.bind(skin.skeleton,skin.bindMatrix);
  sleeve.position.copy(skin.position);sleeve.quaternion.copy(skin.quaternion);sleeve.scale.copy(skin.scale);
  sleeve.frustumCulled=false;
  skin.parent.add(sleeve);mesh=sleeve;
 }
 mesh.name='lining-'+part;
 mesh.userData.nonAnatomic=true;mesh.receiveShadow=mesh.castShadow=true;
 if(dye){
  const band=edgeDye(p,skin,part,edges,detached,toCap,dye,read);
  if(band)mesh.add(band);
 }
 return mesh;
}
