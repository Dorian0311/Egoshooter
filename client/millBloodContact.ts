import * as T from 'three';
import type {GameEvent} from '../shared/game';
import type {Box,World} from '../shared/world';
import {isTimeTravel} from '../shared/combatMaps';

export type MillBloodContacts={
 trace:(from:T.Vector3,to:T.Vector3,normal:T.Vector3)=>Box|undefined;
 deposit:(at:T.Vector3,velocity:T.Vector3,size:number,normal?:T.Vector3,box?:Box)=>void;
 follow:(event:GameEvent)=>((at:T.Vector3,delay:number)=>void)|undefined;
};

// A 4m grid limits the short swept particle tests to nearby static faces.
// Padded bins include the full substep, even when it crosses a cell boundary.
export function millSurfaces(world:World){
 const period=isTimeTravel(world.id);
 const limit=period?world.playArea?.halfSize??73:38;
 const boxes=world.boxes.filter(b=>b.kind==='wall'||b.kind==='cover'||b.kind==='girder'||b.kind==='millWall'||
  period&&(b.kind==='wagon'||b.kind==='ruin'||b.kind==='floor'||b.kind==='stair'||b.kind==='roof'));
 const grid=new Map<number,Box[]>(),empty:Box[]=[];
 const cell=(value:number)=>Math.floor(value*.25);
 for(const b of boxes){
  for(let x=cell(b.x-b.w*.5-.5);x<=cell(b.x+b.w*.5+.5);x++){
   for(let z=cell(b.z-b.d*.5-.5);z<=cell(b.z+b.d*.5+.5);z++){
    const key=x*64+z,bucket=grid.get(key);
    if(bucket)bucket.push(b);else grid.set(key,[b]);
   }
  }
 }
 function trace(from:T.Vector3,to:T.Vector3,normal:T.Vector3){
  const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z;
  const nearby=Math.abs(dx)>.5||Math.abs(dz)>.5?boxes:grid.get(cell(from.x)*64+cell(from.z))??empty;
  let box:Box|undefined,first=1;
  for(const b of nearby){
   const x=from.x-b.x,y=from.y-b.y,z=from.z-b.z,w=b.w*.5,h=b.h*.5,d=b.d*.5;
   if((!dx&&Math.abs(x)>w)||(!dy&&Math.abs(y)>h)||(!dz&&Math.abs(z)>d))continue;
   const tx=dx?((dx<0?w:-w)-x)/dx:-Infinity;
   const ty=dy?((dy<0?h:-h)-y)/dy:-Infinity;
   const tz=dz?((dz<0?d:-d)-z)/dz:-Infinity;
   const near=Math.max(tx,ty,tz);
   if(near<0||near>first)continue;
   if((dx&&near>((dx<0?-w:w)-x)/dx)||(dy&&near>((dy<0?-h:h)-y)/dy)||(dz&&near>((dz<0?-d:d)-z)/dz))continue;
   first=near;box=b;
   if(near===tx)normal.set(-Math.sign(dx),0,0);
   else if(near===ty)normal.set(0,-Math.sign(dy),0);
   else normal.set(0,0,-Math.sign(dz));
  }
  if(box)to.set(from.x+dx*first,from.y+dy*first,from.z+dz*first);
  return box;
 }
 // Restrict each impression to its receiving face, including narrow columns.
 // The wall axis agrees with a +Z plane rotated to the outward normal.
 function bounds(at:T.Vector3,face:T.Vector3,box:Box|undefined,radius:number,out:T.Vector4){
  if(box){
   if(face.y)return out.set(box.x-box.w*.5,box.z-box.d*.5,box.x+box.w*.5,box.z+box.d*.5);
   const u=box.x*face.z-box.z*face.x,r=(face.x?box.d:box.w)*.5;
   return out.set(u-r,box.y-box.h*.5,u+r,box.y+box.h*.5);
  }
  out.set(-limit,-limit,limit,limit);
  for(const b of boxes){
   if(b.y-b.h*.5>at.y+.04||period&&b.y+b.h*.5<=at.y+.01)continue;
   const x=at.x-b.x,z=at.z-b.z,dx=Math.abs(x)-b.w*.5,dz=Math.abs(z)-b.d*.5;
   if(dx>radius||dz>radius)continue;
   if(dx>=0&&dx>dz){
    if(x>0)out.x=Math.max(out.x,b.x+b.w*.5);else out.z=Math.min(out.z,b.x-b.w*.5);
   }else if(dz>=0){
    if(z>0)out.y=Math.max(out.y,b.z+b.d*.5);else out.w=Math.min(out.w,b.z-b.d*.5);
   }
  }
  return out;
 }
 return {trace,bounds};
}
