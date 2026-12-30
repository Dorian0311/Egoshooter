import * as T from 'three';
import type {BodyPart} from '../shared/injuries';

type Link={parent:number;pivot:T.Vector3;open:T.Quaternion;finger:number;segment:number};
type Hinge={pivot:T.Vector3;axis:T.Vector3;angle:number};
type Palette={channel:number;bind:T.Matrix4};
type Binding={
 palette:Palette[];toNormal:T.Matrix3;
 raw:Float32Array;weights:Float32Array|Float64Array;indices:Uint16Array;
};
type Pose=Binding&{arm:boolean;hinge:Hinge;end:Hinge;links:Link[]};
const poses=new WeakMap<T.BufferGeometry,Pose>();
const attachments=new WeakMap<T.BufferGeometry,Binding>();
const privateCopies=new WeakSet<T.BufferGeometry>();
export const privateLimbGeometry=(g:T.BufferGeometry)=>privateCopies.has(g);
const {clamp,smoothstep}=T.MathUtils;

function hinge(a:T.Vector3,b:T.Vector3,c:T.Vector3,backup:T.Vector3):Hinge{
 const upper=b.clone().sub(a).normalize(),lower=c.clone().sub(b).normalize();
 const axis=upper.clone().cross(lower);
 if(axis.lengthSq()<.0001)axis.copy(backup);
 return {pivot:b,axis:axis.normalize(),angle:upper.angleTo(lower)};
}

// Keep just the anatomy of this piece, in the coordinates used by
// capturePart. Nothing here points back at the live actor. A later pose
// or respawn can never change a released hand or a cached uniform.
export function captureLimbPose(part:BodyPart,mesh:T.SkinnedMesh,g:T.BufferGeometry,
 matrices:T.Matrix4[],toNormal:T.Matrix3,table:Pick<Binding,'indices'|'weights'>&{joints:number[]},raw:Float32Array){
 if(!part.startsWith('arm')&&!part.startsWith('leg'))return;
 const arm=part.startsWith('arm'),suffix='.'+part.at(-1),{bones,boneInverses}=mesh.skeleton;
 const joint=(name:string)=>bones.find(b=>b.name===name+suffix);
 const upper=joint(arm?'upperarm01':'upperleg01'),middle=joint(arm?'lowerarm01':'lowerleg01');
 const end=joint(arm?'wrist':'foot'),tip=joint(arm?'finger3-1':'toe2-1');
 if(!upper||!middle||!end||!tip)return;
 const at=(b:T.Object3D)=>new T.Vector3().setFromMatrixPosition(b.matrixWorld);
 const a=at(upper),b=at(middle),c=at(end),d=at(tip);
 const bend=hinge(a,b,c,new T.Vector3(1,0,0).transformDirection(upper.matrixWorld));
 const distal=hinge(b,c,d,bend.axis);
 const roles=new Map<T.Object3D,number>([[middle,1],[end,2]]),links:Link[]=[];
 if(arm){
  // The bind pose fans the fingers apart for skinning. A relaxed palm
  // instead has a shallow cascade from the index to the little finger.
  // Measure the flexion axis in this skeleton's bind frame so both hands
  // remain correct even if the departing wrist is fully pronated.
  const rotation=(m:T.Matrix4)=>new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(m));
  const bind=(bone:T.Bone)=>new T.Vector3().setFromMatrixPosition(boneInverses[bones.indexOf(bone)].clone().invert());
  const fore=joint('finger2-1'),little=joint('finger5-1');
  const flexion=fore&&little?bind(little).sub(bind(fore)):new T.Vector3();
  const along=bind(tip).sub(bind(end)).normalize();
  flexion.addScaledVector(along,-along.dot(flexion)).normalize().multiplyScalar(suffix==='.R'?-1:1);
  const curl=new T.Quaternion();
  for(let finger=1;finger<=5;finger++)for(let segment=1;segment<=3;segment++){
   const bone=joint('finger'+finger+'-'+segment);
   if(!bone||!(bone.parent instanceof T.Bone))continue;
   const i=bones.indexOf(bone),k=bones.indexOf(bone.parent);
   if(k<0)continue;
   const open=rotation(bone.parent.matrixWorld).multiply(rotation(boneInverses[k]));
   if(finger>1&&flexion.lengthSq()>.9){
    const angle=(segment===1?.146:segment===2?.37:.153)+(finger-2)*(segment===2?.057:.031);
    open.multiply(curl.setFromAxisAngle(flexion,angle));
   }
   open.multiply(rotation(boneInverses[i]).invert()).multiply(rotation(bone.matrixWorld).invert()).normalize();
   links.push({parent:roles.get(bone.parent)??2,pivot:at(bone),open,finger,segment});
   roles.set(bone,links.length+2);
  }
 }
 const palette:Palette[]=[];
 let moves=false;
 for(let j=0;j<matrices.length;j++){
  let parent:T.Object3D|null=bones[table.joints[j]];
  while(parent&&!roles.has(parent))parent=parent.parent;
  const channel=parent?roles.get(parent)!:0;
  moves||=channel>0;
  palette.push({channel,bind:matrices[j]});
 }
 if(!moves)return;
 const {indices,weights}=table;
 poses.set(g,{arm,hinge:bend,end:distal,links,palette,toNormal,raw,weights,indices});
}

function about(m:T.Matrix4,origin:T.Vector3,q:T.Quaternion){
 m.makeRotationFromQuaternion(q);
 const e=m.elements,{x,y,z}=origin;
 return m.setPosition(x-e[0]*x-e[4]*y-e[8]*z,y-e[1]*x-e[5]*y-e[9]*z,z-e[2]*x-e[6]*y-e[10]*z);
}

// Period cuffs are tailored directly on the lower forearm, outside the
// skinned jacket. Transfer their row weights into the same moving frame.
export function captureCuff(mesh:T.Mesh,g:T.BufferGeometry){
 const cuff=mesh.userData.cuffRows as {start:number;columns:number;weights:number[]}|undefined;
 if(!cuff)return false;
 g.applyMatrix4(mesh.matrixWorld);
 const {position:p,normal:n}=g.attributes;
 const raw=new Float32Array(p.count*6),weights=new Float32Array(p.count*4);
 const indices=new Uint16Array(weights.length);
 for(let i=0;i<p.count;i++){
  const k=i*6;
  raw[k]=p.getX(i);raw[k+1]=p.getY(i);raw[k+2]=p.getZ(i);
  raw[k+3]=n.getX(i);raw[k+4]=n.getY(i);raw[k+5]=n.getZ(i);
  const wrist=i<cuff.start?0:cuff.weights[Math.floor((i-cuff.start)/cuff.columns)];
  weights[4*i]=1-wrist;weights[4*i+1]=wrist;indices[4*i+1]=1;
 }
 const palette=[1,2].map(channel=>({channel,bind:new T.Matrix4()}));
 attachments.set(g,{raw,weights,indices,palette,toNormal:new T.Matrix3()});
 return true;
}

function surface(mesh:T.Mesh,pose:Binding,shared:boolean,pivot:T.Vector3){
 if(shared){
  // Prototypes are shared across bodies. Only the moving instance may
  // write its vertex buffers or dispose them.
  mesh.geometry=mesh.geometry.clone();
  privateCopies.add(mesh.geometry);
 }
 const g=mesh.geometry,position=g.attributes.position as T.BufferAttribute,normal=g.attributes.normal as T.BufferAttribute;
 position.setUsage(T.DynamicDrawUsage);normal.setUsage(T.DynamicDrawUsage);
 g.boundingSphere=new T.Sphere(pivot.clone(),.94);
 const {raw,indices,weights,palette,toNormal}=pose,cache=palette.map(()=>new T.Matrix4()),n=new T.Vector3();
 return (transforms:T.Matrix4[])=>{
  for(let k=0;k<palette.length;k++){
   const entry=palette[k];
   cache[k].multiplyMatrices(transforms[entry.channel],entry.bind);
  }
  for(let i=0;i<position.count;i++){
   const k=i*6,x=raw[k],y=raw[k+1],z=raw[k+2],a=raw[k+3],b=raw[k+4],c=raw[k+5];
   let px=0,py=0,pz=0,nx=0,ny=0,nz=0;
   for(let j=i*4;j<i*4+4;j++){
    const w=weights[j];if(!w)continue;
    const e=cache[indices[j]].elements;
    px+=(x*e[0]+y*e[4]+z*e[8]+e[12])*w;
    py+=(x*e[1]+y*e[5]+z*e[9]+e[13])*w;
    pz+=(x*e[2]+y*e[6]+z*e[10]+e[14])*w;
    nx+=(a*e[0]+b*e[4]+c*e[8])*w;
    ny+=(a*e[1]+b*e[5]+c*e[9])*w;
    nz+=(a*e[2]+b*e[6]+c*e[10])*w;
   }
   position.setXYZ(i,px,py,pz);
   n.set(nx,ny,nz).applyNormalMatrix(toNormal);
   normal.setXYZ(i,n.x,n.y,n.z);
  }
  position.needsUpdate=normal.needsUpdate=true;
  g.boundingBox=null;
 };
}

// Underdamped angular response with zero velocity at release. The time
// argument comes from the same clock as the authoritative flight.
function response(age:number,frequency:number,drag:number){
 const t=Math.max(0,age);
 return 1-Math.exp(-drag*t)*(Math.cos(frequency*t)+drag/frequency*Math.sin(frequency*t));
}

export function passiveLimb(body:T.Group){
 const surfaces:ReturnType<typeof surface>[]=[];
 const rig=body.children.reduce<Pose|undefined>((p,o)=>p??(o instanceof T.Mesh?poses.get(o.geometry):undefined),undefined);
 if(!rig)return;
 for(const mesh of body.children){
  if(!(mesh instanceof T.Mesh))continue;
  const pose=poses.get(mesh.geometry)??attachments.get(mesh.geometry);
  if(!pose)continue;
  surfaces.push(surface(mesh,pose,!!body.userData.sharedRemainsResources,rig.hinge.pivot));
 }
 const {arm,hinge:joint,end,links}=rig;
 const transforms=Array.from({length:links.length+3},()=>new T.Matrix4());
 const q=new T.Quaternion(),shift=new T.Vector3();
 let lastAge=-1,lastLand=-1,gripped=false,released=false;
 function pose(age:number,land:number,held:boolean){
  if(age===lastAge&&land===lastLand&&held===gripped)return shift;
  lastAge=age;lastLand=land;gripped=held;
  const impact=Math.sin(land*Math.PI*2)*(1-land)**2;
  const spring=response(age-.012,arm?13:10,arm?7.2:6);
  const target=arm?.53:.30;
  const angle=joint.angle+(.78*(target-joint.angle)*spring)+(arm?.19:.14)*impact;
  const bend=held||!age?0:clamp(angle,0,arm?2.45:2.16)-joint.angle;
  const distal=(arm?.18:1.32)-end.angle;
  const tip=held?0:clamp(distal,-.48,.41)*response(age-.041,16,8.2)+.18*impact;
  about(transforms[1],joint.pivot,q.setFromAxisAngle(joint.axis,bend));
  about(transforms[2],end.pivot,q.setFromAxisAngle(end.axis,tip)).premultiply(transforms[1]);
  for(let i=0;i<links.length;i++){
   const {pivot,open,parent,finger,segment}=links[i];
   // Picking a piece back up does not put the original weapon back in
   // its fingers. A second throw starts with the hand already relaxed.
   const relax=released?1:response(age-.028-.009*finger-.018*segment,17-finger*.68,9);
   const weight=clamp((finger===1?.55:.946-.021*segment)*relax-.10*impact,0,.986);
   about(transforms[i+3],pivot,q.identity().slerp(open,weight)).premultiply(transforms[parent]);
  }
  for(const deform of surfaces)deform(transforms);
  // Counter the shifting wrist/ankle so the proximal end also recoils
  // around the falling centre of mass. Never move the network origin.
  return shift.copy(end.pivot).applyMatrix4(transforms[1]).sub(end.pivot)
   .multiplyScalar(arm?-.43:-.36).applyQuaternion(body.quaternion);
 }
 return {
  flight:(age:number,land=0)=>pose(age,land,false),
  held(){released=true;pose(2,1,true);},
 };
}
