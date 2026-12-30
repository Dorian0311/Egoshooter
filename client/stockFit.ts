import * as T from 'three';
import type {Player} from '../shared/game';
import {SHOTGUN_ID} from '../shared/weapons';
import type {GaitSample} from './strideMotion';
import type {Bearing} from './millStance';
import type {ShotgunReload} from './shotgunReload';
import {rotateStrike,type StrikeMotion} from './strikeMotion';

type Fit={cap:T.Vector3;trigger:T.Vector3;support:T.Vector3;feed:T.Vector3};
function sockets(x:number,y:number,z:number,triggerY:number,foreY:number,feedY:number,feedZ:number):Fit{
 // The wrist sits behind the index knuckle. Give the supporting hand room
 // beneath the fore-end so the fingers curl around it rather than through it.
 return {cap:new T.Vector3(x,y,z),trigger:new T.Vector3(x+.047,triggerY-.047,.128),
  support:new T.Vector3(x-.062,foreY-.060,-.112),feed:new T.Vector3(x-.065,feedY,feedZ)};
}
// Local metres after prepareRealisticWeapon and the world-model half turn.
// The rear plates have different heights, widths and offsets from the bore.
const fits=new Map<number,Fit>([
 [0,sockets(-.016,-.043,.287,-.008,.011,.041,-.006)],
 [2,sockets(0,.064,.283,.001,.046,-.112,-.157)],
 [3,sockets(-.001,-.028,.246,-.011,.020,-.102,-.087)],
 [7,sockets(.004,.013,.274,-.018,.025,-.103,-.129)],
 [8,sockets(0,-.041,.280,-.012,.003,.075,-.061)],
 [9,sockets(-.010,.095,.302,-.012,.037,.086,-.080)],
 [10,sockets(0,-.043,.360,-.021,.007,-.048,-.119)],
 [12,sockets(.035,.047,.238,-.010,.025,.02,-.102)],
 [13,sockets(0,-.058,.323,-.023,.007,.055,-.065)],
 [16,sockets(0,-.063,.313,-.014,.016,.076,-.084)],
 [SHOTGUN_ID,sockets(-.016,-.043,.288,-.008,.016,.073,-.04)],
]);

// Closed-form critically damped angular response, independent of render rate.
class Spring {
 value=0;
 velocity=0;
 update(target:number,omega:number,dt:number,decay:number){
  if(dt<=0){this.velocity=0;return this.value=target;}
  const offset=this.value-target,v=this.velocity+omega*offset;
  this.velocity=(this.velocity-omega*v*dt)*decay;
  return this.value=target+(offset+v*dt)*decay;
 }
}

type Pose={
 strike?:StrikeMotion;
 player:Player;time:number;gait?:GaitSample;running:number;ready:number;reload:number;
 progress:number;lower:number;recoil:number;breath:number;grip?:T.Vector3;support?:T.Vector3;prone?:number;loading?:ShotgunReload;
};
const {clamp,lerp,smoothstep}=T.MathUtils;
const shellPinch=new T.Vector3(-.064,.084,.06);

export function createStockFit(mount:T.Group,carryAngle=.215,bearing?:Bearing){
 const pitch=new Spring(),yaw=new Spring(),roll=new Spring(),lowering=new Spring();
 const across=new T.Vector3(),front=new T.Vector3(),butt=new T.Vector3(),offset=new T.Vector3();
 const sidePoint=new T.Vector3(),feed=new T.Vector3(),pocket=new T.Vector3(),axis=new T.Vector3();
 const triggerForward=new T.Vector3(),supportForward=new T.Vector3();
 let previousTime=-Infinity,previousLife=-1,previousWeapon=-1;
 return {
  triggerForward,supportForward,
  pose(state:Pose,rightShoulder:T.Vector3,leftShoulder:T.Vector3,leftReach:number,right:T.Vector3,left:T.Vector3){
   const {player:p,time,gait,running,ready,reload,progress,lower,recoil,breath}=state;
   const fit=fits.get(p.weapon);if(!fit)return false;
   const dt=p.life!==previousLife||p.weapon!==previousWeapon||time-previousTime>280?0:(time-previousTime)*.001;
   previousTime=time;previousLife=p.life;previousWeapon=p.weapon;
   const carry=(1-ready)*(1-.59*reload),drive=gait?.drive??0;
   const sway=carry*(gait?.sway??0),rise=carry*(gait?.lift??0),twist=carry*(gait?.twist??0);
   // All three angles have the same decay over this time step.
   const response=32+21*ready,decay=dt>0?Math.exp(-response*dt):1;
   const dropDecay=response===32||dt<=0?decay:Math.exp(-32*dt);
   // The long fore-end lags the supporting shoulder. Aiming and reload
   // progressively take over from this two-handed pendulum.
   const swing=gait?.run===undefined?0:running*(1-reload);
   const tilt=pitch.update(p.pitch-lerp(bearing?.carry??carryAngle,.215,running)*carry-.313*running-.062*reload+
    .046*rise+swing*(.032*rise-.038*twist),response,dt,decay);
   const sweep=yaw.update((.46+(bearing?.sweep??0)*(1-running))*carry+.12*running+(.078+.052*swing)*twist+.32*reload,response,dt,decay);
   const cant=roll.update(.087*running+.052*sway+.39*reload+swing*(.053*sway-.027*twist),response,dt,decay);
   const prone=state.prone??0;
   mount.rotation.set(lerp(tilt,clamp(tilt,-.202,.6),prone)+.049*recoil,sweep+.126*prone*(1-ready),cant);

   // Pivot at the animated shoulder pocket.
   // The chest moves forward by over 20 cm during a full sprint.
   across.subVectors(rightShoulder,leftShoulder).normalize();
   front.set(across.z,0,-across.x).normalize();
   const drop=lowering.update(.043*carry+.085*running+.032*drive+.063*reload+.105*lower-.009*ready,32,dt,dropDecay);
   butt.copy(rightShoulder).addScaledVector(across,-.093).addScaledVector(front,.058+.073*carry-.006*recoil);
   butt.y+=breath+.014*rise-drop-.094*prone;
   butt.z+=.021*prone;
   // Brace laterally while aiming. Walking sway stays in phase with the feet.
   butt.x=lerp(.125,butt.x,running)-.005*sway;
   if(state.strike){
    const motion=state.strike;
    rotateStrike(mount,motion);
    butt.x+=motion.across*.61;butt.y+=motion.height;butt.z-=motion.advance*.52;
   }
   mount.position.copy(butt).sub(offset.copy(fit.cap).applyQuaternion(mount.quaternion));
   mount.updateMatrix();
   right.copy(state.grip??fit.trigger).applyMatrix4(mount.matrix);
   left.copy(state.support??fit.support).applyMatrix4(mount.matrix);
   triggerForward.set(-.21,.38,-.88).applyQuaternion(mount.quaternion);
   supportForward.set(.40,.60,-.82).applyQuaternion(mount.quaternion);
   // Slide along the fore-end to respect reach without pushing the stock
   // backwards through the actor's chest as the shoulders counter-rotate.
   axis.set(0,0,1).applyQuaternion(mount.quaternion);
   offset.subVectors(leftShoulder,left);
   const radial=offset.dot(axis),extra=offset.lengthSq()-leftReach*leftReach;
   if(extra>0)left.addScaledVector(axis,clamp(radial-Math.sqrt(Math.max(0,radial*radial-extra)),0,.091));
   if(reload>0&&state.loading){
    // The world mount has a half-turn and a 16 mm offset from the gun.
    const rest=state.support??fit.support;
    offset.set(-rest.x-.016,rest.y,-rest.z);
    state.loading.wrist(left,offset,shellPinch);
    left.set(-left.x-.016,left.y,-left.z).applyMatrix4(mount.matrix);
   }else if(reload>0){
    // Reach outboard of the weapon, draw at the belt and return to the
    // individual feed point (top cover or magazine well) before regripping.
    pocket.lerpVectors(rightShoulder,leftShoulder,.84);
    pocket.y-=.318;pocket.z-=.16;
    feed.copy(fit.feed).applyMatrix4(mount.matrix);
    sidePoint.copy(feed).add(offset.set(-.062,-.058,.032).applyQuaternion(mount.quaternion));
    const out=smoothstep(progress,0,.26),draw=smoothstep(progress,.31,.59);
    const seat=smoothstep(progress,.57,.70),returning=smoothstep(progress,.79,.99);
    pocket.lerp(sidePoint,draw).lerp(feed,seat);
    pocket.y-=Math.sign(fit.feed.y)*.016*Math.sin(Math.PI*smoothstep(progress,.67,.78));
    pocket.x-=.06*(Math.sin(Math.PI*out)+Math.sin(Math.PI*draw)+Math.sin(Math.PI*returning));
    const release=out*(1-returning);
    left.lerp(pocket,release);
    // Let the palm turn down and inward at the belt, then guide the
    // knuckles back onto the receiver as the elbow opens.
    axis.set(.39,fit.feed.y>0?.55:.33,-.86).applyQuaternion(mount.quaternion);
    axis.lerp(offset.set(.70,-.53,-.42),1-draw);
    supportForward.lerp(axis,release);
   }
   return true;
  },
 };
}
