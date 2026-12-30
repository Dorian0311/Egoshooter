import * as T from 'three';
import {sampleTakedown,TAKEDOWN_CUT,type Takedown} from '../shared/takedown';
import type {ArmChain} from './actorEquipment';

type Foot={chain:ArmChain;position:T.Vector3;idle:T.Vector3;side:number;yaw:number;roll:number};
const {clamp,lerp,smoothstep}=T.MathUtils;
const turn=(from:number,to:number)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));

// The camera shows a prescribed path. Plan the landing points once in
// world space, using the same clock as the hands and the authoritative turn.
export function takedownSteps(action:Takedown,feet:Foot[],width:number,stagger:number,floor:number,initialHeight:number,planted:boolean){
 const aligned={x:0,z:0,pitch:0,yaw:0};
 sampleTakedown(action,TAKEDOWN_CUT,aligned);
 const {yaw,aside,started,sourceLife}=action,s=Math.sin(yaw),c=Math.cos(yaw);
 const dx=aligned.x-action.fromX,dz=aligned.z-action.fromZ;
 const across=dx*c-dz*s,forward=-dx*s-dz*c;
 const travel=Math.hypot(dx,dz),hip=new T.Vector3(),knee=new T.Vector3(),ankle=new T.Vector3();
 const long=smoothstep(travel,.66,1.1);
 const lean=.115*smoothstep(Math.abs(across),.78,1.23)*smoothstep(Math.abs(turn(action.fromYaw,yaw)),.08,1.04)/Math.max(travel,.01);
 // In first person there is no previous visible stance. At point-blank
 // range start with the weight back and leave room for the other boots.
 const seat=clamp(.026-forward,0,.26),space=planted?0:clamp(.16-forward,0,.43);
 const steps=feet.map(f=>{
  const {side,chain}=f;
  chain.hand.getWorldPosition(ankle);knee.setFromMatrixPosition(chain.lower.matrixWorld);
  hip.setFromMatrixPosition(chain.upper.matrixWorld);
  const reach=hip.distanceTo(knee)+knee.distanceTo(ankle);
  const stance=new T.Vector3(aligned.x+side*(width*c+stagger*s),floor,aligned.z+side*(stagger*c-width*s));
  const leave=stance.clone();leave.x+=c*aside;leave.z-=s*aside;
  const offset=clamp(-across*.34*long,-.132,.132),back=forward*.34*long;
  const land=new T.Vector3(stance.x+offset*c+back*s,floor,stance.z+back*c-offset*s);
  const start=f.position.clone();
  start.x+=space*s;start.z+=space*c;
  return {span:new T.Vector3(),first:false,open:side===Math.sign(aside),side,reach,start,rotate:f.yaw,roll:f.roll,land,stance,leave,
   target:f.position.clone(),yaw:f.yaw,pitch:f.roll,angle:yaw-side*.13};
 });
 const frame={...aligned};
 function place(elapsed:number,cut:boolean){
  sampleTakedown(action,elapsed,frame);
  const x=Math.cos(frame.yaw),z=-Math.sin(frame.yaw);
  let spread=0;
  for(const k of steps){
   const {first,open,start,land,stance,leave,target,angle}=k;
   let from=start,to=first?land:stance,t=first?elapsed/233:(elapsed-196)/295;
   let rotation=k.rotate,pitch=k.roll,lift=.082,arc=.051;
   if(cut&&elapsed>=TAKEDOWN_CUT&&aside){
    from=stance;to=leave;rotation=angle;pitch=arc=0;
    t=(elapsed-TAKEDOWN_CUT-(open?0:218))/(open?234:265);
   }else if(first&&elapsed>=490){
    from=land;to=stance;rotation=angle;pitch=arc=0;lift=.045;t=(elapsed-490)/240;
   }
   const u=clamp(t,0,1),v=clamp((u-.087)/.826,0,1),mid=v*(1-v);
   const blend=v*v*(3-2*v)+1.55*mid*mid*(1-2*v);
   const swing=Math.sin(u*Math.PI)**2*smoothstep(from.distanceTo(to),.016,.134);
   target.lerpVectors(from,to,blend);target.y+=swing*lift;
   target.x+=k.side*arc*swing*x;target.z+=k.side*arc*swing*z;
   k.yaw=rotation+turn(rotation,angle)*blend;
   k.pitch=pitch*(1-blend)-.13*swing;
   spread+=k.side*(x*target.x+z*target.z);
  }
  return spread;
 }
 // At a tight turn the leading foot can cross the planted boot. Evaluate
 // both orders in the rotating pelvis frame before choosing the support leg.
 let best=-Infinity,lead=0;
 for(let i=0;i<2;i++){
  const a=steps[i],b=steps[1-i];
  a.first=true;b.first=false;
  const gap=Math.min(.235,place(145,false),place(195,false),place(240,false),place(295,false));
  const speed=Math.max(a.start.distanceTo(a.land)/.233,b.start.distanceTo(b.stance)/.295);
  const score=gap-speed*.004;
  if(score>best){best=score;lead=i;}
 }
 steps[lead].first=true;steps[1-lead].first=false;
 const lastPose=new T.Vector3();
 let last=Infinity,recovery=0;
 // An interrupted approach can leave a boot high and the other well away
 // from its idle position. Return the free foot first, then transfer weight.
 function stop(dt:number){
  if(last>=790||recovery>=.44)return false;
  if(!recovery){
   let high=-Infinity,index=0;
   for(let i=0;i<steps.length;i++){
    const k=steps[i],f=feet[i];
    k.start.copy(f.position);k.rotate=f.yaw;k.roll=f.roll;
    const score=Math.max(0,f.position.y-f.idle.y-.003)+.012*f.position.distanceTo(f.idle);
    if(score>high){high=score;index=i;}
   }
   steps[index].first=true;steps[1-index].first=false;
  }
  recovery=Math.min(.44,recovery+dt);
  return true;
 }
 function recover(hips:T.Bone,bearing:number){
  hips.position.lerp(lastPose,1-smoothstep(recovery,0,.37));
  for(let i=0;i<steps.length;i++){
   const k=steps[i],end=feet[i].idle;
   const u=smoothstep(recovery,k.first?0:.22,k.first?.22:.44);
   k.target.lerpVectors(k.start,end,u);
   const swing=Math.sin(u*Math.PI)*smoothstep(k.start.distanceTo(end),.018,.16);
   k.target.y+=swing*.056;
   k.yaw=k.rotate+turn(k.rotate,bearing-k.side*.13)*u;
   k.pitch=k.roll*(1-u)-.09*swing;
  }
  support(hips,recovery*1000);
 }
 function advance(elapsed:number,cut:boolean,hips:T.Bone){
  // Anticipate the transfer of weight instead of waiting for a fully
  // extended knee to pull the pelvis down on a single frame.
  if(elapsed<790){
   const rise=smoothstep(elapsed,75+135*long,485+65*long);
   const mix=1-smoothstep(elapsed,500,790);
   const y=lerp(initialHeight,.866,rise);
   const back=lerp(.19,.035,smoothstep(elapsed,25,305));
   hips.position.y=lerp(hips.position.y,y,mix);
   hips.position.z=lerp(hips.position.z,back,mix);
  }
  if(cut&&aside){
   const time=elapsed-TAKEDOWN_CUT;
   const lower=smoothstep(time,12,182)*(1-smoothstep(time,298,447));
   hips.position.y=lerp(hips.position.y,.772,lower);
  }
  place(elapsed,cut);
  if((seat||lean)&&elapsed<490){
   const shift=seat*(planted?smoothstep(elapsed,0,158):1)*(1-smoothstep(elapsed,25,490));
   // Lead the widest turns with the pelvis before the boot reaches full extension.
   const load=lean*smoothstep(elapsed,30,188)*(1-smoothstep(elapsed,190,294));
   const x=shift*s+load*dx,z=shift*c+load*dz;
   hips.position.x+=x*Math.cos(frame.yaw)-z*Math.sin(frame.yaw);
   hips.position.z+=x*Math.sin(frame.yaw)+z*Math.cos(frame.yaw);
  }
  support(hips,elapsed);
  lastPose.copy(hips.position);last=elapsed;
 }
 function support(hips:T.Bone,elapsed:number){
  let shiftX=0,shiftZ=0,drop=0;
  for(let i=0;i<steps.length;i++){
   const k=steps[i];
   feet[i].chain.upper.getWorldPosition(hip);
   const v=k.span.subVectors(k.target,hip);
   // Move the centre of mass toward the next plant before a long diagonal
   // stride straightens the knee. Ease into the limit over the last 9 cm.
   if(elapsed<490){
    const d=Math.hypot(v.x,v.z),radius=Math.sqrt(Math.max(.04,(k.reach-.04)**2-v.y*v.y));
    const gap=d-radius;
    if(gap>-.09&&d>0){
     const shift=gap>.09?gap:(gap+.09)**2/.36;
     shiftX+=v.x*shift/d;shiftZ+=v.z*shift/d;
    }
   }
  }
  if((shiftX||shiftZ)&&hips.parent){
   const f=(1-smoothstep(elapsed,365,490))*Math.min(1,.13/Math.hypot(shiftX,shiftZ));
   shiftX*=f;shiftZ*=f;
   const m=hips.parent.matrixWorld.elements;
   hips.position.x+=shiftX*m[0]+shiftZ*m[2];
   hips.position.z+=shiftX*m[8]+shiftZ*m[10];
  }
  // With the feet spread wide, absorb any remaining stretch with both knees.
  for(const k of steps){
   const {x,y,z}=k.span;
   const height=Math.sqrt(Math.max(.04,(k.reach-.014)**2-(x-shiftX)**2-(z-shiftZ)**2));
   drop=Math.max(drop,-y-height);
  }
  hips.position.y-=drop;
 }
 return {started,sourceLife,steps,advance,stop,recover};
}
