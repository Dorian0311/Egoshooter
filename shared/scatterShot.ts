import {hitPlayer,rayBox,weaponDamage,type Game,type Player} from './game';
import type {BodyPart} from './injuries';
import type {Point} from './operations';
import {SHOTGUN_ID} from './weapons';
import {difficultyRules} from './operationConfig';
import {getWorld} from './world';
import {interiorFixtures} from './interiors';

type Contact={count:number;point:[number,number,number]};
type Cluster={sample:Player;hits:Map<BodyPart,Contact>;damage:number};
const spread=[[0,0],[.019,.005],[-.015,.013],[-.005,-.021],[.005,.047],
 [.044,.021],[.039,-.030],[-.013,-.045],[-.046,-.016],[-.036,.031]];

// Fire one game action with a centre trace and two rings. Resolve cover
// separately for each ray, but award damage and play an impact only once
// per victim. The central contact wins ties on the edge of two body parts.
export function scatterShot(game:Game,player:Player,history:Player[],eye:Point,yaw:number,pitch:number,angle:number,salvo=false){
 const s=game.state,clusters=new Map<Player,Cluster>();
 const origin=[eye.x,eye.y,eye.z];
 const broken=new Set<string>();
 const candidates:Player[]=[];
 for(const sample of history){
  if(sample.id===player.id)continue;
  const live=game.operation.actor(sample.id);
  if(live?.hp&&sample.life===live.life)candidates.push(sample);
 }
 // Resolve both patterns before breaking panes or applying damage. The second
 // barrel must not shoot through a window destroyed by the simultaneous first.
 const pattern=spread.length,second=angle+Math.PI*.57;
 const cos=Math.cos(angle),sin=Math.sin(angle),cos2=salvo?Math.cos(second):0,sin2=salvo?Math.sin(second):0;
 for(let i=0;i<pattern*(salvo?2:1);i++){
  const right=i>=pattern,rotateX=right?cos2:cos,rotateY=right?sin2:sin;
  const offset=salvo?(right?.009:-.009):0;
  const [u,v]=spread[right?i-pattern:i],h=yaw+offset+u*rotateX-v*rotateY,p=pitch+v*rotateX+u*rotateY;
  const direction=[-Math.sin(h)*Math.cos(p),Math.sin(p),-Math.cos(h)*Math.cos(p)];
  let distance=game.operation.obstacleDistance(origin,direction),sample:Player|undefined,part:BodyPart='body';
  for(const candidate of candidates){
   const hit=hitPlayer(origin,direction,candidate);
   if(hit&&hit.distance<distance){distance=hit.distance;part=hit.part;sample=candidate;}
  }
  const point:[number,number,number]=[eye.x+direction[0]*distance,eye.y+direction[1]*distance,eye.z+direction[2]*distance];
  if(i===0)game.emit({type:'shot',id:player.id,weapon:SHOTGUN_ID,point,variant:salvo?'salvo':undefined});
  if(!sample){
   if(s.interiors)for(const f of interiorFixtures(getWorld(s.mapId))){
    if(f.type!=='glass'||s.interiors.broken.includes(f.id)||broken.has(f.id))continue;
    const b=f.box;
    const contact=rayBox(origin,direction,[b.x-b.w*.5,b.y-b.h*.5,b.z-b.d*.5],[b.x+b.w*.5,b.y+b.h*.5,b.z+b.d*.5]);
    if(Math.abs(contact-distance)>.001)continue;
    broken.add(f.id);
    game.emit({type:'glass',id:player.id,point:[b.x,b.y,b.z]});
   }
   continue;
  }
  const live=game.operation.actor(sample.id)!;
  let cluster=clusters.get(live);
  if(!cluster){cluster={sample,hits:new Map(),damage:0};clusters.set(live,cluster);}
  const contact=cluster.hits.get(part);
  if(contact)contact.count++;else cluster.hits.set(part,{point,count:1});
  const multiplier=part==='head'?1.5:part.startsWith('leg')?.75:1;
  cluster.damage+=weaponDamage(SHOTGUN_ID,distance)*multiplier/spread.length;
 }
 if(broken.size)s.interiors?.broken.push(...broken);
 for(const [target,cluster] of clusters){
  const [part,contact]=[...cluster.hits].sort((a,b)=>b[1].count-a[1].count)[0];
  const config=s.operation.config;
  const factor=config.kind==='coop'&&player.kind==='bot'&&target.kind==='human'?difficultyRules[config.difficulty].coopDamage:1;
  game.operation.damage(target,player.id,SHOTGUN_ID,Math.round(cluster.damage*factor),part,contact.point,false,eye,cluster.sample,salvo?'salvo':undefined);
 }
}
