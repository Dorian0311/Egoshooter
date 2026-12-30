import type {Group} from 'three';
import {strikeProfile,type Strike} from '../shared/alternateAttack';
import {weapons} from '../shared/weapons';

const smooth=(t:number)=>{
 const x=Math.min(1,Math.max(0,t));return x*x*(3-2*x);
};

// Both camera and world rig hit their maximum extension on the simulation
// contact tick. The follow-through and grip recovery have different timings.
export function strikeMotion(a:Strike,now:number){
 const spec=strikeProfile(a.weapon),t=now-a.started,pistol=weapons[a.weapon].kind==='pistol';
 const reach=t/spec.contact,returning=(t-spec.contact)/(spec.duration-spec.contact);
 const load=smooth(reach/.46)*(1-smooth((reach-.46)/.51));
 const drive=smooth((reach-.42)/.58)*(1-smooth(returning/.81));
 const carry=smooth((reach-.75)/.48)*(1-smooth((returning-.19)/.81));
 // The compact grip sweeps in a hook. A long barrel needs a tighter arc
 // so its tip crosses the line of sight at impact, before the follow-through.
 return pistol?{
  pitch:.20*load+.06*drive-.12*carry,
  yaw:-.34*load+.19*drive+.39*carry,
  roll:-.50*load+.54*drive+.09*carry,
  across:.062*load-.117*drive-.058*carry,
  height:.035*load+.054*drive-.028*carry,
  advance:.24*drive-.049*load
 }:{
  pitch:.075*load-.044*drive-.095*carry,
  yaw:-.132*load+.042*drive+.152*carry,
  roll:-.235*load+.327*drive+.19*carry,
  across:.058*load-.11*drive-.059*carry,
  height:.031*load+.056*drive-.032*carry,
  advance:.19*drive-.049*load
 };
}
export type StrikeMotion=ReturnType<typeof strikeMotion>;
export function rotateStrike(mount:Group,pose:StrikeMotion){
 mount.rotation.x+=pose.pitch;
 mount.rotation.y+=pose.yaw;
 mount.rotation.z+=pose.roll;
}
export function poseStrike(group:Group,pose:StrikeMotion,view=false){
 rotateStrike(group,pose);
 group.position.x+=pose.across;
 group.position.y+=pose.height;
 group.position.z-=pose.advance*(view?1:.64);
}
