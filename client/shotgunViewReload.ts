import * as T from 'three';
import type {ShotgunMotion} from './millShotgun';

const {smoothstep}=T.MathUtils;
type Axis=[number,number,number];
const align=(a:Axis,b:Axis)=>new T.Quaternion().setFromUnitVectors(new T.Vector3(...a).normalize(),new T.Vector3(...b).normalize());
const thumbRoot=align([-23,20,0],[-4,17,25]),thumbPad=align([-4,17,25],[-19,-12,16]);
const indexPad=align([4,20,-2],[18,11,1]),curlPad=align([16,14,-3],[20,-6,-2]);
/** Wrist-space grip shapes on the authored left glove. Bake them once next
 * to the aim morph so neither normals nor vertices are rebuilt while firing. */
function gripTarget(hand:T.Mesh,shape:'stock'|'pair'|'single'){
 const geometry=hand.geometry,points=geometry.getAttribute('position').clone();
 const toWrist=hand.matrix.clone().setPosition(0,0,0),toLocal=toWrist.clone().invert();
 const point=new T.Vector3(),joint=new T.Vector3(),rotation=new T.Quaternion();
 function curl(x:number,y:number,z:number,turn:T.Quaternion,amount:number){
  if(amount<=0)return;
  joint.set(x,y,z);
  point.sub(joint).applyQuaternion(rotation.identity().slerp(turn,amount)).add(joint);
 }
 for(let i=0;i<points.count;i++){
  point.fromBufferAttribute(points,i);
  // In the bind pose the distal thumb crosses over the index finger.
  const tip=point.x>.016&&point.y<.083;
  point.applyMatrix4(toWrist);
  const {x,y,z}=point;
  if(shape==='stock'){
   if(x>-.074||tip){
    // Lay the thumb alongside the wood, clear of the two barrels.
    const yaw=1.27*smoothstep(y,.008,.056)*smoothstep(-x,.007,.03);
    const c=Math.cos(yaw),s=Math.sin(yaw),dx=x+.024,dz=z-.041;
    point.x=c*dx+s*dz-.024+.0033*smoothstep(y,0,.016)*(1-smoothstep(y,.026,.046))*smoothstep(-x,.015,.037);
    point.z=c*dz-s*dx+.041;
    point.y-=.008*smoothstep(y,.028,.072);
   }else{
    const roll=.582*smoothstep(y,.005,.039),c=Math.cos(roll),s=Math.sin(roll);
    point.x=c*(x+.111)-s*(y-.012)-.111;
    point.y=c*(y-.012)+s*(x+.111)+.012;
   }
  }else{
   // Rotate around the actual phalanx joints. The distal thumb crosses
   // over the index along the shell axis, keeping the two pads apart.
   const thumb=x>-.074||tip;
   if(thumb){
    curl(-.039,.027,.051,thumbRoot,smoothstep(y,.015,.037)*smoothstep(-x,.007,.03));
    curl(-.043,.044,.076,thumbPad,smoothstep(y,.039,.056)*smoothstep(-x,.048,.064));
   }else if(z>.052){
    curl(-.109,.024,.061,indexPad,smoothstep(y,.015,.035));
   }else{
    curl(-.105,.039,z,curlPad,smoothstep(y,.028,.047));
   }
   if(shape==='single')point.x+=(thumb?-1:1)*.0171*smoothstep(y,-.025,.007)*smoothstep(-x,.007,.034);
  }
  point.applyMatrix4(toLocal);
  points.setXYZ(i,point.x,point.y,point.z);
 }
 const shaped=new T.BufferGeometry().setAttribute('position',points).setIndex(geometry.index);
 shaped.computeVertexNormals();
 const targets=geometry.morphAttributes.position??=[],index=targets.length;
 targets.push(points);
 (geometry.morphAttributes.normal??=[]).push(shaped.getAttribute('normal'));
 return index;
}

export function createShotgunViewReload(model:T.Group,move:ShotgunMotion){
 const hand=model.getObjectByName('hand-l'),sleeve=model.getObjectByName('view-sleeve-l');
 if(!(hand instanceof T.Mesh)||!sleeve)return move;
 hand.updateMatrix();
 const stock=gripTarget(hand,'stock'),pair=gripTarget(hand,'pair'),single=gripTarget(hand,'single');
 hand.updateMorphTargets();hand.geometry.computeBoundingSphere();
 const rest=hand.position.clone(),grip=hand.quaternion.clone();
 const shellOffset=new T.Vector3(-.074,.013,.053);
 const arm=sleeve.position.clone().sub(rest),cuff=sleeve.quaternion.clone();
 const update=(progress:number,ammo:number)=>{
  const pose=move(progress,ammo);
  pose.wrist(hand.position,rest,shellOffset);
  hand.quaternion.multiplyQuaternions(pose.handRotation,grip);
  const weights=hand.morphTargetInfluences!;
  weights[stock]=1-pose.contact;
  weights[pair]=ammo===0?pose.hold:0;
  weights[single]=ammo===1?pose.hold:0;
  sleeve.position.copy(arm).applyQuaternion(pose.handRotation).add(hand.position);
  sleeve.quaternion.multiplyQuaternions(pose.handRotation,cuff);
 };
 update(0,0);return update;
}
