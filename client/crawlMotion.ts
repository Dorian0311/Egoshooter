import * as T from 'three';
import type {Player} from '../shared/game';
import {hasLost,isCrawling,isForcedCrawl} from '../shared/injuries';

const {clamp,lerp,smoothstep}=T.MathUtils;
const sag=(span:number,x:number)=>Math.sqrt(Math.max(.000001,span*span-x*x));

// The thighs and shins each include a twist bone in the retargeted rig.
// At rest those intermediate rotations are identity, so the sum of the
// translations gives the exact pivot-to-pivot axes in parent space.
function segment(from:T.Bone,to:T.Bone){
 const axis=new T.Vector3();
 for(let node:T.Object3D=to;node!==from;node=node.parent!)axis.add(node.position);
 const length=axis.length();
 return {axis:axis.normalize(),length};
}

function crawlLeg(bones:Map<string,T.Bone>,side:'L'|'R'){
 const sign=side==='L'?-1:1;
 const hip=bones.get('upperleg01.'+side)!,knee=bones.get('lowerleg01.'+side)!,ankle=bones.get('foot.'+side)!;
 const thigh=segment(hip,knee),calf=segment(knee,ankle);
 const start=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),v=new T.Vector3();
 const startQ=new T.Quaternion(),footQ=new T.Quaternion(),upper=new T.Quaternion(),lower=new T.Quaternion();
 const parent=new T.Quaternion(),angle=new T.Euler();
 let lift=0;
 function support(q:T.Quaternion){
  v.set(0,1,0).applyQuaternion(parent.copy(q).invert());
  return Math.max(.072*v.y-.061*v.z+.036*Math.abs(v.x),
   .072*v.y+.129*v.z+.047*Math.abs(v.x),.056*v.y+.197*v.z+.031*Math.abs(v.x))+.004;
 }
 return {
  capture(){
   // Measure the animated boot before changing the pelvis. Work in yaw-free
   // actor space, including on a slope or in a replay at a distant origin.
   start.set(0,0,0);startQ.identity();
   for(let node:T.Object3D=ankle;node instanceof T.Bone;node=node.parent!){
    start.applyQuaternion(node.quaternion).add(node.position);
    startQ.premultiply(node.quaternion);
   }
   lift=start.y-support(startQ);
  },
  plant(actor:T.Group,inverse:T.Matrix4,t:number,phase:number,drive:number,sole:number){
   const extend=smoothstep(t,.052,.585),roll=smoothstep(t,.086,.665);
   const shift=sign*Math.sin(phase),stride=drive*extend;
   const pull=clamp(shift*stride,0,1),release=clamp(-shift*stride,0,1);
   footQ.setFromEuler(angle.set(-1.68+.19*pull,-sign*(.155+.11*pull),-.09*sign));
   footQ.slerp(startQ,1-roll);
   const y=support(footQ)+sole*roll+lift*(1-smoothstep(t,0,.24))+.043*Math.sin(Math.PI*roll)+.052*pull;
   hip.updateWorldMatrix(true,false);
   a.setFromMatrixPosition(hip.matrixWorld).applyMatrix4(inverse);
   c.set(lerp(start.x,sign*(.218+.075*pull-.014*release),extend),y,0);
   b.x=lerp(a.x,c.x,.46)+sign*(.015+.072*extend+.115*pull);
   const r=sag(thigh.length,b.x-a.x),s=sag(calf.length,c.x-b.x);
   const dy=a.y-c.y,range=sag(r+s-.001,dy);
   const planted=.093+.025*release+.066*pull;
   const rear=sag(r,a.y-planted)+sag(s,c.y-planted);
   const travel=lerp(start.z,lerp(1.038,a.z+rear,smoothstep(t,.46,.74)),extend)-a.z;
   const dz=clamp(travel,-range,range),d=Math.hypot(dy,dz);
   const bend=Math.acos(clamp((r*r+d*d-s*s)/(2*r*Math.max(d,.001)),-1,1));
   const u=Math.atan2(dz,dy)-bend;
   b.y=a.y-r*Math.cos(u);b.z=a.z+r*Math.sin(u);c.z=a.z+dz;
   // After ground contact the knee supports the pelvis and the boot
   // slides behind it. Constrain the two lengths instead of scaling a leg.
   const floor=.093+.025*release;
   if(b.y<floor){
    b.y=floor;b.z=a.z+sag(r,a.y-b.y);
    c.z=b.z+sag(s,b.y-c.y);
   }
   upper.setFromUnitVectors(thigh.axis,v.subVectors(b,a).normalize());
   lower.setFromUnitVectors(calf.axis,v.subVectors(c,b).normalize());
   actor.getWorldQuaternion(parent);
   hip.parent!.getWorldQuaternion(hip.quaternion).invert().multiply(parent).multiply(upper);
   knee.quaternion.copy(upper).invert().multiply(lower);
   ankle.quaternion.copy(lower).invert().multiply(footQ);
  },
 };
}

// A prone actor keeps the same yaw and origin as its server hit volumes.
// The changes below are local to the skeleton so the gun, the cloth and
// any attached marks sample the same frame throughout the transition.
export function createCrawlMotion(actor:T.Group,bones:Map<string,T.Bone>){
 const root=bones.get('root')!;
 const joints=['root','spine05','spine04','spine03','spine02','spine01','neck01','neck02','neck03','head',
  'clavicle.L','clavicle.R','upperleg01.L','lowerleg01.L','foot.L','upperleg01.R','lowerleg01.R','foot.R']
  .map(name=>bones.get(name)!).map(bone=>({bone,base:new T.Quaternion(),standing:new T.Quaternion()}));
 const legs=[crawlLeg(bones,'L'),crawlLeg(bones,'R')];
 const from=new T.Vector3(),base=new T.Vector3(),turn=new T.Quaternion(),angles=new T.Euler();
 const inverse=new T.Matrix4();
 let life=-1,last=0,amount=0,active=false,phase=0,drive=0,prevX=0,prevZ=0,lead=1;
 let entering=false,primed=false;
 function capture(){
  from.copy(root.position);
  for(const j of joints)j.standing.copy(j.bone.quaternion);
  for(const leg of legs)leg.capture();
 }
 function prepare(p:Player,now:number){
  primed=life===p.life&&now>=last&&!entering&&!amount&&isCrawling(p);
  if(primed)capture();
  return primed;
 }
 function restore(){
  if(!active)return;
  for(const j of joints)j.bone.quaternion.copy(j.base);
  root.position.copy(base);active=false;
 }
 function apply(p:Player,now:number){
  const down=isCrawling(p);
  const fresh=life!==p.life||now<last;
  let dt=fresh?0:(now-last)*.001;
  if(fresh){
   amount=drive=phase=0;life=p.life;entering=false;
  }
  if(down&&!entering){
   if(!primed&&!amount)capture();
   lead=hasLost(p,'legL')?-1:hasLost(p,'legR')?1:1;
   if(isForcedCrawl(p)&&p.injuries.lastDamageAt>0&&!amount)
    dt=Math.max(0,now-p.injuries.lastDamageAt)*.001;
   else if(fresh)amount=1;
  }
  const dx=p.x-prevX,dz=p.z-prevZ;
  last=now;prevX=p.x;prevZ=p.z;entering=down;
  const previous=amount;
  amount=clamp(amount+dt*(down?1/.68:-1/.81),0,1);
  if(!amount&&!down)return 0;
  active=true;base.copy(root.position);
  for(const j of joints)j.base.copy(j.bone.quaternion);
  if(dt>0){
   const distance=!previous||fresh?0:Math.min(Math.hypot(dx,dz),dt*2);
   phase+=distance*8.15*(dx*Math.sin(p.yaw)+dz*Math.cos(p.yaw)>0?-1:1);
   drive+=(Math.min(1,distance/(.76*dt))-drive)*(1-Math.exp(-dt*10));
  }
  const t=amount,fold=smoothstep(t,.046,.78),pitch=smoothstep(t,.115,.842);
  const settle=smoothstep(t,.695,.82)*(1-smoothstep(t,.82,.955));
  const move=smoothstep(t,.68,1)*drive;
  const turnSide=Math.sin(phase)*move,haul=Math.cos(phase)*move;
  const breath=Math.sin(now*.0037)*.006;
  const weight=down?1:smoothstep(t,0,.34);
  root.position.lerpVectors(base,from,weight);
  root.position.x=lerp(root.position.x,.034*turnSide,fold)+.042*lead*Math.sin(Math.PI*fold);
  root.position.y=lerp(root.position.y,.275+.010*Math.abs(haul)+breath,fold)-.011*settle;
  root.position.z=lerp(root.position.z,.179+.025*haul,fold)+.13*Math.sin(Math.PI*fold);
  // A low crouch has to lift the pelvis over the planted knee before
  // the toes can retreat. A straight interpolation crosses the floor.
  const field=actor.userData.fieldUniform,short=field&&p.uniform==='us-field';
  const hem=field&&!short?.245:0;
  root.position.y+=fold*(short?.03:field?.043:0);
  const tuck=1-smoothstep(from.y,.555,.936);
  const pivot=smoothstep(t,0,.238)*(1-smoothstep(t,.365,.68))*tuck;
  root.position.y+=.215*pivot;root.position.z-=.122*pivot;
  const hips=lead*.126*Math.sin(Math.PI*pitch);
  const set=(index:number,w:number,x:number,y=0,z=0)=>{
   const j=joints[index];
   j.bone.quaternion.slerpQuaternions(j.base,j.standing,weight)
    .slerp(turn.setFromEuler(angles.set(x,y,z)),w);
  };
  set(0,pitch,-Math.PI/2+.033*haul,.115*turnSide+hips,.05*turnSide);
  set(1,fold,.095-hem,.03*turnSide);set(2,fold,.082+.73*hem);set(3,fold,.083+.27*hem);
  set(4,fold,.102,-.066*turnSide);
  set(5,pitch,.101-.095*settle,-.115*turnSide,-.09*haul);
  const aim=smoothstep(t,.415,.94);
  set(6,aim,.217+.10*p.pitch);set(7,aim,.20);set(8,aim,.181);
  set(9,aim,.386+.54*p.pitch-.072*settle,.064*turnSide);
  set(10,fold,0,-.074*haul-.066,.05);set(11,fold,0,.074*haul+.112,-.05);
  actor.updateWorldMatrix(true,false);inverse.copy(actor.matrixWorld).invert();
  for(const leg of legs)leg.plant(actor,inverse,t,phase,drive,short?.027:0);
  for(let i=12;i<joints.length;i++){
   const j=joints[i];j.bone.quaternion.slerp(down?j.standing:j.base,1-smoothstep(t,0,.132));
  }
  return pitch;
 }
 return {restore,prepare,apply,get phase(){return phase;},get drive(){return drive;}};
}
