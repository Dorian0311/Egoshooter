import type {Game,Player} from './game';
import {armCount,isCrawling} from './injuries';
import {weapons,type WeaponId} from './weapons';
import {nearbyBoxes} from './boxIndex';
import {ground,withinPlayArea,type World} from './world';
import {rockBlocks} from './rocks';

export type AlternateAttack='strike'|'salvo';
export type Strike={started:number;weapon:WeaponId;yaw:number;pitch:number;resolved?:boolean};
export type Stagger={started:number;x:number;z:number;progress?:number};
export const STAGGER_MS=270;
export const SALVO_RECOVERY=925;

const grip={contact:166,duration:540,reach:1.28,damage:27,push:.32};
const stock={contact:210,duration:690,reach:1.68,damage:38,push:.58};
const heavy={contact:245,duration:800,reach:1.72,damage:44,push:.67};

export function strikeProfile(weapon:WeaponId){
 const kind=weapons[weapon].kind;
 return kind==='pistol'?grip:kind==='lmg'||kind==='shotgun'?heavy:stock;
}

export function canAlternate(p:Player,now:number){
 return p.connected&&!p.departed&&p.hp>0&&!p.downedUntil&&!p.treatment&&!p.takedown&&
  !p.heldPart&&!p.carriedCorpse&&!p.reloadAt&&!p.strike&&p.weapon!==4&&
  p.fireAt<=now&&p.throwAt<=now&&(p.rocketReadyAt??0)<=now&&!p.sprinting&&
  armCount(p)>=(weapons[p.weapon].kind==='pistol'?1:2);
}

export function beginStrike(game:Game,p:Player){
 const now=game.state.now;
 if(!canAlternate(p,now)||!p.grounded||isCrawling(p)||game.state.phase!=='playing'||game.state.operation.paused)return false;
 p.strike={started:now,weapon:p.weapon,yaw:p.yaw,pitch:p.pitch};
 p.fireAt=now+strikeProfile(p.weapon).duration;
 p.protectedUntil=0;
 game.emit({type:'melee',variant:'strike',id:p.id,weapon:p.weapon,at:now});
 return true;
}

// The swing commits to its initial arc. Check current positions at contact
// so a sidestep or a passing obstacle can still prevent the hit.
export function advanceStrike(game:Game,p:Player){
 const a=p.strike;if(!a)return;
 const s=game.state,profile=strikeProfile(a.weapon),age=s.now-a.started;
 if(!p.connected||!p.hp||p.downedUntil||p.takedown||p.treatment||p.weapon!==a.weapon||p.heldPart||
    p.carriedCorpse||isCrawling(p)||!p.grounded||armCount(p)<(profile===grip?1:2)||age>=profile.duration){
  p.strike=undefined;return;
 }
 if(a.resolved||age<profile.contact)return;
 a.resolved=true;
 const yaw=a.yaw+Math.max(-.36,Math.min(.36,Math.atan2(Math.sin(p.yaw-a.yaw),Math.cos(p.yaw-a.yaw))));
 const pitch=Math.max(-.95,Math.min(.78,a.pitch)),dx=-Math.sin(yaw),dz=-Math.cos(yaw);
 const y=p.y+(p.crouching?.84:1.32),o=[p.x,y,p.z];
 let best=profile.reach,contact:[number,number,number]|undefined,target:Player|undefined;
 for(const q of game.operation.actors()){
  if(q===p||!q.hp||!q.connected||q.departed)continue;
  const x=q.x-p.x,z=q.z-p.z,cy=q.y+(isCrawling(q)?.39:q.crouching?.79:1.16);
  const d=Math.hypot(x,cy-y,z);
  if(d<.02||d>best||((x*dx+z*dz)*Math.cos(pitch)+(cy-y)*Math.sin(pitch))<.70*d)continue;
  const ray=[x/d,(cy-y)/d,z/d];
  if(game.operation.obstacleDistance(o,ray,.04,d)<d-.01)continue;
  best=d;target=q;contact=[q.x-.16*ray[0],cy,q.z-.16*ray[2]];
 }
 if(!target||!contact||target.team===p.team||target.kind==='resident'||target.takedown)return;
 const hp=target.hp;
 if(game.operation.damage(target,p.id,a.weapon,profile.damage,'body',contact,false,p,target,'strike')&&
    target.hp>0&&target.hp<hp&&target.grounded&&!isCrawling(target)){
  target.stagger={started:s.now,x:dx*profile.push,z:dz*profile.push};
 }
}

// Integrate a short horizontal impulse on the same timeline on server and
// local predictor. Sweep in substeps even if several packets arrive together.
export function applyStagger(p:Player,world:World,now:number){
 const pulse=p.stagger;if(!pulse)return;
 if(!p.hp||!p.connected||!p.grounded||p.takedown||isCrawling(p)){p.stagger=undefined;return;}
 // Use the amount actually consumed, including when a tick is late or an
 // older input is replayed on top of a newly confirmed player position.
 const progress=1-Math.pow(1-Math.min(1,Math.max(0,(now-pulse.started)/STAGGER_MS)),3);
 const amount=progress-(pulse.progress??0);
 if(amount<=0)return;
 p.stagger=progress>=1?undefined:{...pulse,progress};
 const x=pulse.x*amount,z=pulse.z*amount,n=Math.ceil(Math.hypot(x,z)/.055),r=.34,h=p.crouching?1.15:1.75;
 const boxes=nearbyBoxes(world.boxes,p.x-1.1,p.z-1.1,p.x+1.1,p.z+1.1);
 for(let i=0;i<n;i++){
  const tx=p.x+x/n,tz=p.z+z/n;
  if(!withinPlayArea(tx,tz,world)||ground(tx,tz,world,boxes)>p.y+.26||boxes.some(b=>b.kind==='rock'?
   rockBlocks(b,tx,p.y,tz,h,r):p.y+h>b.y-b.h*.5+.04&&p.y<b.y+b.h*.5-.29&&
   Math.abs(tx-b.x)<b.w*.5+r&&Math.abs(tz-b.z)<b.d*.5+r)){
   p.stagger=undefined;break;
  }
  p.x=tx;p.z=tz;
 }
}
