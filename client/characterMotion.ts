import * as T from 'three';
import type {Player} from '../shared/game';
import {isCrawling} from '../shared/injuries';
import {solveArm,type ArmChain} from './actorEquipment';
import {createStrideMotion} from './strideMotion';
export type MotionName='idle'|'walk'|'jog'|'sprint'|'crouchIdle'|'crouchWalk'|'air'|'land';
type MotionClip={duration:number;times:number[];rotations:Record<string,number[]>;rootPositions:number[]};
export type MotionLibrary={version:number;fps:number;clips:Record<MotionName,MotionClip>};
let library:Promise<MotionLibrary|undefined>|undefined;
export function loadMotionLibrary(){return library??=fetch('/shooter/animations/locomotion.json').then(async response=>{if(!response.ok)throw Error('Character motion unavailable');return await response.json() as MotionLibrary;}).catch(error=>{console.warn('Motion asset unavailable; keeping fallback movement',error);return undefined;});}

/** Imported pose clips blended independently of authoritative movement/aim. */
export function createCharacterMotion(root:T.Group,bones:Map<string,T.Bone>,data:MotionLibrary,civilian=false,aimBones?:ReadonlySet<string>,workBoot=false){
 const mixer=new T.AnimationMixer(root),actions=new Map<MotionName,T.AnimationAction>();
 for(const [name,clip]of Object.entries(data.clips) as [MotionName,MotionClip][]){
  const tracks:T.KeyframeTrack[]=[];
  for(const [boneName,values]of Object.entries(clip.rotations)){
   const bone=bones.get(boneName);if(!bone||aimBones?.has(boneName)||!civilian&&/^(clavicle|upperarm|lowerarm|wrist)/.test(boneName))continue;
   tracks.push(new T.QuaternionKeyframeTrack(bone.uuid+'.quaternion',clip.times,values));
  }
  const hip=bones.get('root');if(hip)tracks.push(new T.VectorKeyframeTrack(hip.uuid+'.position',clip.times,clip.rootPositions));
  const action=mixer.clipAction(new T.AnimationClip(name,clip.duration,tracks));action.enabled=true;action.setEffectiveWeight(1);
  if(name==='land'){action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;}
  actions.set(name,action);
 }
 const hips=bones.get('root'),authoredHips=hips?.quaternion.clone(),headingRotation=new T.Quaternion(),leanRotation=new T.Quaternion(),up=new T.Vector3(0,1,0),sideAxis=new T.Vector3(0,0,1),pitchAxis=new T.Vector3(1,0,0);
 const legs:ArmChain[]=[];
 for(const side of ['L','R']){
  const upper=bones.get(`upperleg01.${side}`),lower=bones.get(`lowerleg01.${side}`),hand=bones.get(`foot.${side}`);
  if(upper&&lower&&hand)legs.push({upper,lower,hand});
 }
 const stride=hips&&legs.length===2&&!civilian&&bones.has('spine01')?createStrideMotion(root,hips,legs,workBoot,workBoot?samplePose:undefined):undefined;
 const anchor=new T.Vector3(),sole=new T.Vector3(),otherSole=new T.Vector3(),goal=new T.Vector3(),pole=new T.Vector3();
 const footRotation=new T.Quaternion(),inverseParent=new T.Quaternion();
 const authored=Array.from({length:3},()=>new T.Quaternion());
 let planted:ArmChain|undefined,corrected:ArmChain|undefined,contact=0;
 let current:MotionName='idle',speed=0,lastX=0,lastZ=0,initialized=false,wasGrounded=true,landing=0,heading=0,lean=0,braking=0,reverse=false;
 actions.get(current)?.play();
 function samplePose(step:number,phase?:number){
  if(phase!==undefined){
   // The pelvis and spine must follow the actual two-foot cycle. Keep the
   // mixer's clock running for crossfades while distance drives clip time.
   const action=actions.get(current)!;
   action.time=phase*action.getClip().duration;
   action.setEffectiveTimeScale(0);
  }
  // Mixer bindings can skip unchanged keys. Undo the previous additive turn.
  if(hips&&authoredHips)hips.quaternion.copy(authoredHips);
  mixer.update(step);
  if(hips&&authoredHips){
   authoredHips.copy(hips.quaternion);
   hips.quaternion.premultiply(headingRotation.setFromAxisAngle(up,heading));
   hips.quaternion.premultiply(leanRotation.setFromAxisAngle(sideAxis,lean));
   if(!stride)hips.quaternion.premultiply(leanRotation.setFromAxisAngle(pitchAxis,braking));
  }
 }
 return {gait:stride?.gait,update(player:Player,position:{x:number;z:number},dt:number,now?:number){
  const step=Math.max(.001,Math.min(.1,dt)),dx=initialized?position.x-lastX:0,dz=initialized?position.z-lastZ:0;
  initialized=true;lastX=position.x;lastZ=position.z;
  const distance=Math.hypot(dx,dz),measured=Math.min(8,distance/step),previousSpeed=speed;speed+=(measured-speed)*(1-Math.exp(-step*14));
  const touchedDown=!wasGrounded&&player.grounded;
  const stopping=previousSpeed>1.35&&measured<.18&&!planted;
  if(touchedDown)landing=.19;
  wasGrounded=player.grounded;landing=Math.max(0,landing-step);
  if(corrected){
   corrected.upper.quaternion.copy(authored[0]);corrected.lower.quaternion.copy(authored[1]);corrected.hand.quaternion.copy(authored[2]);
   corrected=undefined;
  }
  stride?.restore(!player.grounded);
  // The stride solver finishes the free step itself. On a hard stop fade
  // directly to rest without replaying the run and walk startup poses.
  const moving=speed>.2&&(!stride||measured>.08);
  const groundFactor=player.grounded&&!player.crouching?1:0;
  const brakeTarget=groundFactor*T.MathUtils.clamp((previousSpeed-speed)/step*.007,0,.12);
  braking+=(brakeTarget-braking)*(1-Math.exp(-step*14));
  const sprint=speed>5.2||(!workBoot&&player.sprinting);
  const next:MotionName=!player.grounded?'air':landing>0&&!moving?'land':player.crouching?(moving?'crouchWalk':'crouchIdle'):moving?(sprint?'sprint':speed>2.4?'jog':'walk'):'idle';
  if(next!==current){
   const outgoing=actions.get(current)!,incoming=actions.get(next)!;
   outgoing.fadeOut(.16);incoming.reset();
   // Both running clips lead with the same leg. Preserve its stride phase
   // when switching speed so the crossfade does not restart the opposite step.
   if((current==='jog'&&next==='sprint')||(current==='sprint'&&next==='jog')){
    incoming.time=outgoing.time/outgoing.getClip().duration*incoming.getClip().duration;
   }
   incoming.setEffectiveWeight(1).fadeIn(.16).play();current=next;
  }
  // Calibrated on the retargeted boot's ground-contact phase in metres per clip second.
  const action=actions.get(current)!,nominal=current==='walk'?.95:current==='jog'?4.8:current==='sprint'?6.2:current==='crouchWalk'?1.6:0;
  const sn=Math.sin(player.yaw),cs=Math.cos(player.yaw);
  const forwardSpeed=-(dx*sn+dz*cs)/step;
  const travelling=measured>.12,across=travelling?(dx*cs-dz*sn)/distance:0;
  const lateral=workBoot?T.MathUtils.smoothstep(Math.abs(across),.82,.98):0;
  // Keep the current foot lead when a mostly sideways step drifts slightly
  // forward or back. A fixed speed threshold alone flips the hips at fast strafing speeds.
  const reverseThreshold=Math.max(.25,.30*measured);
  if(forwardSpeed < -reverseThreshold)reverse=true;
  else if(forwardSpeed > reverseThreshold||!moving)reverse=false;
  else if(stride&&Math.abs(heading)>.5&&measured>.25){
   // Reversing a strafe need not swing both knees through a half turn.
   reverse=across*heading>0;
  }
  let direction=travelling?Math.atan2(-dx,-dz)-player.yaw:0;
  direction=Math.atan2(Math.sin(direction),Math.cos(direction));
  if(reverse&&travelling)direction-=Math.sign(direction||1)*Math.PI;
  // Keep the pelvis facing the same way as the knees during a shuffle.
  const limit=stride?1.33:1.25;
  const target=travelling?T.MathUtils.lerp(T.MathUtils.clamp(direction,-limit,limit),-.35*across,lateral):0;
  const turn=target-heading;
  heading+=T.MathUtils.clamp(turn*(1-Math.exp(-step*12)),-step*8,step*8);
  const leanTarget=groundFactor*T.MathUtils.clamp(turn*speed*.06,-.17,.17);
  lean+=(leanTarget-lean)*(1-Math.exp(-step*13));
  if(!workBoot||!stride){
   action.setEffectiveTimeScale(nominal?T.MathUtils.clamp(speed/nominal,.65,current==='walk'?1.85:1.6)*(reverse?-1:1):1);
   samplePose(step);
  }
  if(stride){
   stride.update(player,step,dx,dz,speed,heading,reverse,player.grounded&&!isCrawling(player)&&player.hp>0,lateral,now);
   return;
  }
  if(!groundFactor||isCrawling(player)||!player.hp||measured>2.7&&!touchedDown){planted=undefined;contact=0;return;}
  if((touchedDown||stopping)&&legs.length===2){
   legs[0].hand.getWorldPosition(sole);legs[1].hand.getWorldPosition(otherSole);
   planted=sole.y<=otherSole.y?legs[0]:legs[1];
   anchor.copy(planted===legs[0]?sole:otherSole);
   contact=.18;
  }
  if(planted&&contact>0){
   planted.hand.getWorldPosition(sole);
   if(sole.distanceToSquared(anchor)>.23**2){planted=undefined;contact=0;return;}
   authored[0].copy(planted.upper.quaternion);authored[1].copy(planted.lower.quaternion);authored[2].copy(planted.hand.quaternion);
   planted.hand.getWorldQuaternion(footRotation);
   goal.copy(sole).lerp(anchor,T.MathUtils.smoothstep(contact,0,.12));
   planted.lower.getWorldPosition(pole);
   solveArm(planted,goal,pole);
   planted.hand.parent?.getWorldQuaternion(inverseParent);
   planted.hand.quaternion.copy(inverseParent.invert().multiply(footRotation));
   corrected=planted;
   contact=Math.max(0,contact-step);
   if(contact===0)planted=undefined;
  }
 },dispose(){mixer.stopAllAction();mixer.uncacheRoot(root);},state:()=>current,groundYaw:()=>heading};
}
