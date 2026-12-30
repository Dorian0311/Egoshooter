import * as T from 'three';
import type {GameEvent,Player,Snapshot} from '../shared/game';
import {limbBits,isCrawling,type BodyPart,type AbdominalWound} from '../shared/injuries';
import {SHOTGUN_ID,KNIFE_ID,ROCKET_ID,REMOTE_CAR_ID} from '../shared/weapons';
import {attachClothMark,jacketSupport} from './clothMark';
import {createWoundFlow} from './woundFlow';
import {createFabricBleed,createMillStain,wickEdge} from './millStains';
import {createAbdominalEffect} from './abdominalEffect';

type Mark={
 id:string;life:number;time:number;part:BodyPart;x:number;y:number;side:1|-1;
 abdominal:boolean;effect?:ReturnType<typeof createMillStain>|ReturnType<typeof createAbdominalEffect>;
 root?:T.Group;place?:ReturnType<typeof attachClothMark>;corpseId?:string;floor:number;
 collar?:boolean;fabric?:ReturnType<typeof createFabricBleed>;
};
const {clamp}=T.MathUtils;
function seedFor(id:string,time:number){
 let seed=time|0;
 for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619);
 return seed>>>0;
}
export function createCombatMarks(scene:T.Scene,actor:(id:string,life:number)=>T.Group|undefined,corpse:(id:string)=>T.Group|undefined,
 wound:(id:string,life:number,part:string)=>T.Object3D|undefined=(id,life,part)=>actor(id,life)?.getObjectByName('wound-'+part),
 airborne?:(id:string,life:number,part:string)=>T.Object3D|undefined){
 const marks=new Set<Mark>();
 type Flow={id:string;life:number;floor:number;at:number;part:BodyPart;fx:ReturnType<typeof createWoundFlow>;edge?:T.Mesh};
 const flows=new Set<Flow>();
 let match='',reduced=false,high=false;
 function drop(f:Flow){if(f.edge)wickEdge(f.edge,1);flows.delete(f);f.fx.dispose();}
 function remove(m:Mark){marks.delete(m);m.fabric?.dispose();m.effect?.dispose();}
 function clear(){for(const m of marks)remove(m);for(const f of flows)drop(f);}
 function add(mark:Mark){
  const group=mark.effect?.group;
  if(group){group.visible=false;scene.add(group);}
  marks.add(mark);
 }
 function abdomen(id:string,life:number,floor:number,wound:AbdominalWound){
  for(const m of marks)if(m.abdominal&&m.id===id&&m.life===life&&m.time===wound.at)return;
  add({id,life,floor,time:wound.at,part:'body',abdominal:true,x:wound.offset,y:1.04,side:-1,
   effect:createAbdominalEffect(seedFor(id,wound.at))});
 }
 function sync(s:Snapshot,normal:boolean,overkill=false){
  high=overkill;
  if(match!==s.matchId||reduced!==normal){clear();match=s.matchId;reduced=normal;}
  if(s.phase!=='playing'){clear();return;}
  if(!reduced){
   for(const p of s.players)if(p.injuries.abdomen)abdomen(p.id,p.life,p.y,p.injuries.abdomen);
   for(const c of s.corpses)if(c.abdomen)abdomen(c.sourceId,c.sourceLife,c.y,c.abdomen);
  }
  for(const m of marks){
   const p=s.players.find(p=>p.id===m.id&&p.life===m.life);
   const c=s.corpses.find(c=>c.sourceId===m.id&&c.sourceLife===m.life);
   if(!p&&!c||((c?.lost??p?.injuries.lost??0)&limbBits[m.part])||
      m.abdominal&&(c?.abdomen??p?.injuries.abdomen)?.at!==m.time){remove(m);continue;}
   m.corpseId=c?.id;m.floor=c?.y??p!.y;
  }
 }
 function sever(e:GameEvent,p:Player,now:number){
  const part=e.bodyPart;
  if(reduced||!part||part==='body'||e.life!==undefined&&e.life!==p.life)return;
  for(const f of flows)if(f.id===p.id&&f.life===p.life&&f.part===part)return;
  if(part==='head'&&![...marks].some(m=>m.collar&&m.id===p.id&&m.life===p.life)){
   // Use the jacket just under the lapel as the host. This wound
   // originates above it, so there is no second cut through the chest.
   add({id:p.id,life:p.life,part:'body',x:0,y:1.393,side:-1,time:now,floor:p.y,abdominal:false,collar:true});
  }
  if(flows.size>=12)drop(flows.values().next().value!);
  const fx=createWoundFlow(part,seedFor(p.id,now),high);
  fx.mesh.visible=false;scene.add(fx.mesh);
  flows.add({id:p.id,life:p.life,at:now,part,floor:p.y,fx});
 }
 function impact(e:GameEvent,p:Player,now:number,dir:T.Vector3){
  if(e.type!=='hit'||!e.point||!e.bodyPart||e.bodyPart==='head'||p.kind==='resident'||e.life!==undefined&&e.life!==p.life)return;
  if((p.injuries.lost&limbBits[e.bodyPart])||e.trauma&&!reduced)return;
  const [px,py,pz]=e.point,dx=px-p.x,dz=pz-p.z,s=Math.sin(p.yaw),c=Math.cos(p.yaw);
  const x=clamp(dx*c-dz*s,-.12,.12);
  const y=isCrawling(p)?1.05-dx*s-dz*c:(py-p.y)/(p.crouching?.66:1);
  const side=dir.x*s+dir.z*c<0?1:-1;
  let oldest:Mark|undefined,count=0;
  for(const m of marks){
   if(m.abdominal||m.collar)continue;
   if(m.life===p.life&&m.id===p.id&&m.part===e.bodyPart&&m.side===side&&
    Math.abs(m.y-y)<.065&&(m.part!=='body'||Math.abs(m.x-x)<.048)){remove(m);continue;}
   oldest??=m;count++;
  }
  if(count>=32&&oldest)remove(oldest);
  const kind=e.weapon===SHOTGUN_ID?'scatter':e.weapon===KNIFE_ID||e.weapon===4?'slash':
   e.weapon===ROCKET_ID||e.weapon===REMOTE_CAR_ID?'tear':'bullet';
  add({id:p.id,life:p.life,part:e.bodyPart,x,y,side,time:now,floor:p.y,abdominal:false,
   effect:createMillStain(seedFor(e.eventId??p.id,now),kind)});
 }
 function update(now:number,dt:number){
  for(const f of flows){
   const age=(now-f.at)*.001;
   const socket=wound(f.id,f.life,f.part);
   if(age>1.55||age<-.25){drop(f);continue;}
   if(!f.edge&&age<.62){
    const edge=actor(f.id,f.life)?.getObjectByName('wicking-'+f.part);
    if(edge instanceof T.Mesh)f.edge=edge;
   }
   if(f.edge)wickEdge(f.edge,age);
   const loose=age<.67?airborne?.(f.id,f.life,f.part):undefined;
   f.fx.mesh.visible=!!socket?.visible&&f.fx.update(socket,Math.max(0,age),f.floor,loose);
  }
  for(const m of marks){
   const frozen=m.corpseId?corpse(m.corpseId)?.getObjectByName('frozen-corpse') as T.Group|undefined:undefined;
   const root=frozen??actor(m.id,m.life),group=m.effect?.group;
   if(!root?.visible){if(group)group.visible=false;continue;}
   if(m.root!==root){
    m.fabric?.dispose();m.root=root;m.place=attachClothMark(root,m,!!frozen);
    m.fabric=m.place&&(m.abdominal||m.collar)?createFabricBleed(m.place.fabric,m.x,m.y,m.collar):undefined;
    if(m.place&&m.effect&&'setSupport' in m.effect)m.effect.setSupport(jacketSupport(m.place,m.x,m.y));
   }
   const age=Math.max(0,(now-m.time)*.001);
   m.fabric?.update(age);
   if(!group||!m.effect)continue;
   group.visible=!!m.place;
   if(!m.place)continue;
   m.place(group);
   m.effect.update(age,dt,m.floor);
  }
 }
 return {sync,sever,impact,update,clear};
}
