import * as T from 'three';
import {proneOffset} from '../shared/remains';

const xAxis=new T.Vector3(1,0,0);
const enter=new T.Quaternion().setFromAxisAngle(xAxis,Math.PI/2);
const leave=enter.clone().invert();
export const proneHeight=.25;
const origin=new T.Vector3(0,proneHeight,proneOffset);
const ease=T.MathUtils.smoothstep;

// A support hand can still be on the rifle as the chest folds. Project
// the swept palm above the floor, rotating about the elbow while preserving
// the absolute wrist orientation and the authored finger contacts.
function floorHand(bones:Map<string,T.Bone>,side:string){
 const elbow=bones.get('lowerarm01.'+side)!,wrist=bones.get('wrist.'+side)!;
 const chain:T.Bone[]=[];
 for(let b:T.Object3D=wrist;b instanceof T.Bone;b=b.parent!)chain.unshift(b);
 const tips=Array.from({length:5},(_,i)=>bones.get('finger'+(i+1)+'-3.'+side)!);
 const origin=new T.Vector3(),hand=new T.Vector3(),tip=new T.Vector3(),target=new T.Vector3();
 const q=new T.Quaternion(),lowerParent=new T.Quaternion(),wristParent=new T.Quaternion();
 const correction=new T.Quaternion(),local=new T.Quaternion();
 return (floor:number)=>{
  q.identity();hand.set(0,0,0);
  for(const b of chain){
   hand.add(tip.copy(b.position).applyQuaternion(q));
   if(b===elbow){origin.copy(hand);lowerParent.copy(q);}
   if(b===wrist)wristParent.copy(q);
   q.multiply(b.quaternion);
  }
  let bottom=hand.z-.072;
  for(const digit of tips){
   // Track a point beyond the last pivot, under the fingertip pad.
   tip.copy(digit.position).multiplyScalar(.64);
   for(let b:T.Object3D=digit;b!==wrist;b=b.parent!)tip.applyQuaternion(b.quaternion).add(b.position);
   bottom=Math.min(bottom,hand.z+tip.applyQuaternion(q).z-.014);
  }
  if(bottom>=floor)return;
  hand.sub(origin);
  const reach=hand.length(),z=Math.min(reach-.0001,hand.z+floor-bottom);
  const scale=Math.sqrt(Math.max(0,reach*reach-z*z))/Math.max(.0001,Math.hypot(hand.x,hand.y));
  target.set(hand.x*scale,hand.y*scale,z);
  correction.setFromUnitVectors(hand.normalize(),target.normalize());
  elbow.quaternion.premultiply(local.copy(lowerParent).invert().multiply(correction).multiply(lowerParent));
  wrist.quaternion.copy(wristParent.premultiply(correction).invert().multiply(q));
 };
}

// The standing and carried bodies use the same local axes. Bake the front
// resting pose in that frame as well, so pickups, injuries and fabric marks
// keep their usual coordinates.
export function createProneRest(bones:Map<string,T.Bone>,right:boolean,field=false,short=false){
 const root=bones.get('root')!,sign=right?1:-1;
 const hem=field&&!short?.069:0;
 const start=new T.Vector3(),end=new T.Vector3(0,.873,.052+hem);
 const joints:{bone:T.Bone;from:T.Quaternion;rest:T.Quaternion;delay:number}[]=[];
 const q=(x:number,y=0,z=0)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z));
 const add=(name:string,rest:T.Quaternion,delay=0)=>{
  const bone=bones.get(name);
  if(bone)joints.push({bone,rest,from:new T.Quaternion(),delay});
 };
 add('root',q(0));
 add('spine05',q(-.043-4.1*hem));add('spine04',q(.04+.45*hem));add('spine03',q(.021+2.55*hem));
 add('spine02',q(-.067+.19*hem,0,.033*sign),.04);add('spine01',q(-.211+.75*hem+(field?.103:0),.025*sign),.07);
 add('neck01',q(-.078+(field?.036:0),.286*sign),.09);
 add('neck02',q(.041,.185*sign),.125);add('neck03',q(.022,.146*sign),.15);
 add('head',q(.007,.58*sign),.19);
 const arms=[floorHand(bones,'L'),floorHand(bones,'R')];
 const torso=joints.slice(1,6).reduce((out,j)=>out.multiply(j.rest),new T.Quaternion());
 const knees=[bones.get('upperleg01.L')!,bones.get('upperleg01.R')!];
 for(const side of ['L','R']){
  const s=side==='L'?-1:1,open=sign===s;
  // The outer knee opens at the hip. Preserve the boot contact as
  // its yaw changes and the heavier coat lifts the pelvis.
  const tuck=(open?.058:.003)+hem*2.7;
  add('upperleg01.'+side,q(.308+tuck,open?-.285*s:-.128*s,.18*s));
  add('lowerleg01.'+side,q(-.508-tuck+(open?.019:0)-(short?.053:0),.16*s,-.106*s));
  add('foot.'+side,q(.098,-.091*s,.039*s),.025);
  add('clavicle.'+side,q(0));
  // Rotate each arm around the elbow crease as the forearms slide apart.
  const upper=q(.39,.355*s,.34*s),lower=q(2.15,.73*s,-.227*s);
  const local=new T.Vector3(.17*s,-.195,.002).applyQuaternion(upper).normalize();
  const axis=new T.Vector3((open?.198:.221)*s,open?.132:.079,(open?-.082:-.093)-(field?.018:0)).normalize();
  upper.premultiply(new T.Quaternion().setFromUnitVectors(local,axis));
  local.set(.136*s,-.128,-.192).applyQuaternion(lower).normalize();
  axis.set(-s*(open?.131:.095),open?.234:.25,-.015).normalize();
  lower.premultiply(new T.Quaternion().setFromUnitVectors(local,axis));
  const roll=q(-.24,.163*s,.32*s),wrist=q(1.243,.734*s,.855*s);
  add('upperarm01.'+side,torso.clone().invert().multiply(upper));
  add('lowerarm01.'+side,upper.clone().invert().multiply(lower),.038);
  add('lowerarm02.'+side,roll,.065);
  add('wrist.'+side,lower.multiply(roll).invert().multiply(wrist),.097);
  for(let i=1;i<=5;i++)for(let j=1;j<=3;j++){
   const thumb=i===1;
   add('finger'+i+'-'+j+'.'+side,j===1?
    (thumb?q(.385,-s*.627,-s*.049):q(.41+.04*(i-2),s*(i-3)*.125,s*.23)):
    q(.052,.01*s,.048*s),.12+j*.026);
  }
 }
 let active=false,fabric=1;
 return {
  capture(){
   if(active)return;
   for(const j of joints)j.from.copy(j.bone.quaternion);
   // Invert the parent's new pitch and offset, keeping the previous crawl
   // stance continuous on the first frame even when the actor was turning.
   start.copy(root.position).sub(origin).applyQuaternion(enter);fabric=1;
   joints[0].from.premultiply(enter);active=true;
  },
  releaseCloth(t:number){
   // Remove only this frame's share of the residual drape. This keeps
   // the last floor contact when the active simulation goes to sleep.
   const next=1-ease(t,.23,.84),step=fabric?1-next/fabric:1;
   fabric=next;
   return Math.max(0,step);
  },
  apply(t:number){
   const progress=ease(t,0,.92),rebound=ease(t,.58,.77)*(1-ease(t,.77,.94));
   root.position.lerpVectors(start,end,progress);
   root.position.z+=.009*rebound;
   for(const j of joints){
    const u=ease(t,j.delay,.78+j.delay);
    j.bone.quaternion.slerpQuaternions(j.from,j.rest,u);
   }
   // Keep the arc of both boots above the floor as the hips settle.
   const flex=Math.sin(Math.PI*progress)*(hem?.008:.003);
   for(const thigh of knees)thigh.rotateX(-flex);
   if(t>0)for(const project of arms)project(.006-proneHeight);
   if(rebound)bones.get('neck01')?.rotateX(.048*rebound);
  },
  restore(){
   if(!active)return;
   for(const j of joints)j.bone.quaternion.copy(j.from);
   root.position.copy(start).applyQuaternion(leave).add(origin);
   root.quaternion.premultiply(leave);
   active=false;
  }
 };
}
