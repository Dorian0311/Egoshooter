import * as T from 'three';
import {clothSeparation} from './fieldSeparation';
import type {FieldThreads} from './fieldThreads';

type HemPoint={index:number;x:number;y:number;z:number;weight:number};
const {clamp,smoothstep}=T.MathUtils;

// Duplicate UV vertices must move as one particle. Only the immutable
// pattern is shared between actors. Never weld different skin bindings.
function pattern(mesh:T.SkinnedMesh,points:HemPoint[]){
 const joints=mesh.geometry.getAttribute('skinIndex'),weights=mesh.geometry.getAttribute('skinWeight');
 const welds=new Map<string,number>(),bones:number[]=[],influences:number[]=[],offsets=[0];
 const indices:number[]=[],duplicates:number[]=[],rest:number[]=[],freedom:number[]=[];
 for(const {index,x,y,z,weight} of points){
  if(weight<=.04)continue;
  let key=x+','+y+','+z;
  for(let k=0;k<4;k++){
   const w=weights.getComponent(index,k);
   if(w>0)key+=':'+joints.getComponent(index,k)+'/'+w;
  }
  const twin=welds.get(key);
  if(twin!==undefined){duplicates.push(index,twin);continue;}
  welds.set(key,index);indices.push(index);rest.push(x,y,z);
  freedom.push(smoothstep(weight,.04,.45));
  for(let k=0;k<4;k++){
   const w=weights.getComponent(index,k);
   if(w<=0)continue;
   const joint=joints.getComponent(index,k);
   let kBone=bones.indexOf(joint);
   if(kBone<0)kBone=bones.push(joint)-1;
   influences.push(kBone*16,w);
  }
  offsets.push(influences.length);
 }
 return {bones,indices:Uint32Array.from(indices),duplicates:Uint32Array.from(duplicates),rest:new Float32Array(rest),freedom:new Float32Array(freedom),
  offsets:new Uint32Array(offsets),influences:new Float64Array(influences)};
}
const patterns=new WeakMap<HemPoint[],ReturnType<typeof pattern>>();

// Resolve body and fabric contacts in the actor frame. Blend affine transforms
// once, then solve only the 3x3 linear part for vertices that actually moved.
export function thighContact(mesh:T.SkinnedMesh,bones:Map<string,T.Bone>,points:HemPoint[]){
 const cut=patterns.get(points)??pattern(mesh,points);
 patterns.set(points,cut);
 let solve:ReturnType<typeof contactSolver>|undefined;
 const {bones:rig,boneInverses}=mesh.skeleton;
 const inverse=new T.Matrix4(),matrix=new T.Matrix4(),palette=new Float64Array(cut.bones.length*16);
 const thighs=['L','R'].map((side,i)=>({
  hip:bones.get('upperleg01.'+side)!,knee:bones.get('lowerleg01.'+side)!,
  sign:i===0?-1:1,start:new T.Vector3(),axis:new T.Vector3()
 }));
 const position=mesh.geometry.getAttribute('position') as T.BufferAttribute;
 const data=position.array;
 const legs=thighs.map(({start,axis})=>({start,axis,inverseLengthSq:0}));
 return (amount:number,threads?:FieldThreads,grounded=false)=>{
  if(amount<=0)return 0;
  mesh.updateWorldMatrix(true,false);
  inverse.copy(mesh.matrixWorld).invert();
  for(let i=0;i<thighs.length;i++){
   const leg=thighs[i];
   leg.knee.updateWorldMatrix(true,false);
   leg.start.set(-leg.sign*.035,0,.002).applyMatrix4(leg.hip.matrixWorld).applyMatrix4(inverse);
   leg.axis.set(-leg.sign*.011,0,.004).applyMatrix4(leg.knee.matrixWorld).applyMatrix4(inverse).sub(leg.start);
   legs[i].inverseLengthSq=1/Math.max(1e-8,leg.axis.lengthSq());
  }
  for(let i=0;i<cut.bones.length;i++){
   const id=cut.bones[i];
   rig[id].updateWorldMatrix(true,false);
   matrix.multiplyMatrices(inverse,rig[id].matrixWorld).multiply(boneInverses[id]).multiply(mesh.bindMatrix);
   matrix.toArray(palette,16*i);
  }
  const pose={amount,palette,thighs:legs,grounded};
  function local(){return (solve??=contactSolver(cut))(data,pose);}
  if(threads&&data instanceof Float32Array){
   threads.contact(cut,data,pose,local);
   return 0;
  }
  return local();
 };
}

export type ContactCut=ReturnType<typeof pattern>;
type Leg={start:T.Vector3Like;axis:T.Vector3Like;inverseLengthSq:number};
export type ContactPose={amount:number;palette:Float64Array;thighs:Leg[];grounded?:boolean};

// The scratch buffers belong to the solver, never to the character or the
// input pose. This same kernel runs on a worker and on the synchronous path.
export function contactSolver(cut:ContactCut){
 const {indices,offsets,duplicates,rest,freedom,influences}=cut;
 const count=indices.length,changed=new Uint8Array(count);
 const source=new Float64Array(count*3),posed=new Float64Array(count*3);
 const separate=clothSeparation(rest,freedom);
 const linear=new T.Matrix3(),offset=new T.Vector3();
 return (data:T.TypedArray,{amount,palette,thighs,grounded}:ContactPose)=>{
  changed.fill(0);
  for(let i=0;i<count;i++){
   const index=indices[i]*3,x=data[index],y=data[index+1],z=data[index+2];
   let px=0,py=0,pz=0;
   for(let j=offsets[i];j<offsets[i+1];j+=2){
    const k=influences[j],w=influences[j+1];
    px+=w*(x*palette[k]+y*palette[k+4]+z*palette[k+8]+palette[k+12]);
    py+=w*(x*palette[k+1]+y*palette[k+5]+z*palette[k+9]+palette[k+13]);
    pz+=w*(x*palette[k+2]+y*palette[k+6]+z*palette[k+10]+palette[k+14]);
   }
   const at=3*i;
   source[at]=px;source[at+1]=py;source[at+2]=pz;
   for(let l=0;l<2;l++){
    const {start,axis,inverseLengthSq}=thighs[l];
    const x0=px-start.x,y0=py-start.y,z0=pz-start.z;
    const u=clamp((x0*axis.x+y0*axis.y+z0*axis.z)*inverseLengthSq,0,1);
    const nx=x0-u*axis.x,ny=y0-u*axis.y,nz=z0-u*axis.z;
    const d2=nx*nx+ny*ny+nz*nz;
    if(d2>=.102*.102||d2<1e-10)continue;
    const radius=.093+.009*smoothstep(u,.13,.55);
    if(d2>=radius*radius)continue;
    const scale=radius/Math.sqrt(d2)-1;
    px+=nx*scale;py+=ny*scale;pz+=nz*scale;changed[i]=1;
   }
   posed[at]=px;posed[at+1]=py;posed[at+2]=pz;
  }
  separate(posed,changed);
  // The long tunic is weighted to both the hip and the moving thigh.
  // Compress its front folds in posed space after the leg contacts.
  if(grounded)for(let i=0;i<count;i++){
   const y=i*3+1;
   if(posed[y]>=.012)continue;
   posed[y]=.004+.008*Math.exp((posed[y]-.012)/.008);
   changed[i]=1;
  }
  let contacts=0;
  for(let i=0;i<count;i++){
   if(!changed[i])continue;
   const index=indices[i]*3,at=3*i;
   const e=linear.elements;e.fill(0);
   for(let j=offsets[i];j<offsets[i+1];j+=2){
    const k=influences[j],w=influences[j+1];
    e[0]+=w*palette[k];e[1]+=w*palette[k+1];e[2]+=w*palette[k+2];
    e[3]+=w*palette[k+4];e[4]+=w*palette[k+5];e[5]+=w*palette[k+6];
    e[6]+=w*palette[k+8];e[7]+=w*palette[k+9];e[8]+=w*palette[k+10];
   }
   if(Math.abs(linear.determinant())<.025)continue;
   offset.set(posed[at]-source[at],posed[at+1]-source[at+1],posed[at+2]-source[at+2]);
   offset.applyMatrix3(linear.invert()).multiplyScalar(amount*freedom[i]);
   offset.x+=data[index]-rest[at];offset.y+=data[index+1]-rest[at+1];offset.z+=data[index+2]-rest[at+2];
   if(offset.lengthSq()>.038*.038)offset.setLength(.038);
   data[index]=rest[at]+offset.x;data[index+1]=rest[at+1]+offset.y;data[index+2]=rest[at+2]+offset.z;
   contacts++;
  }
  for(let j=0;j<duplicates.length;j+=2){
   const dst=duplicates[j]*3,src=duplicates[j+1]*3;
   data[dst]=data[src];data[dst+1]=data[src+1];data[dst+2]=data[src+2];
  }
  return contacts;
 };
}
