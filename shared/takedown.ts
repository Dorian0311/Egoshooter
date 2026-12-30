import type {Game,Player} from './game';
import {armCount,isCrawling} from './injuries';
import {KNIFE_ID,weapons} from './weapons';
import {nearbyBoxes} from './boxIndex';
import {ground,withinPlayArea,type World} from './world';
import {isTimeTravel,supportsCloseCombat} from './combatMaps';
import {rockSurface} from './rocks';

export const TAKEDOWN_CUT=1260,TAKEDOWN_END=2740;
export type Takedown={
 source:string;sourceLife:number;target:string;targetLife:number;started:number;
 fromX:number;fromZ:number;fromYaw:number;fromPitch:number;
 x:number;y:number;z:number;yaw:number;aside:number;cut?:boolean;
};
const distance=.46;
const ease=(t:number)=>t<=0?0:t>=1?1:t*t*(3-2*t);

// Test the whole swept capsule, including the space to stand up. The
// server and the local prompt use the same closed doors and cover boxes.
function clearPath(p:Pick<Player,'x'|'y'|'z'>,v:Player,world:World,aside=0){
 const endX=v.x+distance*Math.sin(v.yaw)+aside*Math.cos(v.yaw);
 const endZ=v.z+distance*Math.cos(v.yaw)-aside*Math.sin(v.yaw);
 if(!withinPlayArea(endX,endZ,world))return false;
 const r=.34;
 const boxes=nearbyBoxes(world.boxes,Math.min(p.x,endX,v.x)-r,Math.min(p.z,endZ,v.z)-r,
  Math.max(p.x,endX,v.x)+r,Math.max(p.z,endZ,v.z)+r);
 // The sequence locks the feet in height. Check the approach and the
 // sidestep on terrain, bridge edges and upper floors before locking it.
 if(isTimeTravel(world.id)){
  const steps=Math.max(1,Math.ceil(Math.hypot(endX-p.x,endZ-p.z)/.15));
  for(let i=1;i<=steps;i++){
   const x=p.x+(endX-p.x)*i/steps,z=p.z+(endZ-p.z)*i/steps;
   let floor=ground(x,z,world,boxes);
   for(const b of boxes){
    if(Math.abs(x-b.x)>=b.w*.5+r||Math.abs(z-b.z)>=b.d*.5+r)continue;
    const top=b.kind==='rock'?rockSurface(b,x,z):b.y+b.h*.5;
    if(top<=p.y+.04)floor=Math.max(floor,top);
   }
   if(Math.abs(floor-p.y)>.18)return false;
  }
 }
 function intersects(x:number,z:number,dx:number,dz:number,width:number,depth:number){
  let near=0,far=1;
  if(Math.abs(dx)<1e-8){if(Math.abs(x)>width)return false;}
  else{
   const a=(-width-x)/dx,b=(width-x)/dx;
   near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));
  }
  if(Math.abs(dz)<1e-8){if(Math.abs(z)>depth)return false;}
  else{
   const a=(-depth-z)/dz,b=(depth-z)/dz;
   near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));
  }
  return near<=far;
 }
 for(const b of boxes){
  if(b.y+b.h*.5<=Math.min(v.y,p.y)+.04||b.y-b.h*.5>=Math.max(p.y,v.y)+1.78)continue;
  if(intersects(p.x-b.x,p.z-b.z,endX-p.x,endZ-p.z,b.w*.5+r,b.d*.5+r)||
     intersects(p.x-b.x,p.z-b.z,v.x-p.x,v.z-p.z,b.w*.5+.09,b.d*.5+.09))return false;
 }
 return true;
}
function available(p:Player){
 return p.connected&&p.hp>0&&!p.departed&&!p.takedown&&!p.strike&&!p.stagger&&!p.carriedCorpse&&!p.heldPart&&p.grounded&&!isCrawling(p);
}
export function takedownTarget(p:Player,players:readonly Player[],world:World,now:number,yaw=p.yaw){
 if(!supportsCloseCombat(world.id)||!p.crouching||p.sprinting||!available(p)||p.treatment||p.reloadAt||p.throwAt>now||
    armCount(p)<2||p.kind!=='human')return;
 let nearest=weapons[KNIFE_ID].range,result:Player|undefined;
 for(const v of players){
  if(p===v||p.id===v.id||v.team===p.team||v.kind==='resident'||!available(v)||v.protectedUntil>now||Math.abs(p.y-v.y)>.18)continue;
  const dx=v.x-p.x,dz=v.z-p.z,len=Math.hypot(dx,dz);
  if(len>nearest||len<.22||-Math.sin(yaw)*dx-Math.cos(yaw)*dz<.65*len||
     -Math.sin(v.yaw)*dx-Math.cos(v.yaw)*dz<.62*len||!clearPath(p,v,world))continue;
  nearest=len;result=v;
 }
 return result;
}
export function startTakedown(game:Game,p:Player,id:string){
 const s=game.state;
 if(s.phase!=='playing'||s.operation.paused)return false;
 const v=takedownTarget(p,s.players,game.world(),s.now);
 if(!v||v.id!==id)return false;
 const base={x:v.x+distance*Math.sin(v.yaw),y:v.y,z:v.z+distance*Math.cos(v.yaw)};
 const aside=clearPath(base,v,game.world(),.68)?.68:clearPath(base,v,game.world(),-.68)?-.68:0;
 const action:Takedown={source:p.id,sourceLife:p.life,target:v.id,targetLife:v.life,started:s.now,
  fromX:p.x,fromZ:p.z,fromYaw:p.yaw,fromPitch:p.pitch,aside,x:v.x,y:v.y,z:v.z,yaw:v.yaw};
 p.takedown=v.takedown=action;
 p.protectedUntil=0;
 for(const actor of [p,v]){
  actor.sprinting=false;
  actor.reloadAt=0;
  game.inputs.delete(actor.id);
 }
 return true;
}
export function sampleTakedown(a:Takedown,elapsed:number,p:Pick<Player,'x'|'z'|'pitch'|'yaw'>){
 const step=ease(elapsed/490),turn=ease(elapsed/400);
 const aside=a.cut?a.aside*ease((elapsed-TAKEDOWN_CUT)/460):0;
 const sin=Math.sin(a.yaw),cos=Math.cos(a.yaw);
 p.x=a.fromX+(a.x+distance*sin-a.fromX)*step+aside*cos;
 p.z=a.fromZ+(a.z+distance*cos-a.fromZ)*step-aside*sin;
 p.yaw=a.fromYaw+Math.atan2(Math.sin(a.yaw-a.fromYaw),Math.cos(a.yaw-a.fromYaw))*turn;
 p.pitch=a.fromPitch*(1-turn);
}
export function advanceTakedowns(game:Game){
 const s=game.state;
 for(const actor of s.players){
  const a=actor.takedown;
  if(!a)continue;
  const p=game.player(a.source),v=game.player(a.target);
  const elapsed=s.now-a.started;
  if(!p||p.takedown!==a||p.life!==a.sourceLife||!p.connected||!p.hp||elapsed>=TAKEDOWN_END||
     !a.cut&&(!v||v.takedown!==a||v.life!==a.targetLife||!v.connected||!v.hp||isCrawling(v)||isCrawling(p)||
     armCount(p)<2||p.injuries.lastDamageAt>a.started||v.injuries.lastDamageAt>a.started)){
   if(p?.takedown===a){p.takedown=undefined;game.inputs.delete(p.id);}
   if(v?.takedown===a){v.takedown=undefined;game.inputs.delete(v.id);}
   actor.takedown=undefined;
   continue;
  }
  if(actor!==p)continue;
  sampleTakedown(a,elapsed,p);
  if(!v||a.cut)continue;
  if(elapsed>145)p.crouching=v.crouching=false;
  if(elapsed<TAKEDOWN_CUT)continue;
  a.cut=true;
  game.emit({type:'melee',id:p.id,target:v.id,weapon:KNIFE_ID});
  game.operation.damage(v,p.id,KNIFE_ID,v.hp,'head',[v.x,v.y+1.53,v.z],false,p);
 }
}
