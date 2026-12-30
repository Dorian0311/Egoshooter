import type {Box,MapId,World} from './world';
import type {Player,Snapshot} from './game';
import {isCrawling} from './injuries';

export type FreightRoute={
 z:number;left:number;right:number;width:number;depth:number;height:number;
 speed:number;gauge:number;railTop:number;label:string;
};
// Each line stays on a level, unobstructed section clear of spawn points,
// buildings, pickups, mission objectives and the remote-car course.
export const freightRoutes:Record<MapId,FreightRoute>={
 foundry:{z:0,left:-11.6,right:11.6,width:4.20,depth:3.18,height:2.27,speed:2.6,gauge:1.42,railTop:.04,label:'GUSS 13'},
 frontline:{z:-12,left:-6,right:25,width:4.12,depth:2.38,height:2.32,speed:3.15,gauge:.8,railTop:.168,label:'LAGER 44'},
 cologne:{z:5,left:5.1,right:24.2,width:4.12,depth:2.38,height:2.32,speed:2.68,gauge:.8,railTop:.168,label:'KÖLN 05'},
 alpine:{z:12,left:-13,right:12,width:3.82,depth:2.15,height:2.04,speed:2.34,gauge:.65,railTop:.081,label:'DÉPÔT 04'},
 storm:{z:-13.5,left:-17,right:17,width:4.06,depth:2.32,height:2.14,speed:3.32,gauge:.87,railTop:.008,label:'HAFEN 07'}
};
export type Freight={x:number;speed:number;direction:1|-1;phase:'parked'|'warning'|'moving'|'blocked';since:number};
export const FREIGHT_WARNING=1550;
export function initialFreight(id:MapId,now:number):Freight{
 // Keep the first view from the west foundry spawn clear of the end plate.
 const x=id==='foundry'?-5.8:freightRoutes[id].left;
 return {x,speed:0,direction:1,phase:'parked',since:now};
}
export function freightBox(route:FreightRoute,x:number):Box{
 return {kind:'freight',x,y:route.height/2,z:route.z,w:route.width,h:route.height,d:route.depth,
  sweepX:[route.left-route.width/2,route.right+route.width/2]};
}

// A moving collider belongs to one game/scene. Never mutate the shared
// interior layout or rebuild its entire spatial index at simulation rate.
export class FreightLayout{
 private base?:World;
 private box?:Box;
 private active?:World;
 world(base:World,state?:Freight|null,elapsed=0){
  if(!state)return base;
  if(!this.active||!this.box||this.base!==base){
   this.base=base;
   this.box=freightBox(freightRoutes[base.id],state.x);
   this.active={...base,boxes:[...base.boxes,this.box]};
  }
  this.box.x=elapsed>0?freightX(freightRoutes[base.id],state,elapsed):state.x;
  return this.active;
 }
}

function occupiedBy(p:Player,car:Freight,line:FreightRoute){
 if((!p.hp&&!p.downedUntil)||!p.connected||p.departed||p.y>=line.height||p.y+1.75<=0)return Infinity;
 const radius=p.takedown?1.82:isCrawling(p)||p.downedUntil?1.18:.39;
 if(Math.abs(p.z-line.z)>line.depth/2+radius)return Infinity;
 const ahead=(p.x-car.x)*car.direction;
 return ahead>=0?ahead-line.width/2-radius:Infinity;
}

export function advanceFreight(s:Snapshot,dt:number){
 const car=s.freight;if(!car||s.phase!=='playing'||s.operation.paused)return;
 const route=freightRoutes[s.mapId],age=s.now-car.since;
 const phase=(value:Freight['phase'])=>{car.phase=value;car.since=s.now;};
 if(car.phase==='parked'){
  if(age>=3200)phase('warning');
  return;
 }
 if(car.phase==='warning'){
  if(age<FREIGHT_WARNING)return;
  phase('moving');
 }
 const remaining=(car.direction>0?route.right-car.x:car.x-route.left);
 let clear=Infinity;
 for(const p of s.players)clear=Math.min(clear,occupiedBy(p,car,route));
 for(const p of s.npcs)clear=Math.min(clear,occupiedBy(p,car,route));
 for(const rc of s.remoteCars??[]){
  if(rc.spent||rc.y>=route.height||Math.abs(rc.z-route.z)>route.depth/2+.46)continue;
  const ahead=(rc.x-car.x)*car.direction;
  if(ahead>=0)clear=Math.min(clear,ahead-route.width/2-.46);
 }
 if(car.phase==='blocked'){
  if(age>=700&&clear>.55)phase('warning');
  else if(age>=3000){
   car.direction=car.direction===1?-1:1;
   phase('warning');
  }
  return;
 }
 if(remaining<=.0001){
  car.speed=0;car.direction=car.direction===1?-1:1;phase('parked');return;
 }
 const stop=Math.max(0,clear-.10);
 if(stop<.001){car.speed=0;phase('blocked');return;}
 const step=Math.max(0,Math.min(dt,.1)),brake=3.1;
 const wanted=Math.min(route.speed,Math.sqrt(Math.min(remaining,stop)*2*brake));
 const next=Math.max(car.speed-brake*step,Math.min(wanted,car.speed+step*1.35));
 const distance=Math.min(stop,remaining,step*(car.speed+next)*.5);
 car.x+=car.direction*distance;
 if(distance>=remaining-.0001){
  car.x=car.direction>0?route.right:route.left;
  car.direction=car.direction===1?-1:1;car.speed=0;phase('parked');
 }else if(distance>=stop-.001){
  car.speed=0;phase('blocked');
 }else car.speed=next;
}

export function freightX(line:FreightRoute,car:Freight,elapsed:number){
 const lead=car.phase==='moving'?Math.max(0,Math.min(80,elapsed))*.001:0;
 return Math.max(line.left,Math.min(line.right,car.x+car.speed*car.direction*lead));
}
