import * as T from 'three';
import type {BodyPart} from '../shared/injuries';

const {smoothstep,clamp}=T.MathUtils;
const tau=Math.PI*2;
const sheet=16,beads=5,round=7,sides=8,rings=sheet+beads*round;
const stride=(sheet-1+beads*(round-1))*sides*6;
const cos=Float64Array.from({length:sides},(_,i)=>Math.cos(i*tau/sides));
const sin=Float64Array.from({length:sides},(_,i)=>Math.sin(i*tau/sides));
const cap=Float64Array.from({length:round},(_,i)=>-Math.cos(i*Math.PI/(round-1)));
const belly=Float64Array.from({length:round},(_,i)=>Math.sin(i*Math.PI/(round-1)));
const pigment=Float64Array.from({length:rings},(_,i)=>.55+.55*smoothstep(i,0,9));
let topology:Uint16Array|undefined;

// All streams have the same topology. Build the maximum layout during
// warmup, keeping a private index buffer for each active event.
function indices(total:number){
 if(!topology||topology.length<total*stride){
  topology=new Uint16Array(total*stride);
  let at=0;
  for(let s=0;s<total;s++)for(let i=1;i<rings;i++){
   if(i>=sheet&&(i-sheet)%round===0)continue;
   for(let j=0;j<sides;j++){
    const a=(s*rings+i)*sides+j,b=(s*rings+i)*sides+(j+1)%sides;
    topology[at++]=a-sides;topology[at++]=b-sides;topology[at++]=a;
    topology[at++]=b-sides;topology[at++]=b;topology[at++]=a;
   }
  }
 }
 return new T.BufferAttribute(topology.slice(0,total*stride),1);
}

// A short connected sheet breaks into parcels. Each parcel samples the
// socket at its own release time, then travels independently under gravity.
// The entire burst, including the rounded ends, stays in one indexed draw.
export function createWoundFlow(part:BodyPart,seed:number,high:boolean){
 const head=part==='head',leg=part.startsWith('leg');
 const count=high?8:5,total=count+(high?4:3);
 const points=Array.from({length:sheet},()=>new T.Vector3());
 const widths=new Float32Array(sheet),flats=new Float32Array(sheet);
 const pose=()=>({t:-1,origin:new T.Vector3(),out:new T.Vector3(),side:new T.Vector3(),velocity:new T.Vector3()});
 const history=Array.from({length:48},pose),air=Array.from({length:48},pose);
 const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.31,envMapIntensity:.54});
 const g=new T.BufferGeometry();
 const n=total*rings*sides;
 const positions=new T.BufferAttribute(new Float32Array(n*3),3).setUsage(T.DynamicDrawUsage);
 const normals=new T.BufferAttribute(new Float32Array(n*3),3).setUsage(T.DynamicDrawUsage);
 const colors=new T.BufferAttribute(new Float32Array(n*3),3);
 const strands=Array.from({length:total},(_,s)=>{
  const phase=s*2.39996+seed%71;
  const trailing=s>=count;
  const length=.086+.062*(.5+.5*Math.sin(phase))+(s%3===0?.045:0);
  const x=Math.cos(phase),z=Math.sin(phase),r=trailing?(s===count?.0069:.0043):s===0?.0087:s%2?.0053:.0039;
  const direction=.23+.32*(1+Math.sin(phase*3.5)),lag=s===0||s===count?0:.042*(1+x);
  const join=.008+.013*(.5+.5*Math.sin(phase*3.6))+(s===0?.005:0);
  for(let i=0;i<rings;i++){
   const tint=.12*Math.sin(i*.27+phase);
   for(let j=0;j<sides;j++){
    const shade=pigment[i]*(.87+.12*sin[j]+tint);
    colors.setXYZ((s*rings+i)*sides+j,shade*.179,.0013*shade,.0044*shade);
   }
  }
  return {x,z,phase,r,direction,lag,join,period:(length-join)/beads,trailing};
 });
 g.setAttribute('position',positions);g.setAttribute('normal',normals);
 g.setAttribute('color',colors);g.setIndex(indices(total));
 g.boundingSphere=new T.Sphere(new T.Vector3(),2.3);
 const mesh=new T.Mesh(g,mat);mesh.name='wound-flow-'+part;mesh.receiveShadow=mesh.castShadow=true;
 const q=new T.Quaternion(),dir=new T.Vector3(),side=new T.Vector3(),across=new T.Vector3();
 const tangent=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3(),radial=new T.Vector3();
 const travel=new T.Vector3(),center=new T.Vector3(),inherited=new T.Vector3();
 let at=-1,frames=0,airFrames=0,ground=0;
 function capture(index:number,poses:typeof history,object:T.Object3D,age:number,previous:boolean){
  const live=poses[index],prior=poses[(index-1+poses.length)%poses.length];
  live.t=age;
  object.updateWorldMatrix(true,false);
  object.matrixWorld.decompose(live.origin,q,radial);
  live.out.set(0,1,0).applyQuaternion(q);
  live.side.set(1,0,0).applyQuaternion(q);
  if(previous&&age-prior.t>.001)live.velocity.subVectors(live.origin,prior.origin).multiplyScalar(1/(age-prior.t)).clampLength(0,9);
  else live.velocity.setScalar(0);
  return live;
 }
 function basis(){
  u.addScaledVector(tangent,-u.dot(tangent));
  if(u.lengthSq()<1e-8){
   if(Math.abs(tangent.z)<.9)u.set(0,0,1);else u.set(0,1,0);
   u.cross(tangent);
  }
  u.normalize();v.crossVectors(tangent,u);
 }
 function ring(k:number,p:T.Vector3,radius:number,flat:number,slope:number,along=0){
  const dst=positions.array,normal=normals.array;
  for(let j=0;j<sides;j++){
   const idx=3*(k*sides+j),a=cos[j]*flat,b=sin[j]/flat;
   const y=(u.y*a+v.y*b)*radius+tangent.y*along+p.y;
   // Flatten the underside against the paving with a continuous slope.
   // Keep the normal consistent with the local vertical compression.
   const h=y-ground;
   const gain=h<.012?.012/(.024-h):1;
   dst[idx]=(u.x*a+v.x*b)*radius+tangent.x*along+p.x;
   dst[idx+1]=gain<1?ground+.012*gain:y;
   dst[idx+2]=(u.z*a+v.z*b)*radius+tangent.z*along+p.z;
   const nx=cos[j]/flat,ny=sin[j]*flat;
   const x=u.x*nx+v.x*ny-tangent.x*slope;
   const z=u.z*nx+v.z*ny-tangent.z*slope;
   const dy=(u.y*nx+v.y*ny-tangent.y*slope)/(gain*gain);
   const r=1/(Math.sqrt(x*x+dy*dy+z*z)||1);
   normal[idx]=x*r;normal[idx+1]=dy*r;normal[idx+2]=z*r;
  }
 }
 function update(socket:T.Object3D,age:number,floor:number,released?:T.Object3D){
  if(age<0||age>=1.55)return false;
  const prev=history[at];
  if(prev&&prev.t===age)return true;
  if(prev&&(age<prev.t||age-prev.t>.18))frames=airFrames=0;
  at=(at+1)%history.length;frames=Math.min(frames+1,history.length);
  const live=capture(at,history,socket,age,frames>1);
  mesh.position.copy(live.origin);
  ground=floor+.0004-mesh.position.y;
  // Both ends share one surface and submission. Keep separate histories
  // so dropping or picking up a piece can never bridge two distant poses.
  if(released&&age<.67){
   capture(at,air,released,age,airFrames>0);
   airFrames=Math.min(airFrames+1,air.length);
  }else airFrames=0;
  const active=airFrames?total:count;
  g.boundingSphere!.radius=airFrames?Math.max(2.3,live.origin.distanceTo(air[at].origin)+1.4):2.3;
  for(let s=0;s<active;s++){
   const {phase,x,z,r,direction,lag:delay,join,period,trailing}=strands[s];
   const poses=trailing?air:history,limit=trailing?airFrames:frames;
   const poseAt=(k:number)=>poses[(at-k+poses.length)%poses.length];
   const anchor=poses[at];
   const elapsed=age-delay,time=clamp(elapsed,0,join);
   const strength=smoothstep(elapsed,0,.013)*(1-(trailing?smoothstep(age,.19,.67):smoothstep(age,.67,1.55)));
   let lag=0;
   // Walk from youngest to oldest. A pause or a late snapshot has one
   // valid socket sample and still gives a finite trajectory.
   function sample(p:T.Vector3,flight:number){
    const when=age-flight;
    while(lag<limit-1&&poseAt(lag+1).t>when)lag++;
    const a=poseAt(lag),b=poseAt(Math.min(lag+1,limit-1));
    const k=a===b?0:clamp((a.t-when)/(a.t-b.t),0,1);
    p.lerpVectors(a.origin,b.origin,k).sub(mesh.position);
    dir.lerpVectors(a.out,b.out,k).normalize();
    side.lerpVectors(a.side,b.side,k).normalize();
    across.crossVectors(dir,side);
    const pulse=.5+.5*Math.cos(21*(when-delay)+.64*z);
    const pressure=(.28+.72*pulse**3)*Math.exp(-1.85*when);
    const speed=(trailing?1.34+.096*a.velocity.length():head?3.48:leg?2.36:2.9)*pressure*(.85+.22*z);
    const drift=.32*Math.sin(phase+when*38)+.14*Math.sin(phase*2+when*83);
    travel.copy(dir).addScaledVector(side,x*direction+drift).addScaledVector(across,z*direction-.52*drift).multiplyScalar(speed);
    p.addScaledVector(dir,-.003).addScaledVector(side,x*.024).addScaledVector(across,z*.019).addScaledVector(travel,flight);
    // Both origins can move rapidly during a fall. Inherit part of their
    // travel at release, then lose speed faster than the moving socket.
    const carry=trailing?.69:.58;
    inherited.lerpVectors(a.velocity,b.velocity,k);
    p.addScaledVector(inherited,flight*carry/(1+flight*6));
    travel.addScaledVector(inherited,carry/(1+flight*6)**2);
    p.y-=4.9*flight*flight;
    p.y=Math.max(p.y,floor+.008-mesh.position.y);
    return pulse;
   }
   const pinch=.49+.179*Math.sin(phase+elapsed*118);
   const wave=.5+.5*Math.cos(phase-elapsed*139);
   for(let i=0;i<sheet;i++){
    const t=i/(sheet-1),flight=time*t,when=age-flight;
    const pulse=sample(points[i],flight);
    // The thin section creeps along the moving sheet. Keep the centre
    // of the root pinned, and break up the silhouette before separation.
    const ripple=.24*Math.sin(phase-when*207)+.15*Math.sin(phase*1.65-when*373);
    const bend=Math.sin(Math.PI*t)*r*strength;
    points[i].addScaledVector(side,bend*(.72*Math.sin(phase+when*138)+.21*Math.sin(when*211)))
     .addScaledVector(across,bend*(.45*Math.sin(phase*3+when*124)));
    const constrict=1-(.34+.62*wave)*(1-smoothstep(Math.abs(t-pinch),.013,.228));
    const neck=(1-.59*smoothstep(t,.14,.56)+.4*smoothstep(t,.7,.905))*constrict;
    const bulb=Math.sqrt(1-smoothstep(t,.9,1));
    widths[i]=r*strength*(1+ripple)*neck*bulb*(.72+.35*pulse);
    flats[i]=1+(.63+.36*x)*(1-smoothstep(t,.03,.68));
   }
   for(let i=0;i<sheet;i++){
    const next=Math.min(i+1,sheet-1),last=Math.max(0,i-1);
    tangent.subVectors(points[next],points[last]);
    const span=tangent.length();
    if(span<1e-6)tangent.copy(anchor.out);
    else tangent.multiplyScalar(1/span);
    if(!i)u.copy(anchor.side);
    basis();
    const slope=clamp((widths[next]-widths[last])/Math.max(span,.001),-3,3);
    ring(s*rings+i,points[i],widths[i],flats[i],slope);
   }
   // The age of a parcel increases continuously across slot changes.
   // Preserve the launch direction rather than stretching one triangle
   // across the distance travelled during a pressure pulse.
   for(let i=0;i<beads;i++){
    const span=Math.max(0,elapsed-time),life=span%period+i*period;
    const flight=time+Math.min(life,Math.max(0,span));
    const pulse=sample(center,flight);
    const release=elapsed-flight;
    const size=.71+.27*Math.sin(phase+release*193);
    const drop=r*strength*size*(.6+.58*pulse)*smoothstep(life,0,.008)*
     (1-smoothstep(life,period*(beads-.93),period*beads))*Number(life<=span);
    travel.y-=9.8*flight;
    const speed=travel.length();
    if(speed<.001)tangent.copy(anchor.out);else tangent.copy(travel).multiplyScalar(1/speed);
    u.copy(anchor.side);basis();
    const stretch=1+Math.min(1.76,.46*speed)/(1+life*20),shape=1+.17*Math.sin(phase+release*167);
    for(let j=0;j<round;j++){
     ring(s*rings+sheet+i*round+j,center,drop*belly[j]*(1+.17*cap[j]),shape,
      -cap[j]/Math.max(.06,belly[j]*stretch),drop*stretch*cap[j]);
    }
   }
  }
  g.setDrawRange(0,active*stride);
  const size=active*rings*sides*3;
  for(const a of [positions,normals]){a.clearUpdateRanges();a.addUpdateRange(0,size);a.needsUpdate=true;}
  return true;
 }
 return {mesh,update,dispose(){mesh.removeFromParent();g.dispose();mat.dispose();}};
}
