import * as T from 'three';
import {rayBox,type Player} from '../shared/game';
import {nearbyBoxes} from '../shared/boxIndex';
import type {World} from '../shared/world';
import {TAKEDOWN_CUT,TAKEDOWN_END,takedownTarget,type Takedown} from '../shared/takedown';

const {smoothstep,lerp}=T.MathUtils;
export function takedownHint(p:Player,players:Player[],world:World,now:number,yaw:number){
 const target=takedownTarget(p,players,world,now,yaw);
 if(target)return {id:'takedown:'+target.id,label:'Messeraktion von hinten'};
}

// A server-synchronised cutaway. Select a clear side only once, then
// shorten the dolly as needed if the shot passes a pillar or closing door.
export function createTakedownCamera(){
 const focus=new T.Vector3(),waypoint=new T.Vector3(),ray=new T.Vector3();
 const from=[0,0,0],direction=[0,0,0],min=[0,0,0],max=[0,0,0];
 let chosen=0,stamp=-1,subject='';
 function reach(world:World){
  ray.subVectors(waypoint,focus);
  let length=ray.length();
  ray.divideScalar(length||1);
  focus.toArray(from);ray.toArray(direction);
  const pad=.115;
  for(const b of nearbyBoxes(world.boxes,Math.min(focus.x,waypoint.x)-pad,Math.min(focus.z,waypoint.z)-pad,
   Math.max(focus.x,waypoint.x)+pad,Math.max(focus.z,waypoint.z)+pad)){
   min[0]=b.x-b.w*.5-pad;min[1]=b.y-b.h*.5-pad;min[2]=b.z-b.d*.5-pad;
   max[0]=b.x+b.w*.5+pad;max[1]=b.y+b.h*.5+pad;max[2]=b.z+b.d*.5+pad;
   length=Math.min(length,rayBox(from,direction,min,max));
  }
  return Math.max(.12,length-.035);
 }
 return {
  reset(){chosen=0;stamp=-1;subject='';},
  frame(camera:T.PerspectiveCamera,a:Takedown,now:number,world:World,reduced:boolean){
   const t=Math.max(0,now-a.started),s=Math.sin(a.yaw),c=Math.cos(a.yaw);
   const close=smoothstep(t,0,975)*(1-smoothstep(t,TAKEDOWN_CUT+25,2170));
   const fall=smoothstep(t,TAKEDOWN_CUT+60,TAKEDOWN_CUT+785);
   const leave=smoothstep(t,2200,TAKEDOWN_END);
   const reveal=smoothstep(t,1330,1780)*(1-leave);
   const offset=.08+.08*close+leave*a.aside*.58;
   const rear=.19-.14*close+.23*fall-.19*fall*(1-leave);
   const y=1.21+.285*close-.47*fall+.45*leave-.105*smoothstep(t,1490,1810)*(1-leave);
   focus.set(a.x+c*offset+s*rear,a.y+y,a.z-s*offset+c*rear);
   const aspect=Math.min(1,camera.aspect/1.53);
   const lens=reduced?0:close;
   const radius=(1.87-.62*lens+.55*fall+.16*leave+.32*reveal)/Math.max(.5,aspect);
   function position(side:number){
    // Turn with the sidestep so the standing actor does not cover the
    // fall. Near a wall the step can be reversed or unavailable.
    const arc=side*a.aside>0?.65:side*a.aside<0?-.53:.21;
    const phi=side*(.21+.44*smoothstep(t,0,1320)+arc*smoothstep(t,1250,1690)
      -(.24+arc)*smoothstep(t,1990,TAKEDOWN_END));
    const x=side*radius*Math.cos(phi),z=-side*radius*Math.sin(phi);
    waypoint.set(focus.x+c*x+s*z,a.y+1.40+.34*close+.39*reveal+.10*fall+.16*leave,focus.z-s*x+c*z);
   }
   if(!chosen||stamp!==a.started||subject!==a.source){
    stamp=a.started;subject=a.source;
    position(1);const right=reach(world);
    position(-1);const left=reach(world);
    chosen=right>1.10||right>=left?1:-1;
   }
   position(chosen);
   let length=reach(world);
   if(length<.60){
    position(-chosen);
    const alternate=reach(world);
    if(alternate>length+.41){chosen=-chosen;length=alternate;}
    else{position(chosen);length=reach(world);}
   }
   camera.position.copy(focus).addScaledVector(ray,length);
   camera.lookAt(focus);
   const fov=lerp(54,39,lens)+Math.min(16,Math.max(0,radius-length)*19);
   if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix();}
   return fov;
  },
 };
}
