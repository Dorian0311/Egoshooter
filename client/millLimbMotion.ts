import * as T from 'three';
import type {BodyPartItem} from '../shared/remains';
import {passiveLimb} from './passiveLimb';
import {projectionPoints} from './limbGeometry';
import type {ContactPatch} from './contactShadows';

const up=new T.Vector3(0,1,0),xAxis=new T.Vector3(1,0,0);
const euler=new T.Euler(),spin=new T.Quaternion(),offset=new T.Vector3(),axis=new T.Vector3();
const bounds=new T.Box3(),point=new T.Vector3();
const {smoothstep,clamp}=T.MathUtils;

// Fit the socket to the carrying axis. The first airborne frame compensates
// for this transform to preserve the original world pose down to the fingers.
export function orientLimb(body:T.Group,item:Pick<BodyPartItem,'part'>){
 body.position.set(0,0,0);
 const cap=body.getObjectByName('wound-'+item.part);
 if(item.part!=='head'&&cap&&cap.position.lengthSq()>.002){
  body.quaternion.setFromUnitVectors(axis.copy(cap.position).normalize(),up);
 }
 body.updateWorldMatrix(true,true);
 // All skinning is already baked. Measure the exact rotated silhouette
 // without walking the Object3D hierarchy again per mesh.
 bounds.makeEmpty();
 body.traverse(mesh=>{
  if(!(mesh instanceof T.Mesh))return;
  const p=projectionPoints(mesh.geometry,'bounds')??mesh.geometry.getAttribute('position'),m=mesh.matrixWorld.elements;
  if(!p)return;
  const min=bounds.min,max=bounds.max;
  for(let i=0;i<p.count;i++){
   const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
   const a=m[0]*x+m[4]*y+m[8]*z+m[12],b=m[1]*x+m[5]*y+m[9]*z+m[13],c=m[2]*x+m[6]*y+m[10]*z+m[14];
   if(a<min.x)min.x=a;if(a>max.x)max.x=a;
   if(b<min.y)min.y=b;if(b>max.y)max.y=b;
   if(c<min.z)min.z=c;if(c>max.z)max.z=c;
  }
 });
 body.position.sub(bounds.getCenter(point));
 return bounds.max.y-bounds.min.y;
}

// Track the lower contour in narrow strips along the length of the
// rolling mesh. A bent knee and a heel may support the same leg while
// the intervening cloth is several centimetres above the paving.
class Footprint {
 private readonly axis=new T.Vector3();
 private readonly points:T.Vector3[];
 private readonly center=new T.Vector3();
 private yaw=0;
 private base=0;
 private readonly size:number;
 constructor(readonly head:boolean,private readonly leg:boolean,private readonly add:ContactPatch){
  this.size=leg?.245:.206;
  this.points=Array.from({length:head?1:leg?5:4},()=>new T.Vector3());
 }
 begin(root:T.Group){
  this.center.copy(root.position);
  this.axis.copy(up).applyQuaternion(root.quaternion);
  this.axis.y=0;this.axis.normalize();
  this.yaw=Math.atan2(this.axis.x,this.axis.z);
  for(const sample of this.points)sample.y=Infinity;
 }
 sample(x:number,y:number,z:number){
  x-=this.center.x;z-=this.center.z;
  const n=this.points.length,d=this.axis.x*x+this.axis.z*z;
  const p=this.points[clamp(Math.floor(n*.5+d/this.size),0,n-1)];
  if(y<p.y)p.set(x,y,z);
 }
 setFloor(low:number,hop:number){this.base=low-hop;}
 draw(root:T.Group,floor:number){
  for(const p of this.points){
   const height=p.y-this.base;
   if(height>=.215)continue;
   const fade=1-smoothstep(height,.006,.215);
   const width=(this.head?.5:this.leg?.39:.318)+height;
   this.add(root.position.x+p.x,floor,root.position.z+p.z,this.yaw,width,
    (this.head?.51:2.86*this.size)+height,fade*(this.head?.74:.63));
  }
 }
}

// Tight projection of the visible triangles onto world up. Runs during the
// short ground roll, then caches the final support height. Ignore invisible
// groups and unused indices in partitioned meshes.
export function floorProjection(root:T.Object3D,moving=false,print?:Footprint){
 let low=Infinity;
 root.updateWorldMatrix(true,true);
 root.traverse(mesh=>{
  if(!(mesh instanceof T.Mesh))return;
  for(let node:T.Object3D|null=mesh;node&&node!==root;node=node.parent)if(!node.visible)return;
  const g=mesh.geometry;
  const packed=moving?undefined:projectionPoints(g,print&&!print.head?'strips':'floor');
  const p=packed??g.getAttribute('position');
  if(!p)return;
  const index=packed?null:g.index,start=g.drawRange.start,end=Math.min(start+g.drawRange.count,index?.count??p.count);
  const m=mesh.matrixWorld.elements,step=moving?Math.max(1,Math.ceil((end-start)/1024)):1;
  for(let i=start;i<end;i+=step){
   const j=index?index.getX(i):i;
   const a=p.getX(j),b=p.getY(j),c=p.getZ(j);
   const y=a*m[1]+b*m[5]+c*m[9]+m[13];
   if(print&&y<low+.215)print.sample(a*m[0]+b*m[4]+c*m[8]+m[12],y,a*m[2]+b*m[6]+c*m[10]+m[14]);
   if(y<low)low=y;
  }
 });
 return Number.isFinite(low)?low:0;
}

let cloud=new Float32Array(8192*3),axial=new Float32Array(8192);
// Find a low, supported rest pose. A fixed quarter turn can leave a
// bent arm balanced on its fingertips. Measure both halves of the relaxed
// silhouette and tilt around their actual contacts, once per landing.
function balanceLimb(body:T.Group,part:string){
 const socket=body.getObjectByName('wound-'+part);
 if(!socket)return;
 body.updateWorldMatrix(true,true);
 const local=body.matrixWorld.clone().invert().premultiply(new T.Matrix4().makeRotationFromQuaternion(body.quaternion));
 const origin=socket.getWorldPosition(new T.Vector3()).applyMatrix4(local);
 const m=new T.Matrix4(),v=new T.Vector3();
 let size=0,far=0;
 const tip=new T.Vector3();
 body.traverse(mesh=>{
  if(!(mesh instanceof T.Mesh)||!mesh.visible)return;
  const g=mesh.geometry,p=g.attributes.position,index=g.index;
  const first=g.drawRange.start,end=Math.min(first+g.drawRange.count,index?.count??p.count);
  m.multiplyMatrices(local,mesh.matrixWorld);
  const whole=first===0&&end===(index?.count??p.count);
  const count=whole?p.count:end-first;
  if(size+count>axial.length){
   axial=new Float32Array(Math.max(size+count,axial.length*2));
   const next=new Float32Array(axial.length*3);next.set(cloud);cloud=next;
  }
  const e=m.elements,tx=e[12]-origin.x,ty=e[13]-origin.y,tz=e[14]-origin.z;
  for(let i=0;i<count;i++){
   const j=whole?i:index?index.getX(i+first):i+first;
   const x=p.getX(j),y=p.getY(j),z=p.getZ(j);
   const a=e[0]*x+e[4]*y+e[8]*z+tx,b=e[1]*x+e[5]*y+e[9]*z+ty,c=e[2]*x+e[6]*y+e[10]*z+tz;
   const k=3*size++,d=a*a+b*b+c*c;
   cloud[k]=a;cloud[k+1]=b;cloud[k+2]=c;
   if(d>far){far=d;tip.set(a,b,c);}
  }
 });
 if(far<.04)return;
 const length=Math.sqrt(far);
 tip.divideScalar(length);
 const x=tip.x,y=tip.y,z=tip.z;
 const u=new T.Vector3(0,0,-1).addScaledVector(tip,z);
 if(u.lengthSq()<.001)u.set(1,0,0).addScaledVector(tip,-x);
 u.normalize();
 const w=new T.Vector3().crossVectors(tip,u),best=u.clone();
 for(let i=0;i<size;i++)axial[i]=x*cloud[3*i]+y*cloud[3*i+1]+z*cloud[3*i+2];
 let score=Infinity;
 function tilt(nx:number,ny:number,nz:number,stride:number,steps:number,angle=0){
  let low=0,high=0,back=0,front=0,left=0,right=0;
  for(let j=0;j<steps;j++){
   low=left=right=Infinity;high=-Infinity;
   const a=nx+x*angle,b=ny+y*angle,c=nz+z*angle;
   for(let i=0;i<size;i+=stride){
    const t=axial[i],h=a*cloud[3*i]+b*cloud[3*i+1]+c*cloud[3*i+2];
    if(h<low)low=h;if(h>high)high=h;
    // Keep an elbow or knee near the middle from acting as the only
    // support for the distal half of a bent limb.
    if(t<length*.6){if(h<left){left=h;back=t;}}
    else if(h<right){right=h;front=t;}
   }
   if(Math.abs(left-right)<.00015)break;
   if(j+1<steps)angle=clamp(angle+(left-right)/Math.max(front-back,length*.23),-.53,.53);
  }
  const scale=1/Math.sqrt(1+angle*angle);
  const cost=(high-low+2*Math.abs(left-right))*scale+.013*(1+nz);
  if(cost<score){
   score=cost;
   best.set(nx+x*angle,ny+y*angle,nz+z*angle).multiplyScalar(scale);
  }
 }
 for(let i=0;i<24;i++){
  const t=i*Math.PI/12;
  v.copy(u).multiplyScalar(Math.cos(t)).addScaledVector(w,Math.sin(t));
  tilt(v.x,v.y,v.z,Math.max(1,Math.floor(size/144)),3);
 }
 // Coarse samples only locate an orientation. The final contact solve
 // uses every vertex, including fingertips, before calculating the lift.
 const angle=Math.atan2(best.dot(w),best.dot(u));
 score=Infinity;
 for(let i=-1;i<=1;i++){
  const t=angle+i*Math.PI/29;
  v.copy(u).multiplyScalar(Math.cos(t)).addScaledVector(w,Math.sin(t));
  tilt(v.x,v.y,v.z,Math.max(1,Math.floor(size/512)),4);
 }
 const start=best.dot(tip);score=Infinity;
 v.copy(best).addScaledVector(tip,-start).normalize();
 tilt(v.x,v.y,v.z,1,5,start/Math.sqrt(1-start*start));
 return new T.Quaternion().setFromUnitVectors(best,new T.Vector3(0,0,-1));
}

// Prime the actual uniform's relaxed shape while loading, then restore
// the launch pose. Clones reuse the result, regardless of their yaw.
export function prepareLimbRest(body:T.Group,part:BodyPartItem['part']){
 const flex=passiveLimb(body);
 if(!flex)return;
 flex.flight(1.5,1);
 const rest=balanceLimb(body,part);
 if(rest)body.userData.limbRest=rest.toArray();
 flex.flight(0);
}

export type LimbDrops=(at:T.Vector3,velocity:T.Vector3,axis:T.Vector3,floor:number,impact:boolean,strength:number)=>void;

// Sample the rotating wound, not the item's network centre. Short flight
// samples include the tangential speed contributed by the limb's spin.
function freshTrail(body:T.Group,item:BodyPartItem,emit:LimbDrops){
 const socket=body.getObjectByName('wound-'+item.part);
 if(!socket||item.state!=='flying'||item.throwerId)return;
 const at=new T.Vector3(),prior=new T.Vector3(),velocity=new T.Vector3(),axis=new T.Vector3();
 const start=item.spawnedAt;
 let last=-Infinity,slot=-1;
 return (p:BodyPartItem,now:number,floor:number,enabled:boolean)=>{
  const age=now-start,impact=p.state==='ground';
  if(age<0||now<last||age>2300||p.throwerId||p.spawnedAt!==start)return false;
  const tick=Math.floor(age/45);
  if(!impact&&(tick===slot||age>940))return true;
  socket.updateWorldMatrix(true,false);at.setFromMatrixPosition(socket.matrixWorld);
  const elapsed=now-last;
  if(!impact){
   if(elapsed>0&&elapsed<142)velocity.subVectors(at,prior).multiplyScalar(1000/elapsed).clampLength(0,8);
   else velocity.set(p.vx,p.vy,p.vz);
  }
  if(enabled&&slot>=0&&elapsed>0&&elapsed<190){
   axis.setFromMatrixColumn(socket.matrixWorld,1).normalize();
   if(impact)at.y=floor+.009;
   emit(at,velocity,axis,floor,impact,impact?.76:1-T.MathUtils.smoothstep(age,135,1050)*.81);
  }
  last=now;slot=tick;prior.copy(at);
  return !impact;
 };
}

export function createLimbMotion(root:T.Group,body:T.Group,item:BodyPartItem,launchCenter?:T.Vector3,emit?:LimbDrops,support?:ContactPatch){
 let drip=emit&&freshTrail(body,item,emit);
 const head=item.part==='head',leg=item.part.startsWith('leg');
 const print=support&&new Footprint(head,leg,support);
 const flex=head?undefined:passiveLimb(body);
 const prepared=body.userData.limbRest as number[]|undefined;
 let rest=prepared?new T.Quaternion().fromArray(prepared):undefined;
 const settleTime=leg?.29:head?.19:.245;
 const base=body.position.clone(),release=new T.Vector3(),relative=new T.Quaternion();
 const current=new T.Quaternion(),impact=new T.Quaternion();
 let state:BodyPartItem['state']|undefined,start=item.spawnedAt,landed=0,lastTime=-Infinity;
 let pitch=0,yaw=0,roll=0,settled=false,dirty=true;
 if(item.throwerId)flex?.held();
 if(launchCenter){
  relative.setFromEuler(euler.set(item.pitch,item.yaw,item.roll,'YXZ')).invert().multiply(spin.copy(body.quaternion).invert());
  release.copy(launchCenter).sub(point.set(item.x,item.y,item.z))
   .sub(offset.copy(base).applyQuaternion(spin)).clampLength(0,1);
 }
 return {
  held(){
   drip=undefined;
   if(state!=='held')flex?.held();
   body.position.copy(base);relative.identity();release.setScalar(0);state='held';settled=false;
  },
  invalidate(){dirty=true;},
  update(p:BodyPartItem,now:number,flight:number,floor:number,flow=true){
   const flying=p.state==='flying';
   if(now<lastTime||p.spawnedAt!==start){
    relative.identity();release.setScalar(0);state=undefined;start=p.spawnedAt;
   }
   lastTime=now;
   // Authoritative origin, including the original bounded extrapolation.
   root.position.set(p.x+p.vx*flight,p.y+p.vy*flight-4.9*flight*flight,p.z+p.vz*flight);
   if(flying){
    root.quaternion.setFromEuler(euler.set(p.pitch+p.spinX*flight,p.yaw+p.spinY*flight,p.roll+p.spinZ*flight,'YXZ')).multiply(relative);
    body.position.copy(base);
    const age=Math.max(0,(now-start)*.001);
    if(flex)body.position.add(flex.flight(Math.min(1.5,age)));
    if(age<.18)body.position.addScaledVector(offset.copy(release).applyQuaternion(spin.copy(root.quaternion).invert()),1-smoothstep(age,0,.18));
    // Keep an elongated piece out of the floor while its centre is still
    // airborne. Only evaluate the mesh within reach of the surface.
    if(age>0&&root.position.y-floor<(head?.26:leg?.66:.54)){
     // Keep a planted boot at its exact rendered height on release.
     // The clearance for the rolling piece comes in over the next steps.
     const lift=floor+.008*smoothstep(age,0,.065)-floorProjection(body,true);
     if(lift>0)body.position.addScaledVector(axis.copy(up).applyQuaternion(spin.copy(root.quaternion).invert()),lift);
    }
    if(drip&&!drip(p,now,floor,flow))drip=undefined;
    state='flying';settled=false;return;
   }
   if(state!=='ground'){
    landed=state==='flying'?now:now-1000;
    impact.copy(root.quaternion);state='ground';settled=false;
    if(flex&&!rest){
     flex.flight(1.5,1);
     rest=balanceLimb(body,p.part);
    }
   }
   if(settled&&!dirty&&pitch===p.pitch&&yaw===p.yaw&&roll===p.roll){
    print?.draw(root,floor);
    return;
   }
   pitch=p.pitch;yaw=p.yaw;roll=p.roll;
   const u=clamp((now-landed)/1000/settleTime,0,1);
   const oscillation=Math.sin(u*Math.PI)*(1-u);
   current.setFromEuler(euler.set(rest?Math.PI/2:p.pitch,p.yaw,rest?0:p.roll,'YXZ'));
   if(rest)current.multiply(rest);
   root.quaternion.slerpQuaternions(impact,current,1-(1-u)**3);
   if(u<1)root.quaternion.multiply(spin.setFromAxisAngle(xAxis,.12*Math.sin(3*Math.PI*u)*oscillation));
   body.position.copy(base);
   if(flex)body.position.add(flex.flight(u===1?1.5:Math.max(0,(now-start)*.001),u));
   // Server support height is 10 cm above terrain or a solid world prop.
   print?.begin(root);
   const low=floorProjection(body,u<1,print);
   const contact=Math.max(floor,p.y-.10)+.004-low;
   const hop=(leg?.026:head?.055:.039)*oscillation;
   body.position.addScaledVector(axis.copy(up).applyQuaternion(spin.copy(root.quaternion).invert()),contact+hop);
   if(print){print.setFloor(low,hop);print.draw(root,floor);}
   if(drip&&!drip(p,now,floor,flow))drip=undefined;
   settled=u===1;dirty=false;
  },
 };
}
