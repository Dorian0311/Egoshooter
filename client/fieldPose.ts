import * as T from 'three';
import type {ContactCut,ContactPose} from './fieldContact';

export type Work=
 |{kind:'pose';data:Float64Array;slots:number;reuse:boolean}
 |{kind:'cloth';data:Float32Array;id:number;cut?:ContactCut;pose:ContactPose};
export type Packet={frame:number;start:number;items:Work[]};
export type Reply={frame:number;start:number;buffers:(Float32Array|Float64Array)[]};

// The transferable buffer ends with an optional bind matrix, a world offset
// and inverse bind matrix per slot, and the final packed Float32 texture row.
// Keep immutable binding data in the returned allocation across frames.
const bindingSize=17,rowSize=12;
function extra(slots:number){return slots?16+slots*(bindingSize+rowSize/2):0;}
function palette(data:Float64Array,slots:number){
 const length=slots*rowSize;
 return new Float32Array(data.buffer,data.byteOffset+data.byteLength-length*4,length);
}
export function packJoint(data:Float32Array,dest:number,matrix:T.Matrix4){
 const e=matrix.elements;
 for(let k=0;k<3;k++){
  data[dest++]=e[k];data[dest++]=e[k+4];data[dest++]=e[k+8];data[dest++]=e[k+12];
 }
}

// The packet contains consecutive column-major Float64 values. Read all four
// columns directly without a generic array loop on every joint.
function readMatrix(matrix:T.Matrix4,data:Float64Array,i:number){
 const e=matrix.elements;
 e[0]=data[i];e[1]=data[i+1];e[2]=data[i+2];e[3]=data[i+3];
 e[4]=data[i+4];e[5]=data[i+5];e[6]=data[i+6];e[7]=data[i+7];
 e[8]=data[i+8];e[9]=data[i+9];e[10]=data[i+10];e[11]=data[i+11];
 e[12]=data[i+12];e[13]=data[i+13];e[14]=data[i+14];e[15]=data[i+15];
 return matrix;
}

// The parent's world matrix occupies the first 16 entries. Each subsequent
// record initially holds the parent offset, position, quaternion and scale.
// In preorder the parent is already solved when its children read it.
// Each execution context runs the solver synchronously. Reuse its scratch
// matrices for every rig in a packet and across consecutive frames.
const local=new T.Matrix4(),world=new T.Matrix4(),bind=new T.Matrix4();
const p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();
export function solvePose(data:Float64Array,slots=0,reuse=false){
 const end=data.length-extra(slots);
 for(let i=16;i<end;i+=32){
  // Between animation ticks the previous local matrix is still exact.
  // The parent offset then travels in the old world matrix's first slot.
  readMatrix(world,data,data[reuse?i+16:i]);
  if(reuse)readMatrix(local,data,i);
  else{
   local.compose(p.fromArray(data,i+1),q.fromArray(data,i+4),s.fromArray(data,i+8));
   local.toArray(data,i);
  }
  world.multiply(local).toArray(data,i+16);
 }
 if(!slots)return;
 const row=palette(data,slots);
 readMatrix(bind,data,end);
 const bound=!bind.equals(identity);
 for(let i=0,k=end+16;i<slots;i++,k+=bindingSize){
  readMatrix(world,data,data[k]).multiply(readMatrix(local,data,k+1));
  if(bound)world.multiply(bind);
  packJoint(row,i*rowSize,world);
 }
}
const identity=new T.Matrix4();

type Branch={bones:T.Bone[];parents:number[];counts:number[];attachments:{node:T.Object3D;parent:T.Bone}[];
 buffer?:Float64Array;ready?:Float64Array;proxy?:T.SkinnedMesh;applied?:boolean;reuse?:boolean;animatedAt?:number};
const skins=new WeakMap<T.SkinnedMesh,Branch>();
export function preparedPalette(mesh:T.SkinnedMesh){
 const branch=skins.get(mesh);
 if(branch?.proxy===mesh&&branch.applied&&branch.ready)return palette(branch.ready,mesh.skeleton.bones.length);
}
const branches=new WeakMap<T.Bone,Branch|null>();
function describe(root:T.Bone){
 const branch:Branch={bones:[],parents:[],counts:[],attachments:[]};
 function visit(bone:T.Bone,parent:number):boolean{
  const offset=branch.bones.length*32+32;
  branch.bones.push(bone);branch.parents.push(parent);branch.counts.push(bone.children.length);
  for(const child of bone.children){
   if(!(child instanceof T.Bone)){branch.attachments.push({node:child,parent:bone});continue;}
   if(child.updateMatrixWorld!==T.Bone.prototype.updateMatrixWorld||!visit(child,offset))return false;
  }
  return true;
 }
 return visit(root,0)?branch:null;
}

// Only plain animation hierarchies qualify. Keep custom bones, external
// attachments and manually controlled matrices on Three's normal path.
export function capturePose(root:T.Bone,proxy?:T.SkinnedMesh,animatedAt?:number){
 if(!branches.has(root))branches.set(root,describe(root));
 const branch=branches.get(root);
 if(!branch||!root.parent)return;
 const {bones,parents,counts}=branch;
 for(const {node,parent} of branch.attachments)if(node.parent!==parent)return;
 const slots=proxy?.skeleton.bones.length??0,end=16+bones.length*32;
 let data=branch.buffer;
 const reuse=!!data&&branch.proxy===proxy&&branch.applied===true&&animatedAt!==undefined&&animatedAt===branch.animatedAt;
 branch.animatedAt=undefined;
 if(!data||proxy!==branch.proxy){
  data=new Float64Array(end+extra(slots));
  if(proxy&&slots){
   const {bones:joints,boneInverses}=proxy.skeleton;
   for(let j=0,k=end+16;j<slots;j++,k+=bindingSize){
    const index=bones.indexOf(joints[j]);
    if(index<0)return;
    data[k]=32*(index+1);
    boneInverses[j].toArray(data,k+1);
   }
   skins.set(proxy,branch);
  }
  branch.proxy=proxy;
 }
 if(slots)proxy!.bindMatrix.toArray(data,end);
 branch.applied=false;
 root.parent.updateWorldMatrix(true,false);
 root.parent.matrixWorld.toArray(data,0);
 for(let j=0,i=16;j<bones.length;j++,i+=32){
  const bone=bones[j];
  if(!bone.matrixAutoUpdate||!bone.matrixWorldAutoUpdate||bone.children.length!==counts[j]||
     (j&&(bone.parent!==bones[parents[j]/32-1]||bone.updateMatrixWorld!==T.Bone.prototype.updateMatrixWorld)))return;
  if(reuse){data[i+16]=parents[j];continue;}
  data[i]=parents[j];
  bone.position.toArray(data,i+1);bone.quaternion.toArray(data,i+4);bone.scale.toArray(data,i+8);
 }
 branch.buffer=undefined;
 branch.animatedAt=animatedAt;
 branch.reuse=reuse;
 return {data,branch,slots,reuse};
}

export function applyPreparedPose(root:T.Bone){
 const branch=branches.get(root);
 const data=branch?.ready;
 if(!data||!branch||!root.parent)return false;
 branch.applied=false;
 const parent=root.parent.matrixWorld.elements;
 for(let i=0;i<16;i++)if(data[i]!==parent[i])return false;
 for(let i=0,j=16;i<branch.bones.length;i++,j+=32){
  const bone=branch.bones[i];
  // A reused local matrix was already applied on the previous animation
  // tick. The world matrix still changes with the actor's current parent.
  if(!branch.reuse)readMatrix(bone.matrix,data,j);
  readMatrix(bone.matrixWorld,data,j+16);
  bone.matrixWorldNeedsUpdate=false;
 }
 // The rifle socket and any other ordinary attachments follow the solved pose.
 for(const {node} of branch.attachments)node.updateMatrixWorld(true);
 branch.applied=true;
 return true;
}
