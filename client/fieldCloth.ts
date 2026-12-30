import * as T from 'three';
import type {Player} from '../shared/game';
import type {GaitSample} from './strideMotion';
import {thighContact} from './fieldContact';
import type {FieldRig} from './fieldThreads';

const sectors=16,step=1/120;
// Both the spring solver and thigh contact constrain offsets to 38 mm.
// Only vouch for the buffer version written here, never a later external edit.
const uploaded=new WeakMap<T.BufferAttribute,number>();
export function clothMovement(buffer:T.BufferAttribute|T.InterleavedBufferAttribute){
 return buffer instanceof T.BufferAttribute&&uploaded.get(buffer)===buffer.version ? .038 : 0;
}
const {clamp,smoothstep}=T.MathUtils;
type Surface='hem'|'sleeve'|'trousers';
type Point={index:number;x:number;y:number;z:number;weight:number;sector:number;t:number;fold:number};

type Selection={points:Point[];ranges:{first:number;last:number}[];coeffs:Float64Array;indices:Uint32Array};
// Flatten the interpolation weights once per uniform. Upper and lower
// surfaces can share a vertex stream, but each actor owns its positions.
function pack(points:Point[],ranges:Selection['ranges']):Selection{
 const coeffs=new Float64Array(points.length*7),indices=new Uint32Array(points.length*2);
 for(let i=0;i<points.length;i++){
  const {index,x,y,z,weight,sector,t,fold}=points[i];
  indices[2*i]=index*3;indices[2*i+1]=sector*3;
  const k=7*i,a=weight*(1-t),b=weight*t;
  coeffs[k]=x;coeffs[k+1]=y;coeffs[k+2]=z;
  coeffs[k+3]=a;coeffs[k+4]=b;coeffs[k+5]=a*fold;coeffs[k+6]=b*fold;
 }
 return {points,ranges,coeffs,indices};
}
const cuts=new WeakMap<T.BufferAttribute|T.InterleavedBufferAttribute,Map<Surface,Selection>>();

// Work in bind space. Skinning subsequently moves these folds with each limb.
// The same coordinates on both sides of UV seams get identical weights.
function collect(geometry:T.BufferGeometry,part:Surface,short:boolean){
 const position=geometry.getAttribute('position') as T.BufferAttribute,uv=geometry.getAttribute('uv');
 position.setUsage(T.DynamicDrawUsage);
 const pattern=cuts.get(uv)??new Map<Surface,Selection>();
 const cut=pattern.get(part);
 if(cut)return {position,...cut};
 const points:Point[]=[],ranges:{first:number;last:number}[]=[];
 for(let index=0;index<position.count;index++){
  const x=position.getX(index),y=position.getY(index),z=position.getZ(index),ax=Math.abs(x);
  let weight=0;
  if(part==='hem'&&ax<.224&&y>(short?.795:.7)){
   // The M1943 hem is in the first fabric tile of the equipment atlas.
   // Keep the belt, pouches and webbing rigid even when they overlap the tunic.
   if(short&&(uv.getX(index)>.25||uv.getY(index)>.25))continue;
   weight=smoothstep(1.01-y,0,short?.197:.29);
  }else if(part==='sleeve'&&y>1.015){
   weight=smoothstep(ax,.245,.37)*(1-smoothstep(ax,.39,.514))*.19;
  }else if(part==='trousers'){
   weight=smoothstep(y,.29,.45)*(1-smoothstep(y,.49,.665))*.22;
  }
  if(weight<.0001)continue;
  const angle=(Math.atan2(z+.012,x)/(2*Math.PI)+1)*sectors;
  const fold=part==='hem'?1:Math.cos((part==='sleeve'?ax:y)*93+z*28);
  points.push({index,x,y,z,weight,sector:Math.floor(angle)%sectors,t:angle%1,fold});
  const last=ranges[ranges.length-1];
  if(!last||index-last.last>40)ranges.push({first:index,last:index});
  else last.last=index;
 }
 const selection=pack(points,ranges);
 pattern.set(part,selection);cuts.set(uv,pattern);
 return {position,...selection};
}

export function fieldCloth(fabric:Map<string,T.SkinnedMesh>,short:boolean,phase:number,named:Map<string,T.Bone>,rig?:FieldRig){
 const hem=fabric.get(short?'Field finish':'blouse')!;
 const surfaces=[
  collect(hem.geometry,'hem',short),
  collect(fabric.get('blouse')!.geometry,'sleeve',short),
  collect(fabric.get('breeches')!.geometry,'trousers',short)
 ];
 let collide:ReturnType<typeof thighContact>|undefined;
 // A circumferential spring mesh hangs from the belt. Project the nodes back
 // outside the skinned inner layer and cap local stretch during rapid turns.
 const nodes=Array.from({length:sectors},(_,i)=>{
  const angle=i*2*Math.PI/sectors,nx=Math.cos(angle),nz=Math.sin(angle);
  const rest=new T.Vector3(nx*.19,0,nz*.154);
  return {nx,nz,rest,p:rest.clone(),previous:rest.clone(),offset:new T.Vector3(),length:0};
 });
 for(const [i,n] of nodes.entries())n.length=n.rest.distanceTo(nodes[(i+1)%sectors].rest);
 const delta=new T.Vector3(),velocity=new T.Vector3();
 const buffers=new Set(surfaces.map(s=>s.position));
 const shifts=new Float64Array(3*(sectors+1));
 function upload(contact=0,grounded=false){
  for(let i=0;i<=sectors;i++)nodes[i%sectors].offset.toArray(shifts,i*3);
  for(const buffer of buffers)buffer.clearUpdateRanges();
  for(const {position,coeffs:c,indices,ranges} of surfaces){
   const dst=position.array;
   for(let i=0,k=0;i<indices.length;i+=2,k+=7){
    const j=indices[i],s=indices[i+1];
    dst[j]=c[k]+c[k+3]*shifts[s]+c[k+4]*shifts[s+3];
    dst[j+1]=c[k+1]+c[k+5]*shifts[s+1]+c[k+6]*shifts[s+4];
    dst[j+2]=c[k+2]+c[k+5]*shifts[s+2]+c[k+6]*shifts[s+5];
   }
   for(const {first,last} of ranges)position.addUpdateRange(first*3,(last-first+1)*3);
  }
  if(contact>0){
   collide??=thighContact(hem,named,surfaces[0].points);
   collide(contact,rig?.threads,grounded);
  }
  for(const buffer of buffers){
   buffer.needsUpdate=true;
   uploaded.set(buffer,buffer.version);
  }
 }
 let lastX=0,lastZ=0,lastY=0,lastYaw=0,vx=0,vz=0,vy=0,life=-1,accumulator=0,active=false;
 return (p:Player,time:number,dt:number,distance:number,gait?:GaitSample,release=1)=>{
  if(active&&release<1){
   if(release>0){
    for(const buffer of buffers)buffer.clearUpdateRanges();
    for(const {position,coeffs,indices,ranges} of surfaces){
     const dst=position.array;
     for(let i=0,k=0;i<indices.length;i+=2,k+=7){
      const j=indices[i];
      for(let d=0;d<3;d++)dst[j+d]+=(coeffs[k+d]-dst[j+d])*release;
     }
     for(const {first,last} of ranges)position.addUpdateRange(first*3,(last-first+1)*3);
    }
    for(const buffer of buffers){buffer.needsUpdate=true;uploaded.set(buffer,buffer.version);}
   }
   return;
  }
  const grounded=(named.get('root')?.position.y??1)<.47&&(p.hp>0||p.downedUntil>0);
  const near=grounded||distance<(active?11:10)&&p.hp>0;
  if(!near&&!active)return;
  const dx=p.x-lastX,dz=p.z-lastZ,dy=p.y-lastY,turn=p.yaw-lastYaw;
  lastX=p.x;lastZ=p.z;lastY=p.y;lastYaw=p.yaw;
  if(!active||!near||life!==p.life||dx*dx+dz*dz+dy*dy>1.96||dt>.15){
   for(const n of nodes){n.p.copy(n.rest);n.previous.copy(n.rest);n.offset.setScalar(0);}
   if(active||grounded)upload(grounded?1:0,grounded);
   life=p.life;active=near;accumulator=vx=vz=vy=0;
   return;
  }
  if(dt<=0)return;
  const gain=1-Math.exp(-dt*17);
  const ax=clamp((dx/dt-vx)*gain/dt,-28,28),az=clamp((dz/dt-vz)*gain/dt,-28,28);
  const ay=clamp((dy/dt-vy)*gain/dt,-22,22);
  vx+=ax*dt;vz+=az*dt;vy+=ay*dt;
  const c=Math.cos(p.yaw),s=Math.sin(p.yaw);
  const dragX=-.43*ax-.72*vx,dragZ=-.43*az-.72*vz;
  const turnRate=clamp(Math.atan2(Math.sin(turn),Math.cos(turn))/dt,-5,5);
  const sway=gait?.sway??0,lift=gait?.lift??0,twist=gait?.twist??0;
  const stiffness=short?535:385;
  accumulator+=dt;
  if(accumulator<step)return;
  while(accumulator>=step){
   accumulator-=step;
   const wind=Math.sin(time*.0031-accumulator*3.1+phase);
   for(const n of nodes){
    const {p:point,previous,rest,nx,nz}=n;
    const swirl=turnRate*1.35+twist*2.7;
    velocity.subVectors(point,previous).multiplyScalar(.888);
    previous.copy(point);
    delta.set(dragX*c-dragZ*s-swirl*nz+2.6*sway+wind*.66,
     -.29*ay+1.6*lift+(p.crouching?4.8:0)*Math.max(0,-nz),
     dragZ*c+dragX*s+swirl*nx+nx*sway*4.2+wind*.37);
    delta.addScaledVector(n.offset,-stiffness);
    point.add(velocity).addScaledVector(delta,step*step);
   }
   for(let pass=0;pass<3;pass++){
    for(let i=0;i<sectors;i++){
     const a=nodes[i],b=nodes[(i+1)%sectors];
     delta.subVectors(a.p,b.p);
     const d=delta.length();
     if(d<1e-6)continue;
     delta.multiplyScalar(.41*(d-a.length)/d);
     a.p.sub(delta);b.p.add(delta);
    }
    for(const n of nodes){
     const {offset,p:point,rest,nx,nz}=n;
     offset.subVectors(point,rest);
     const inward=Math.min(0,nx*offset.x+nz*offset.z+.005);
     offset.x-=nx*inward;offset.z-=nz*inward;
     offset.clampLength(0,short?.023:.038);
     point.copy(rest).add(offset);
    }
   }
  }
  upload(grounded?1:1-smoothstep(distance,5.75,8),grounded);
 };
}
