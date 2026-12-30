import * as T from 'three';
import {SHOTGUN_ID,weapons} from '../shared/weapons';
import {shotgunCycle} from './shotgunCycle';

const {smoothstep,clamp}=T.MathUtils;
const hinge=new T.Vector3(0,.018,.141),lateral=new T.Vector3(1,0,0);
const reloadSeconds=weapons[SHOTGUN_ID].reload/1000;
const release=[.606,.619],{seat}=shotgunCycle;
const advance=(progress:number)=>.023+.48*(progress-release[0]);

/** Local to the gun, shared by the break action, gloved view hands and world IK. */
export class ShotgunReload{
 readonly center=new T.Vector3();
 readonly rotation=new T.Quaternion();
 readonly barrel=new T.Quaternion();
 readonly handRotation=new T.Quaternion();
 readonly scratch=new T.Vector3();
 readonly roll=new T.Euler();
 angle=0;
 contact=0;
 hold=0;
 single=false;
 lower=0;
 update(progress:number,ammo:number){
  const open=smoothstep(progress,.06,.26)*(1-smoothstep(progress,.79,shotgunCycle.closed));
  this.angle=.708*open;
  this.barrel.setFromAxisAngle(lateral,this.angle);
  this.contact=smoothstep(progress,.167,.355)*(1-smoothstep(progress,.77,.914));
  this.hold=smoothstep(progress,.351,.444)*(1-smoothstep(progress,.619,.675));
  this.single=ammo===1;
  // Clear the wood vertically before carrying the palm around the stock.
  this.lower=.104*(smoothstep(progress,.091,.18)*(1-smoothstep(progress,.213,.314))+
   smoothstep(progress,.787,.87)*(1-smoothstep(progress,.91,.988)));
  if(this.contact===0){
   this.handRotation.copy(this.barrel);
   return;
  }
  const up=smoothstep(progress,.441,.591),back=smoothstep(progress,.619,.702);
  const clear=smoothstep(progress,.658,.757);
  // Stay behind the chamber with both noses until the axes are collinear.
  const along=advance(clamp(progress,.552,.619))-.082*back;
  this.center.set(ammo===1 ? .0171 : 0,.053,along).sub(hinge).applyQuaternion(this.barrel).add(hinge);
  this.center.x+=.198*(1-up)+.181*clear;
  this.center.y-=.40*(1-up)**2-.048*Math.sin(Math.PI*up)+.167*clear;
  this.center.z+=.058*(1-up)+.075*clear;
  this.rotation.setFromEuler(this.roll.set(this.angle-.48*(1-up)-.45*clear,-.39*(1-up)-.3*clear,.25*(1-up)+.24*clear));
  this.handRotation.copy(this.barrel).slerp(this.rotation,this.contact);
 }
 wrist(out:T.Vector3,rest:T.Vector3,offset:T.Vector3){
  out.copy(rest).sub(hinge).applyQuaternion(this.barrel).add(hinge);
  if(this.contact>0){
   this.scratch.copy(offset).applyQuaternion(this.rotation).negate().add(this.center);
   out.lerp(this.scratch,this.contact);
   out.x+=.049*Math.sin(Math.PI*this.contact);
  }
  out.y-=this.lower;
  return out;
 }
 shell(shell:T.Object3D,index:number,progress:number,ammo:number){
  const side=index?1:-1,spent=index>=ammo;
  shell.visible=this.angle>.0056;
  if(!shell.visible)return;
  shell.rotation.set(0,0,0);
  shell.position.set(side*.0171,.053,.087);
  if(!spent)return;
  if(progress<.446){
   const kick=shotgunCycle.eject[index];
   const dt=Math.max(0,progress-kick)*reloadSeconds;
   // The extractor first lifts the case along the bore. It only tumbles
   // once clear of the chamber. Gravity acts in gun space, before the hinge.
   shell.position.z-=.043*smoothstep(progress,kick-.063,kick)+.96*Math.min(dt,.024);
   if(dt>.024){
    const t=dt-.024;
    shell.position.sub(hinge).applyQuaternion(this.barrel).add(hinge);
    shell.position.x+=side*(.43+.06*index)*t;
    shell.position.y+=t*(1.9+.11*index-4.905*t);
    shell.position.z-=t*(1.36+.07*index);
    shell.quaternion.copy(this.barrel).invert();
    shell.position.sub(hinge).applyQuaternion(shell.quaternion).add(hinge);
    shell.rotation.set(-t*(16.2+index),side*t*8.15,side*t*5.7);
   }
   shell.visible=progress<.439;
  }else if(progress<=release[index]){
   shell.position.set(ammo===1?0:side*.0171,0,0).applyQuaternion(this.rotation).add(this.center);
   shell.quaternion.copy(this.barrel).invert();
   shell.position.sub(hinge).applyQuaternion(shell.quaternion).add(hinge);
   shell.quaternion.multiply(this.rotation);
  }else if(progress<seat[index]){
   const elapsed=(progress-release[index])*reloadSeconds,duration=(seat[index]-release[index])*reloadSeconds;
   const distance=.087-advance(release[index]);
   // Initial impulse from the fingers plus gravity along the open barrel.
   shell.position.z=advance(release[index])+elapsed*(distance/duration+4.905*Math.sin(this.angle)*(elapsed-duration));
  }
 }
}
