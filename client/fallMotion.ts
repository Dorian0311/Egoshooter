import * as T from 'three';

// The root rotates in its parent's falling frame. Work in that frame with
// yaw removed so moving, turning and cached figures share the same contacts.
function fallingLeg(bones:Map<string,T.Bone>,side:string,forward:boolean){
 const hip=bones.get('upperleg01.'+side)!,knee=bones.get('lowerleg01.'+side)!,foot=bones.get('foot.'+side)!;
 if(!hip||!knee||!foot)return;
 const root=bones.get('root')!,chain:T.Object3D[]=[];
 for(let b:T.Object3D|null=foot;b&&b!==root.parent;b=b.parent)chain.unshift(b);
 const x=new T.Vector3(1,0,0),twist=new T.Quaternion(),q=new T.Quaternion(),point=new T.Vector3();
 const thighAxis=new T.Vector3(),shinAxis=new T.Vector3(),ankleAxis=new T.Vector3();
 const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),up=new T.Vector3();
 let startZ=0,lift=0;
 function trace(pitch:number,y:number){
  q.setFromAxisAngle(x,pitch);
  point.set(0,y,0);
  for(const joint of chain){
   point.add(up.copy(joint.position).applyQuaternion(q));
   if(joint===hip){a.copy(point);thighAxis.copy(x).applyQuaternion(twist.copy(q).invert());}
   if(joint===knee){b.copy(point);shinAxis.copy(x).applyQuaternion(twist.copy(q).invert());}
   if(joint===foot){c.copy(point);ankleAxis.copy(x).applyQuaternion(twist.copy(q).invert());}
   q.multiply(joint.quaternion);
  }
  up.set(0,1,0).applyQuaternion(q.invert());
  // Support changes between heel, ball and toe as the boot rolls over.
  const roll=Math.abs(up.x);
  return Math.max(.072*up.y-.061*up.z+.036*roll,.072*up.y+.129*up.z+.047*roll,.056*up.y+.197*up.z+.031*roll);
 }
 const arcCos=(v:number)=>Math.acos(T.MathUtils.clamp(v,-1,1));
 return {
  capture(){
   const sole=trace(0,0);
   startZ=c.z;lift=c.y-sole-.004;
  },
  plant(p:number,pitch:number){
   const sole=trace(pitch,.25*p);
   const upper=Math.hypot(a.y-b.y,a.z-b.z),lower=Math.hypot(b.y-c.y,b.z-c.z);
   const reach=upper+lower-.003;
   const dy=Math.min(reach,a.y-sole-.004-.004*Math.sin(p*Math.PI)-lift*(1-T.MathUtils.smoothstep(p,0,lift>0?.32:.08)));
   const range=Math.sqrt(Math.max(0,reach*reach-dy*dy));
   const travel=a.z-T.MathUtils.lerp(startZ,forward?.229:.128,T.MathUtils.smoothstep(p,.3,.92));
   // Ease through the last centimetres of extension to avoid a straight-knee snap.
   const band=Math.min(range,.072);
   const slack=Math.max(0,band-Math.abs(range-Math.abs(travel)));
   const dz=Math.sign(travel)*(Math.min(Math.abs(travel),range)-(band?slack*slack/(4*band):0));
   const d=Math.hypot(dy,dz);
   if(d<.001||upper<.001||lower<.001)return;
   // Solve the sagittal two-link triangle. For sideways steps preserve
   // the lateral spread of both segments and the current sole normal.
   const angle=Math.atan2(dz,dy);
   const thigh=angle+arcCos((upper*upper+d*d-lower*lower)/(2*upper*d))-Math.atan2(a.z-b.z,a.y-b.y);
   const shin=angle-arcCos((lower*lower+d*d-upper*upper)/(2*lower*d))-Math.atan2(b.z-c.z,b.y-c.y);
   const weight=T.MathUtils.smoothstep(p,0,.012);
   hip.quaternion.premultiply(twist.setFromAxisAngle(thighAxis,thigh*weight));
   knee.quaternion.premultiply(twist.setFromAxisAngle(shinAxis,(shin-thigh)*weight));
   foot.quaternion.premultiply(twist.setFromAxisAngle(ankleAxis,-shin*weight));
  },
 };
}

// Start with the actual running / firing pose, fold the knees, then let
// the shoulders and wrists follow. The final pose is shared with the static body.
export function createFallMotion(bones:Map<string,T.Bone>,rightLead:boolean){
 const joints:{bone:T.Bone;from:T.Quaternion;to:T.Quaternion;bend:number;delay:number}[]=[];
 const root=bones.get('root')!,shift=new T.Vector3(),height=new T.Vector3(),home=root.position.clone();
 const twist=new T.Quaternion(),axis=new T.Vector3(1,0,0);
 const add=(name:string,x:number,y:number,z:number,bend=0,delay=0)=>{
  const bone=bones.get(name);if(!bone)return;
  joints.push({bone,from:new T.Quaternion(),to:new T.Quaternion().setFromEuler(new T.Euler(x,y,z)),bend,delay});
 };
 const lead=rightLead?1:-1;
 const legs=[fallingLeg(bones,'L',!rightLead),fallingLeg(bones,'R',rightLead)];
 add('root',0,0,0);add('spine05',.075,.08*lead,0,-.17);
 add('spine04',0,0,0);add('spine02',0,0,0);
 add('spine03',0,0,0,.19,.09);add('spine01',.07,0,.05*lead,.22,.11);
 add('neck01',.22,0,0,.14,.18);add('head',.03,.28*lead,0,-.32,.22);
 for(const side of ['L','R']){
  const s=side==='L'?-1:1,forward=s===lead;
  add('upperleg01.'+side,forward?.38:.13,.06*s,.035*s,forward?.68:.49);
  add('lowerleg01.'+side,forward?-.74:-.25,0,0,forward?-.88:-.69,.06);
  add('foot.'+side,-.23,-.33*s,0,.31,.16);
  add('clavicle.'+side,0,0,0);
  add('upperarm01.'+side,forward?-.68:-.453,.02*lead,-s*(forward?.21:.58),-.08,.08);
  add('lowerarm01.'+side,forward?-.595:-.619,0,s*(forward?.43:.19),.55,.14);
  add('wrist.'+side,-.16,0,-s*.13,.54,.25);
 }
 let active=false;
 return {
  apply(progress:number){
   if(!active){
    for(const j of joints)j.from.copy(j.bone.quaternion);
    for(const leg of legs)leg?.capture();
    height.copy(root.position);active=true;
   }
   // Hips land before the shoulders. The neck and forearms settle last.
   const ease=T.MathUtils.smoothstep;
   const body=Math.min(1,progress+.056*ease(progress,.44,.94));
   const catchHip=ease(progress,.66,.882)*(1-ease(progress,.882,.957));
   const bounce=ease(progress,.945,.98)*(1-ease(progress,.98,1));
   root.position.lerpVectors(height,home,body);
   root.position.y-=.245*Math.sin(Math.PI*body);
   root.position.z+=.068*ease(body,.38,.84)+(rightLead?.047:.038)*catchHip-.011*bounce;
   for(const j of joints){
    const t=ease(body,j.delay,1);
    j.bone.quaternion.slerpQuaternions(j.from,j.to,t);
    j.bone.quaternion.multiply(twist.setFromAxisAngle(axis,j.bend*Math.sin(t*Math.PI)));
   }
   if(progress>0){
    const q=root.parent?.parent?.quaternion;
    const turn=progress*Math.PI/2;
    // Remove yaw from the actor transform. A standalone resting body has no mount.
    const pitch=q&&progress<1?Math.atan2(2*(q.w*q.x-q.y*q.z),1-2*(q.x*q.x+q.z*q.z)):turn;
    // Absorb the impulse in the upper back so it cannot pull the feet along.
    const recoil=Math.max(0,pitch-turn)*.86;
    root.position.applyQuaternion(twist.setFromAxisAngle(axis,(body-progress)*Math.PI/2-recoil));
    root.position.add(shift.set(0,.25*(body-progress),0).applyAxisAngle(axis,-pitch));
    root.quaternion.premultiply(twist);
    bones.get('spine02')?.rotateX(.65*recoil);
    bones.get('neck01')?.rotateX(.35*recoil-.15*catchHip-.11*bounce);
    bones.get('spine05')?.rotateX(-.11*catchHip);
    for(const leg of legs)leg?.plant(progress,pitch);
   }
  },
  restore(){
   if(!active)return;
   for(const j of joints)j.bone.quaternion.copy(j.from);
   root.position.copy(height);active=false;
  },
 };
}
