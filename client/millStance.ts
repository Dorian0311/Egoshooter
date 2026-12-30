import * as T from 'three';

const {clamp,lerp,smoothstep}=T.MathUtils;
const pitchAxis=new T.Vector3(1,0,0);

// Identities with identical faces can still have different habits. Keep
// these stable across equipment changes, respawns and network snapshots.
export function millBearing(id?:string){
 if(!id)return;
 let seed=2166136261;
 for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619);
 // Diffuse small differences between consecutively numbered squadmates.
 seed=Math.imul(seed^(seed>>>16),0x7feb352d);
 seed=Math.imul(seed^(seed>>>15),0x846ca68b);
 seed^=seed>>>16;
 const habit=()=>{
  seed=Math.imul(seed,1664525)+1013904223|0;
  return seed/2147483648;
 };
 const load=habit(),comfort=habit(),alert=habit();
 return {
  stance:.019*comfort,stagger:.018*habit(),side:load,
  pitch:.036*alert-.014,turn:.091*habit(),tilt:.041*load,
  carry:.215+.108*alert,sweep:.125*habit(),elbow:.047*comfort,
  period:5.7+1.5*habit(),start:Math.PI*habit(),shift:0,
 };
}
export type Bearing=NonNullable<ReturnType<typeof millBearing>>;

// Foundry reference skeleton. Distances are in metres, relative to the boot
// sole. An ankle target stays fixed at the floor while the heel pivots.
export function createMillStance(hips:T.Bone,phase:number,bearing?:Bearing){
 const pelvis=new T.Euler(0,0,0,'YXZ'),socket=new T.Vector3();
 let bend=0,velocity=0,clock=0;
 const bias=Math.sin(phase*1.73+.7);
 function lower(crouched:boolean,dt:number,reset:boolean){
  const target=Number(crouched);
  if(reset){bend=target;velocity=0;clock=0;}
  // Critically damped motion is reversible partway through a squat.
  const omega=16,d=bend-target,rate=velocity+omega*d,k=Math.exp(-omega*dt);
  velocity=(velocity-omega*dt*rate)*k;
  bend=target+(d+dt*rate)*k;
  clock+=dt;
  return bend;
 }
 function carry(weight:number,settle:number,pace:number,stopped:boolean){
  const rest=1-smoothstep(weight,0,1);
  const rise=stopped?smoothstep(settle,.14,.42):1;
  const idle=rest*rise;
  // Retain small clip variations. Let the pelvis travel back before the
  // knees fold, so the shoulders can move forward over the supporting boot.
  const y=lerp(.923,.535,bend),z=lerp(.066,.204,bend*(1.3-.3*bend));
  hips.position.y=lerp(hips.position.y,y,rest);
  hips.position.z+=rest*(z-.066)+.116*bend*(1-rest);
  if(stopped)hips.position.y-=.060*(1-rise)*rest*(1-bend);
  if(bearing){
   // Linger on a supporting leg and transfer the load between planted
   // boots. Counterbalance this roll at the chest, leaving the head level.
   const rhythm=clock*2*Math.PI/bearing.period+bearing.start;
   bearing.shift=idle*(1-.64*bend)*(.46*bearing.side+.62*Math.tanh(2.1*Math.sin(rhythm)));
   hips.position.x+=.027*bearing.shift;
  }else hips.position.x+=idle*(.010*bias+.009*Math.sin(clock*1.41+bias))*(1-.46*bend);
  // A walk passes over a more extended support knee than a run.
  hips.position.y+=.018*weight*(1-bend)*(1-smoothstep(pace,1.8,3.8));
  pelvis.setFromQuaternion(hips.quaternion);
  pelvis.z*=1-.62*bend;
  if(bearing)pelvis.z+=.039*bearing.shift;
  hips.quaternion.setFromEuler(pelvis);
 }
 function heel(upper:T.Object3D,ankle:T.Vector3,yaw:number,clearance:number){
  upper.getWorldPosition(socket);
  const back=(ankle.z-socket.z)*Math.cos(yaw)+(ankle.x-socket.x)*Math.sin(yaw);
  const height=socket.y-ankle.y;
  // Law of cosines at the ankle, with the work rig's thigh and shin.
  // Excess shin inclination is taken up by the heel, not by stretching
  // the tibia. Keep the end of the forefoot in its original footprint.
  const d=Math.hypot(back,height);
  const shin=Math.acos(clamp((d*d+.445**2-.437**2)/(.89*Math.max(.01,d)),-1,1));
  const excess=shin+Math.atan2(back,height)-.49;
  return clamp(excess,0,1.04)*smoothstep(excess,0,.16)*smoothstep(bend,0,.62)*
   (1-smoothstep(clearance,0,.085));
 }
 return {lower,carry,heel};
}

// The clips animate the belt and the weapon drives the ribcage. Reconcile
// their frames across the lumbar and thoracic joints instead of counter-
// rotating the entire difference at the topmost spine joint.
export function millSpine(bones:Map<string,T.Bone>){
 const waist=bones.get('spine05');
 const chain=['spine04','spine03','spine02'].map(name=>bones.get(name));
 if(!waist||chain.some(b=>!b))return;
 const links=chain.map((bone,i)=>({bone:bone!,share:[.18,.45,.76][i],sample:new T.Quaternion()}));
 const base=new T.Quaternion(),parent=new T.Quaternion(),world=new T.Quaternion(),arc=new T.Quaternion();
 let adjusted=false;
 return {
  restore(){
   if(adjusted)for(const link of links)link.bone.quaternion.copy(link.sample);
   adjusted=false;
  },
  follow(chest:T.Quaternion,bend:number){
   waist.getWorldQuaternion(base);
   parent.copy(base);
   for(const {bone,share,sample} of links){
    sample.copy(bone.quaternion);
    world.copy(base).slerp(chest,share);
    const curve=4*share*(1-share);
    world.multiply(arc.setFromAxisAngle(pitchAxis,-curve*(.037+.054*bend)));
    bone.quaternion.copy(parent.invert().multiply(world));
    parent.copy(world);
   }
   adjusted=true;
  },
 };
}
