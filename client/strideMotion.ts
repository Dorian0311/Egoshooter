import * as T from 'three';
import type {Player} from '../shared/game';
import {solveArm,type ArmChain} from './actorEquipment';
import {createMillStance} from './millStance';
import {takedownSteps} from './takedownSteps';

const up=new T.Vector3(0,1,0),right=new T.Vector3(1,0,0),forward=new T.Vector3(0,0,1);
const {lerp,clamp,smoothstep}=T.MathUtils;
const ankleHeight=.075;
const deltaAngle=(a:number,b:number)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));

// One vertical impulse per step. A half-sine ground reaction supplies exactly
// the momentum lost to gravity during the entire step. Its velocity and
// acceleration meet the ballistic flight continuously at takeoff and landing.
function runningHeight(phase:number,stride:number,contactLength:number,pace:number){
 const period=stride/(2*pace),stance=contactLength/pace;
 const t=(phase%.5)*2*period;
 const rise=t<stance?t*(stance-t)-period*stance/Math.PI*Math.sin(Math.PI*t/stance):
  (t-stance)*(period-t);
 return .874+.5*9.81*rise;
}

// Cubic Hermite segments with tangents in metres per swing, not per segment.
// The heel recovers behind the runner before the knee drives forward.
function segment(t:number,a:number,b:number,from:number,to:number,v0:number,v1:number){
 const u=(t-a)/(b-a);
 return lerp(from,to,u*u*(3-2*u))+(b-a)*u*(1-u)*((1-u)*v0-u*v1);
}
function runningReach(t:number,start:number,finish:number,velocity:number,sprint:number){
 const back=lerp(-.536,-.607,sprint),front=lerp(.353,.414,sprint);
 if(t<.095)return segment(t,0,.095,start,back,-velocity+.57,0);
 if(t<.34)return segment(t,.095,.34,back,-.311,0,2.1);
 if(t<.615)return segment(t,.34,.615,-.311,.204,2.1,2.25);
 if(t<.836)return segment(t,.615,.836,.204,front,2.25,0);
 if(t<.97)return segment(t,.836,.97,front,finish+.03*velocity,0,-velocity);
 return finish+(1-t)*velocity;
}
function runningAnkle(t:number,start:number,sprint:number){
 const peak=lerp(.369,.469,sprint),lift=lerp(.265,.30,sprint);
 if(t<.08)return segment(t,0,.08,start,lift,.27,1.65);
 if(t<.23)return segment(t,.08,.23,lift,peak,1.65,0);
 if(t<.53)return segment(t,.23,.53,peak,.246,0,-.52);
 if(t<.825)return segment(t,.53,.825,.246,.155,-.52,-.30);
 return segment(t,.825,1,.155,.075,-.30,-.46);
}

// In a lateral shuffle the lead foot opens space and the trailing foot
// closes it. A brief plant at either end preserves ground speed at release.
function lateralReach(u:number,span:number,velocity:number){
 const end=.5*span,extra=.045*velocity;
 if(u<.09)return segment(u,0,.09,-end,-end-extra,-velocity,0);
 if(u>.91)return segment(u,.91,1,end+extra,end,0,-velocity);
 return (end+extra)*(2*smoothstep(u,.09,.91)-1);
}

// Lower envelope of the work boot in the ankle frame. On a toe pivot the
// contact patch runs forward from the ball to the curved end of the sole.
function raisedAnkle(angle:number){
 const c=Math.cos(angle),s=Math.sin(angle);
 return Math.max(.075*c+.126*s,.067*c+.156*s,.052*c+.198*s);
}
function ankleAdvance(angle:number){
 return .164*(1-Math.cos(angle))+.072*Math.sin(angle);
}
export type GaitSample=Readonly<{sway:number;lift:number;twist:number;drive:number;bank:number;pitch:number;bend?:number;run?:number}>;

// The stance foot has a world-space anchor. Heading controls the hips and knees,
// while actual travel controls step length, including lateral and reverse motion.
export function createStrideMotion(root:T.Group,hips:T.Bone,legs:ArmChain[],workBoot=false,
 sample?:(dt:number,phase?:number)=>void){
 const kit=root.userData.millKit;
 const mill=kit?createMillStance(hips,kit.phase??0,kit.bearing):undefined;
 const width=.162+(kit?.bearing?.stance??0),stagger=.14+(kit?.bearing?.stagger??0);
 const gait={sway:0,lift:0,twist:0,drive:0,bank:0,pitch:0,bend:mill?0:undefined,run:mill?0:undefined};
 const feet=legs.map((chain,index)=>({
  chain,side:index===0?-1:1,locked:false,anchor:new T.Vector3(),position:new T.Vector3(),
  from:new T.Vector3(),idle:new T.Vector3(),yaw:0,fromYaw:0,roll:0,fromRoll:0,error:0,
  upper:new T.Quaternion(),lower:new T.Quaternion(),ankle:new T.Quaternion(),launch:new T.Quaternion(),
 }));
 const goal=new T.Vector3(),pole=new T.Vector3(),hipPosition=new T.Vector3(),drive=new T.Vector3();
 const orientation=new T.Quaternion(),pitch=new T.Quaternion(),actor=new T.Quaternion(),inverse=new T.Quaternion();
 const travel=new T.Quaternion(),hipRotation=new T.Quaternion(),sway=new T.Quaternion();
 const landing=new T.Vector3(),brace=new T.Vector3();
 let landingYaw=0,braceTime=0;
 let paired:ReturnType<typeof takedownSteps>|undefined;
 let weight=0,phase=0,changed=false,lastLife=-1,ready=false,low=0,wasMoving=false;
 let lastHeight=0,carry=0,stopHeight=0,stopSpeed=0;
 let fastX=0,fastZ=0,slowX=0,slowZ=0,ax=0,az=0,loadShift=0;
 let stepping=-1,stepTime=0,stepDuration=0,settle=0,airtime=-1,lastPace=0,launchTime=0;
 function savePose(){
  hipPosition.copy(hips.position);hipRotation.copy(hips.quaternion);changed=true;
  for(const f of feet){
   f.upper.copy(f.chain.upper.quaternion);f.lower.copy(f.chain.lower.quaternion);f.ankle.copy(f.chain.hand.quaternion);
  }
 }
 function airborne(p:Player,dt:number,heading:number){
  if(airtime<0)airtime=.18;
  airtime+=dt;
  const release=smoothstep(airtime,0,.18);
  // Recover the feet under the pelvis on descent. A jump's authored pose is
  // preserved at the apex, not snapped straight into the first ground frame.
  const prepare=Math.max(smoothstep(-p.vy,.9,5),smoothstep(airtime,.35,.60));
  if(release>=1&&prepare===0)return;
  savePose();
  root.getWorldQuaternion(actor);travel.setFromAxisAngle(up,heading);
  for(const f of feet){
   const {chain}=f;
   chain.hand.getWorldPosition(goal);chain.hand.getWorldQuaternion(orientation);
   if(release<1){
    goal.lerp(root.localToWorld(pole.copy(f.from)),1-release);
    orientation.slerp(pitch.copy(actor).multiply(f.launch),1-release);
   }
   pole.set(f.side*.162,ankleHeight,f.side*.14);
   goal.lerp(root.localToWorld(pole),prepare);
   orientation.slerp(pitch.copy(actor).multiply(sway.setFromAxisAngle(up,-f.side*.13)),prepare);
   pole.set(f.side*.18,.47,-1.2).applyQuaternion(travel);root.localToWorld(pole);
   solveArm(chain,goal,pole);
   chain.hand.parent!.getWorldQuaternion(inverse).invert();
   chain.hand.quaternion.copy(inverse.multiply(orientation));
  }
 }
 function lift(index:number,duration:number){
  const f=feet[index];
  f.from.copy(f.position);f.fromYaw=f.yaw;f.fromRoll=f.roll;
  landing.copy(f.idle);landingYaw=f.yaw;
  stepping=index;stepTime=0;stepDuration=duration;
 }
 function soleHeight(index:number){
  const f=feet[index];
  return f.position.y-f.idle.y-(f.roll<0?raisedAnkle(-f.roll)-ankleHeight:0);
 }
 function reachAlongTravel(index:number,p:Player){
  const foot=feet[index].position;
  return (foot.x-p.x)*drive.x+(foot.z-p.z)*drive.z;
 }
 return {
  gait:gait as GaitSample,
  // Mixer bindings can skip identical samples. Restore the unmodified pose first.
  restore(leavingGround=false){
   if(!changed)return;
   if(leavingGround&&ready){
    airtime=0;
    root.getWorldQuaternion(inverse).invert();
    for(const f of feet){
     root.worldToLocal(f.chain.hand.getWorldPosition(f.from));
     f.chain.hand.getWorldQuaternion(f.launch).premultiply(inverse);
    }
   }
   hips.position.copy(hipPosition);hips.quaternion.copy(hipRotation);
   for(const f of feet){
    f.chain.upper.quaternion.copy(f.upper);f.chain.lower.quaternion.copy(f.lower);f.chain.hand.quaternion.copy(f.ankle);
   }
   changed=false;
  },
  update(p:Player,dt:number,dx:number,dz:number,speed:number,heading:number,backwards:boolean,active:boolean,lateral=0,now?:number){
   const metres=Math.hypot(dx,dz);
   if(lastLife!==p.life||!active||metres>dt*11){
    gait.sway=gait.lift=gait.twist=gait.drive=gait.bank=gait.pitch=0;
    if(mill)gait.run=0;
    if(lastLife!==p.life||metres>dt*11)airtime=-1;
    weight=phase=carry=fastX=fastZ=slowX=slowZ=ax=az=loadShift=stopSpeed=0;
    settle=.3;low=Number(p.crouching);lastLife=p.life;
    ready=wasMoving=false;stepping=-1;braceTime=0;paired=undefined;
    for(const f of feet){f.locked=false;f.error=0;}
    if(!active)sample?.(dt);
    if(!p.grounded&&p.hp)airborne(p,dt,heading);
    if(!active)return;
   }
   airtime=-1;
   const moving=ready&&speed>.20&&metres>.08*dt;
   weight=clamp(weight+(moving?dt*6:-dt*6),0,1);
   if(mill)gait.bend=low=mill.lower(p.crouching,dt,!ready);
   else low+=(Number(p.crouching)-low)*(1-Math.exp(-dt*16));
   root.getWorldQuaternion(actor);
   // A rotating model preview turns the whole stage independently of gameplay.
   const yaw=Math.atan2(2*(actor.x*actor.z+actor.w*actor.y),1-2*(actor.x*actor.x+actor.y*actor.y));
   // The pelvis lags a change of travel, then passes over the support leg
   // while braking. Filter in world space so turning the view adds no impulse.
   const fast=1-Math.exp(-dt*26),slow=1-Math.exp(-dt*8);
   const mx=ready?dx/dt:0,mz=ready?dz/dt:0;
   // Integrate both stages of the velocity response over the entire frame.
   // Sampling only the final velocity overstates the impulse on long frames.
   const slowImpulse=26/18*(fast-slow),fastImpulse=26*dt*(1-fast);
   ax=ax*(1-fast)+slowImpulse*(slowX-mx)-fastImpulse*(fastX-mx);
   az=az*(1-fast)+slowImpulse*(slowZ-mz)-fastImpulse*(fastZ-mz);
   fastX+=fast*(mx-fastX);fastZ+=fast*(mz-fastZ);
   slowX+=slow*(mx-slowX);slowZ+=slow*(mz-slowZ);
   const sn=Math.sin(yaw),cs=Math.cos(yaw);
   const cross=clamp(ax*cs-az*sn,-3,3),surge=clamp(ax*sn+az*cs,-3,3);
   // The support leg accelerates the pelvis first. Let the shoulder line
   // incline into the push and take a little longer to recover after braking.
   const balance=1-Math.exp(-dt*21);
   gait.bank+=balance*(clamp(.092*cross,-.145,.145)-gait.bank);
   gait.pitch+=balance*(-.037*surge-gait.pitch);
   const onStage=!moving&&Math.abs(deltaAngle(yaw,p.yaw))>.001;
   for(const f of feet){
    f.idle.set(f.side*(width+.036*low),ankleHeight,f.side*stagger);
    // getWorldQuaternion already updated the actor and all its ancestors.
    f.idle.applyMatrix4(root.matrixWorld);
    if(!ready||onStage){f.position.copy(f.idle);f.yaw=yaw-f.side*.13;f.roll=0;}
   }
   const action=p.takedown?.source===p.id&&now!==undefined?p.takedown:undefined;
   if(!action){
    if(moving||!paired?.stop(dt))paired=undefined;
   }
   else if(paired?.started!==action.started||paired.sourceLife!==action.sourceLife){
    paired=takedownSteps(action,feet,width,stagger,feet[0].idle.y,ready?lastHeight:mill?.535:.592,ready);
    stepping=-1;braceTime=0;
   }
   // On the first stride the measured velocity reacts before the clip blend.
   const pace=moving?Math.max(speed,metres/dt):speed;
   const run=smoothstep(pace,1.8,3.8),sprint=smoothstep(pace,4.4,6.2);
   const fore=metres>0?-(dx*Math.sin(yaw+heading)+dz*Math.cos(yaw+heading))/metres:0;
   const lateralSpeed=metres>0?(dx*cs-dz*sn)/metres:0;
   const halfWidth=lerp(.215,.302,run)+.013*low;
   // The armed advance at 4.3 m/s is already a run. Keep the shorter
   // stance and flatter boot of a sidestep when covering another heading.
   const driveWeight=workBoot?smoothstep(speed,2.7,4.1)*(1-smoothstep(Math.abs(heading),.72,1.31)):
    sprint*smoothstep(speed,3.8,5.75);
   const push=driveWeight*smoothstep(fore,.52,.9)*(1-low)*(1-lateral);
   const effort=workBoot?sprint:1;
   const pushAngle=lerp(.74,.937,effort),pushHeight=raisedAnkle(pushAngle),pushAdvance=ankleAdvance(pushAngle);
   const forwardStride=lerp(lerp(1.24,2.24+1.06*sprint,run),1.12,low)+.24*push*(1-effort);
   const stride=lerp(forwardStride,lerp(.91,1.64,run)-.15*low+.18*sprint,lateral);
   const forwardContact=lerp(lerp(lerp(.60,.732-.04*sprint,run),.55,low),lerp(.824,.918,effort),push);
   const length=lerp(forwardContact,lerp(.275,.40,run),lateral);
   const stance=length/stride,reach=lerp(length*.5,lerp(.25,.275,effort),push);
   // Integrate the launch ramp so a 66 ms first frame includes the same
   // acceleration as four 16.7 ms frames. Keep planted feet stationary.
   if(!wasMoving)launchTime=.045;
   else if(moving&&gait.drive>.25&&drive.x*dx+drive.z*dz<.2*metres){
    // On an abrupt cut the free boot still has forward momentum. Limit
    // the first change of velocity before the new swing takes over.
    launchTime=.04;
   }
   const nextLaunch=Math.max(0,launchTime-dt);
   const swingTime=dt-(launchTime*launchTime-nextLaunch*nextLaunch)/.09;
   launchTime=nextLaunch;
   if(moving){
    lastPace=pace;
    const vx=dx/metres,vz=dz/metres;
    if(!wasMoving||drive.x*vx+drive.z*vz<-.65){
     // Start on whichever foot is already in front. The trailing leg is free
     // to swing immediately, even when starting backwards from a staggered stance.
     const left=feet[0].position,right=feet[1].position;
     const shift=halfWidth*lateral*lateralSpeed;
     const lead=(left.x-right.x)*vx+(left.z-right.z)*vz+2*shift-.64*(left.y-right.y)>0?0:1;
     const f=feet[lead];
     f.anchor.copy(f.position);f.locked=true;feet[1-lead].locked=false;
     drive.set(vx,0,vz);stepping=-1;
     phase=lead*.5+Math.max(0,reach+f.side*shift-(f.position.x-p.x+dx)*vx-(f.position.z-p.z+dz)*vz)/stride;
    }else{
     // Compress the stride on a reversal before extending it the other way.
     const turn=1-Math.exp(-dt*17);
     drive.x=lerp(drive.x,vx,turn);drive.z=lerp(drive.z,vz,turn);
    }
    phase=(phase+Math.min(metres/stride,.32))%1;
   }else{
    // At a stop, finish the free leg's swing before repositioning the support
    // foot. Small aim corrections leave both soles still. A larger pivot takes
    // alternate steps instead of swivelling two loaded feet together.
    if(wasMoving&&!paired){
     // At push-off the rear toe may be closest to the floor, but the
     // straightening leg cannot support a stop that far behind the hip.
     // Transfer the load to the descending boot before recovering the heel.
     const braking=workBoot&&gait.drive>.25&&drive.x*sn+drive.z*cs<-.7;
     const left=soleHeight(0)+(braking?1.8*Math.max(0,-reachAlongTravel(0,p)-.27):0);
     const right=soleHeight(1)+(braking?1.8*Math.max(0,-reachAlongTravel(1,p)-.27):0);
     const high=left>right?0:1;
     const other=feet[1-high];
     stopHeight=lastHeight;stopSpeed=clamp(lastPace/4.3,0,1);
     settle=0;lift(high,.21);
     other.from.copy(other.position);other.fromRoll=other.roll;
     braceTime=0;
     if(braking){
      // Draw the landing foot under the body only while it is unloaded.
      // Leave enough bend in the knee for the pelvis to rise after impact.
      const gap=soleHeight(1-high),excess=Math.max(0,reachAlongTravel(1-high,p)-.30);
      brace.copy(other.position).addScaledVector(drive,-excess*smoothstep(gap,.014,.044));
      braceTime=clamp(.038+.47*gap,.055,.10);
     }
    }
    settle+=dt;
    if(settle>=.21)braceTime=0;
    // A long frame can contain both a touchdown and the start of the next
    // step. Transfer support before solving either leg, independent of order.
    let remaining=-1;
    if(stepping!==-1&&stepTime+dt>=stepDuration){
     const planted=feet[stepping];
     planted.position.copy(landing);planted.position.y=planted.idle.y;
     planted.yaw=landingYaw;planted.roll=planted.error=0;
     remaining=stepTime+dt-stepDuration;stepping=-1;
    }
    if(stepping===-1&&!paired){
     let worst=1;
     for(let i=0;i<feet.length;i++){
      const f=feet[i],offset=f.idle.distanceTo(f.position);
      const error=Math.max(offset/.137,Math.abs(deltaAngle(f.yaw,yaw-f.side*.13))/.56);
      if(error>worst){
       worst=error;lift(i,.19);
       if(remaining>=0)stepTime=remaining-dt;
       else if(f.error<1)stepTime=-dt*(1-f.error)/(error-f.error);
      }
      f.error=error;
     }
    }
    stepTime+=dt;
   }
   // The imported clip starts on the left heel. On the way backwards,
   // enter the contact at toe-off and traverse that same arc in reverse.
   sample?.(dt,moving?(backwards?(1+stance-phase)%1:phase):undefined);
   const angle=phase*2*Math.PI;
   const bob=Math.cos(2*(angle-Math.PI*stance));
   const stepHeight=push?runningHeight(phase,stride,length,pace):.864;
   // One transfer of weight per foot, one shoulder cycle per pair of steps.
   // A small lag lets the carried mass settle after the pelvis at heel strike.
   const load=weight*lerp(.34,.72+.28*sprint,run)*(1-.37*low);
   const lag=1-Math.exp(-dt*28);
   gait.sway=lerp(gait.sway,-Math.cos(angle-Math.PI*stance)*load,lag);
   gait.lift=lerp(gait.lift,lerp(bob*lerp(1,-1,run),clamp((stepHeight-.864)/.026,-1,1),push)*load,lag);
   gait.twist=lerp(gait.twist,-Math.cos(angle)*load,lag);
   gait.drive=lerp(gait.drive,push*weight,1-Math.exp(-dt*12));
   // Share actual running effort between spine, shoulders and weapon. Use
   // the filtered velocity so a sprint input against a wall carries no load.
   if(mill){
    const forward=-(fastX*sn+fastZ*cs);
    gait.run=smoothstep(fastX*fastX+fastZ*fastZ,2**2,6.2**2)*(.38+.62*smoothstep(forward,0,3))*(1-low);
   }
   const drop=lerp(.86,.826+.01*sprint,run);
   const base=lerp(drop+bob*lerp(.022,-.026,run)-run*.022*(1-bob*bob),.585+bob*.014,low);
   const sideHeight=lerp(.865-.057*run,.592,low)-bob*.014;
   // Extend the hip over the rolling forefoot at sprint speed. Leave the
   // ballistic arc relative to the hip and the planted toe unchanged.
   const extension=mill?.009*sprint:0;
   const height=lerp(lerp(base,stepHeight+extension,push),sideHeight,lateral);
   savePose();
   travel.setFromAxisAngle(up,heading);
   loadShift+=lag*(-(.023+.033*lateral)*Math.cos(angle-Math.PI*stance)-loadShift);
   goal.set(loadShift,height,.055-.032*lateral).applyQuaternion(travel);
   hips.position.lerp(goal,smoothstep(weight,0,1));
   mill?.carry(weight,settle,pace,!moving);
   if(!moving&&settle<.30&&!p.crouching&&low<.03){
    const absorb=smoothstep(settle,0,.115),recover=smoothstep(settle,.115,.30);
    const compressed=Math.min(stopHeight,.856)-.023*stopSpeed;
    hips.position.y=lerp(lerp(stopHeight,compressed,absorb),hips.position.y,recover);
   }
   hips.position.x+=cross*.018;
   hips.position.z+=surge*.024;
   hips.quaternion.premultiply(sway.setFromAxisAngle(right,-.039*surge));
   hips.quaternion.premultiply(sway.setFromAxisAngle(forward,.026*cross+.76*weight*loadShift));
   if(stepping!==-1&&!paired){
    const wave=Math.sin(Math.PI*clamp(stepTime/stepDuration,0,1)),balance=wave*wave;
    hips.position.x-=feet[stepping].side*.029*balance;
    hips.position.y-=.010*balance;
   }
   // Absorb a sudden stop or reversal over a few frames. The continuous
   // sprint's peak vertical speed is under 1 m/s, so it remains unaffected.
   carry=Math.max(push,carry-dt*6);
   if(ready&&carry>0&&!p.crouching&&low<.03){
    hips.position.y=clamp(hips.position.y,lastHeight-dt*1.1,lastHeight+dt*1.1);
   }
   hips.quaternion.multiply(sway.setFromAxisAngle(up,.063*Math.cos(angle)*weight));
   if(paired&&action)paired.advance(now!-paired.started,!!action.cut,hips);
   else if(paired)paired.recover(hips,yaw);
   lastHeight=hips.position.y;
   const cx=Math.cos(yaw+heading),cz=-Math.sin(yaw+heading);
   for(let i=0;i<feet.length;i++){
    const f=feet[i],chain=f.chain;
    let roll=0;
    if(paired){
     const pose=paired.steps[i];
     goal.copy(pose.target);f.yaw=pose.yaw;roll=pose.pitch;f.locked=false;
    }else if(moving){
     const t=(phase+i*.5)%1,swing=clamp((t-stance)/(1-stance),0,1);
     const lift=Math.sin(Math.PI*swing);
     // Match the stance velocity at toe-off and heel strike with a Hermite
     // curve. The heel rises earlier than it returns to the ground.
     let along=t<stance?reach-t*stride:lerp(
      reach-length+length*smoothstep(swing,0,1)-(stride-length)*swing*(1-swing)*(1-2*swing),
      runningReach(swing,reach-length+pushAdvance,reach,stride-length,effort),push);
     const arc=lift*lerp(.25+.75*lift,1,sprint)*(1+.22*Math.cos(Math.PI*swing));
     if(lateral&&t>=stance)along=lerp(along,lateralReach(swing,length,stride-length),lateral);
     const rise=lerp(lerp(.133+.18*run+.06*sprint,.105,low)*arc,
      (.074+.075*run-.018*low)*lift*(.83+.17*lift),lateral);
     goal.set(f.side*lerp(.114+.036*smoothstep(Math.abs(heading),.8,1.33),.156,low),ankleHeight+rise,0).applyQuaternion(travel);
     goal.x=lerp(goal.x,f.side*halfWidth,lateral);
     goal.z=lerp(goal.z,f.side*.038,lateral);
     goal.applyMatrix4(root.matrixWorld).addScaledVector(drive,along);
     // Keep the recovering boot on its own side of the sagittal plane as
     // velocity changes faster than the pelvis can turn into a new direction.
     const across=(goal.x-p.x)*cx+(goal.z-p.z)*cz;
     const support=feet[1-i].anchor;
     const supportOffset=(support.x-p.x)*cx+(support.z-p.z)*cz;
     const otherPlanted=feet[1-i].locked&&(t+.5)%1<stance;
     const clearance=otherPlanted?Math.max(.068,.135+f.side*supportOffset):.068;
     const spread=Math.max(0,clearance-f.side*across)*f.side;
     goal.x+=cx*spread;goal.z+=cz*spread;
     if(t<stance){
      if(!f.locked){f.anchor.copy(goal);f.locked=true;}
      goal.x=f.anchor.x;goal.z=f.anchor.z;
      if(push){
       const toe=t/stance<.51?0:segment(t/stance,.51,1,0,pushAngle,0,1.35);
       const advance=ankleAdvance(toe)*push;
       goal.x-=Math.sin(f.yaw)*advance;goal.z-=Math.cos(f.yaw)*advance;
       goal.y+=push*(raisedAnkle(toe)-ankleHeight);
       roll=-push*toe;
      }
     }else{
      if(f.locked&&swing<.15){
       const release=lerp(smoothstep(swing,0,.15),1,push);
       goal.x=lerp(f.anchor.x-Math.sin(f.yaw)*pushAdvance*push,goal.x,release);
       goal.z=lerp(f.anchor.z-Math.cos(f.yaw)*pushAdvance*push,goal.z,release);
      }else f.locked=false;
      const bearing=lerp(heading,-lateralSpeed*.15-f.side*.23,lateral);
      f.yaw+=deltaAngle(f.yaw,yaw+bearing)*Math.min(1,dt*22)*smoothstep(rise,.004,.046);
      roll=lift*(.25+.49*run)*(.3-Math.cos(Math.PI*swing))*(backwards?-1:1)*smoothstep(rise,.02,.15);
      roll=lerp(roll,-.13*lift,lateral);
      if(push){
       goal.y=lerp(goal.y,f.idle.y-ankleHeight+runningAnkle(swing,pushHeight,effort),push);
       const fold=lerp(.974,1.207,effort);
       const recovery=swing<.16?segment(swing,0,.16,-pushAngle,-fold,-3.38,0):
        -fold+(fold+.173)*smoothstep(swing,.21,.76)-.173*smoothstep(swing,.79,.985);
       roll=lerp(roll,recovery,push);
      }
     }
     // Bound a discontinuous input change without damping ordinary contacts.
     const dx=goal.x-f.position.x,dz=goal.z-f.position.z,dist=Math.hypot(dx,dz);
     const airborne=smoothstep(Math.max(f.position.y,goal.y)-f.idle.y,0,.10-.048*lateral);
     const activeTime=t<stance?dt:swingTime;
     const limit=activeTime*(.25+airborne*(4.15+1.35*pace));
     if(dist>limit){goal.x=f.position.x+dx*limit/dist;goal.z=f.position.z+dz*limit/dist;}
     if(t<stance&&dist>limit)f.anchor.copy(goal);
     goal.y=clamp(goal.y,f.position.y-activeTime*4,f.position.y+activeTime*(2.5+weight*1.5));
    }else if(stepping===i){
     // Unload the sole first. Shift it across the floor only while raised,
     // then transfer weight onto the boot after it has stopped travelling.
     const u=clamp(stepTime/stepDuration,0,1);
     const free=braceTime>0?smoothstep(f.from.y-f.idle.y,.035,.16):0;
     const blend=smoothstep(u,.13*(1-free),.87-.065*free);
     // Commit to one world-space landing before contact even if the player
     // is still turning. Only the unloaded foot can chase a new heading.
     const follow=clamp(1+(.7*stepDuration-stepTime)/dt,0,1);
     landing.lerp(f.idle,follow);landing.y=f.idle.y;
     landingYaw+=deltaAngle(landingYaw,yaw-f.side*.13)*follow;
     goal.lerpVectors(f.from,landing,blend);
     const arc=Math.sin(u*Math.PI);
     if(free){
      const recover=smoothstep(-f.fromRoll,.35,.92);
      const descent=lerp(f.from.y,landing.y,smoothstep(u,.16,1));
      goal.y=lerp(goal.y,descent+.078*recover*arc,free);
     }
     goal.y+=.072*arc*arc*(1-smoothstep(f.from.y-f.idle.y,.035,.23));
     f.yaw=f.fromYaw+deltaAngle(f.fromYaw,landingYaw)*blend;
     roll=f.fromRoll*(1-smoothstep(u,0,.78));
    }else{
     goal.copy(f.position);
     let land=smoothstep(settle,0,.11);
     if(braceTime>0&&settle<braceTime){
      const u=settle/braceTime;
      goal.lerpVectors(f.from,brace,smoothstep(u,0,.64));
      land=u*(2-u);
     }else if(braceTime>0){
      if(settle-dt<braceTime)goal.copy(brace);
      land=1;
     }
     roll=f.fromRoll*(1-land);
     goal.y=lerp(f.from.y,f.idle.y,land);
     if(roll<0)goal.y+=raisedAnkle(-roll)-lerp(raisedAnkle(-f.fromRoll),ankleHeight,land);
    }
    f.roll=moving&&!paired?lerp(f.roll,roll,lerp(Math.min(1,dt*26),1,push)):roll;
    // At a reversal the ankle may still point down after the next stance
    // has started. Keep the toe clear as the heel settles onto the floor.
    if(workBoot&&f.roll<-.01&&push<.999)goal.y=Math.max(goal.y,f.idle.y+raisedAnkle(-f.roll)-ankleHeight);
    f.position.copy(goal);
    // Keep the planted footprint independent of the rotation about the toe.
    // Saving the raised ankle as the next anchor would accumulate drift.
    let footPitch=f.roll;
    if(mill&&low>.001&&goal.y-f.idle.y<.085){
     const heel=mill.heel(chain.upper,goal,f.yaw,goal.y-f.idle.y);
     if(heel>0){
      const advance=ankleAdvance(heel);
      goal.x-=Math.sin(f.yaw)*advance;goal.z-=Math.cos(f.yaw)*advance;
      goal.y+=raisedAnkle(heel)-ankleHeight;
      footPitch-=heel;
     }
    }
    pole.set(f.side*(.18+.28*lateral+(mill?.24*low:0)),.47,-1.2).applyQuaternion(travel).applyMatrix4(root.matrixWorld);
    solveArm(chain,goal,pole);
    orientation.setFromAxisAngle(up,f.yaw).multiply(pitch.setFromAxisAngle(right,footPitch));
    chain.hand.parent!.getWorldQuaternion(inverse).invert();
    chain.hand.quaternion.copy(inverse.multiply(orientation));
   }
   ready=true;wasMoving=moving;
  },
 };
}
