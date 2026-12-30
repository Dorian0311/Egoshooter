import {Game,neutral,weapons,type Snapshot} from '../shared/game';
import {SHOTGUN_ID} from '../shared/weapons';
import {TAKEDOWN_CUT} from '../shared/takedown';
import {supportsCloseCombat} from '../shared/combatMaps';
import {freightRoutes} from '../shared/freight';
import type {MapId} from '../shared/world';

type View={position:[number,number,number];target:[number,number,number]};

// Feed real authoritative events and life IDs through the normal scene path.
// ?focus=takedown&at=1230 selects a repeatable frame in milliseconds.
export function actionPreview(params:URLSearchParams,still:boolean,mapId:MapId='foundry'){
 const mode=params.get('focus')??'';
 const freight=mode==='freight',strike=mode==='strike',salvo=mode==='salvo';
 if(!supportsCloseCombat(mapId)&&!freight&&!strike)return;
 if(!['takedown','abdomen','limb','leg','shotgun','reload','combat','freight','strike','salvo'].includes(mode))return;
 const leg=mode==='leg';
 const combat=mode==='combat',knife=mode==='takedown'||combat,first=mode==='shotgun'||mode==='reload',arm=mode==='limb';
 const at=Number.parseInt(params.get('at')??'',10);
 const duration=freight?15500:combat?6200:3900;
 const stop=still?(Number.isFinite(at)?Math.min(duration,Math.max(0,at)):knife?1120:arm?380:first?1390:1100):duration;
 const base=7000;
 // A flat, unobstructed section shared by the three period maps.
 const x=mapId==='foundry'?0:mapId==='storm'?-30:-5,z=mapId==='foundry'?0:1.75;
 const line=freightRoutes[mapId];
 const point=(dx:number,y:number,dz:number):[number,number,number]=>[x+dx,y,z+dz];
 function match(){
  const game=new Game('TEST',600000,mapId,()=>.5);
  const a=game.add('review','Spieler'),b=game.add('b','Stoßtrupp');
  const extras=Array.from({length:combat?6:0},(_,i)=>game.add('unit-'+i,'Wache '+i));
  if(supportsCloseCombat(mapId))game.selectLoadout(a.id,[SHOTGUN_ID,0,1,2,7]);
  for(const p of extras)game.ready(p.id,true,1000);
  game.ready(a.id,true,1000);game.ready(b.id,true,1000);game.tick(4000);game.tick(base);
  Object.assign(a,{x,y:0,z:z+(first?3.6:1.2),yaw:0,pitch:first?-.125:0,crouching:!first,grounded:true});
  Object.assign(b,{x,y:0,z,yaw:knife?0:Math.PI,pitch:0,grounded:true,kind:'bot'});
  if(strike||salvo)Object.assign(a,{z:z+(salvo?4.7:1.29),pitch:salvo?-.12:-.17,crouching:false});
  if(freight){
   Object.assign(a,{x:line.left+4,z:line.z+6});
   Object.assign(b,{x:line.right-1,z:line.z-6});
   Object.assign(game.state.freight!,{x:(line.left+line.right)*.5-2.8,since:base-3200});
  }
  const lineup=[[.68,-1.7],[1.66,-2.36],[-.60,-2.58],[-1.88,-3.7],[2.85,-3.9],[-.18,-4.55]];
  extras.forEach((p,i)=>Object.assign(p,{
   x:x+lineup[i][0],z:z+lineup[i][1],y:0,yaw:Math.PI,pitch:0,grounded:true,team:b.team,
   uniform:mapId==='foundry'?p.uniform:b.uniform,kind:'bot'
  }));
  if(mapId!=='alpine'&&params.get('uniform')==='us-field'){a.uniform='de-field';b.uniform='us-field';}
  game.tick(base);
  game.state.events=[];
  return {game,a,b,extras};
 }
 let session=match(),start=-1,last=-1,done=false;
 const initialX=session.game.state.freight!.x;
 const view:View|undefined=freight?
  {position:[initialX+4.85,2.25,line.z+(mapId==='cologne'?-4.62:4.62)],target:[initialX,1.08,line.z]}:first||knife||strike||salvo?undefined:leg?
  {position:point(1.82,.77,1.56),target:point(0,.51,0)}:arm?
  {position:point(-.86,1.56,1.52),target:point(-.225,1.18,0)}:
  {position:point(.91,1.18,-.21),target:point(0,.48,-.77)};
 function frame(ms:number){
  const {game,a,b,extras}=session;
  if(last<0){
   if(strike||salvo){
    game.input(a.id,{...neutral(2),time:base,weapon:a.weapon,pitch:a.pitch,alternate:strike?'strike':'salvo'});
    game.tick(base);
   }else if(freight){
    game.tick(base);
   }else if(knife){
    if(!game.interact(a.id,'takedown:'+b.id))throw Error('Messeraktion im Prüfszenario blockiert');
   }else if(leg){
    game.operation.damage(b,a.id,SHOTGUN_ID,76,'legL',point(.13,.61,.08),false,a);
   }else if(arm){
    game.operation.damage(b,a.id,SHOTGUN_ID,68,'armR',point(-.27,1.28,.08),false,a);
   }else if(mode==='reload'){
    a.ammo=a.ammoByWeapon[SHOTGUN_ID]=0;a.reloadAt=base+weapons[SHOTGUN_ID].reload;
   }else if(!first){
    game.shoot(a,{...neutral(2),time:base,weapon:SHOTGUN_ID},base);
    if(!b.injuries.abdomen)throw Error('Schrotflintentreffer im Prüfszenario fehlt');
   }
   last=0;
  }
  while(last<ms){
   const before=last;
   last=Math.min(ms,last+1000/30,knife&&last<TAKEDOWN_CUT?TAKEDOWN_CUT:Infinity);
   game.tick(base+last);
   if(combat){
    if(before<3200&&last>=3200){
     const v=extras[0];
     a.yaw=Math.atan2(a.x-v.x,a.z-v.z);a.pitch=-.252;
     game.shoot(a,{...neutral(2),time:base+last,weapon:SHOTGUN_ID},base+last);
     if(!v.injuries.abdomen)throw Error('Treffer der Schrotflinte im Belastungstest fehlt');
    }
    if(before<4210&&last>=4210){
     const v=extras[1];game.operation.damage(v,a.id,SHOTGUN_ID,75,'armR',[v.x-.27,1.32,v.z],false,a);
    }
    if(before<5070&&last>=5070){
     const v=extras[2];game.operation.damage(v,a.id,SHOTGUN_ID,80,'legL',[v.x+.11,.65,v.z],false,a);
    }
   }
  }
  const s:Snapshot=structuredClone(game.state);
  if(freight&&view&&s.freight){
   view.position[0]=s.freight.x+4.85;
   view.target[0]=s.freight.x;
  }
  s.operation.paused=still&&ms===stop;
  return s;
 }
 return {
  view,initial:structuredClone(session.game.state),get done(){return done;},
  start(){start=performance.now();},
  next(stepMs?:number){
   if(start<0||done)return;
   const now=performance.now();
   // A still advances only after each pose was actually drawn. This keeps
   // the release pose and all preceding reactions even on a slow test GPU.
   const ms=Math.min(stop,still&&stepMs?(last<0?0:last+stepMs):Math.round(now-start));
   const snapshot=frame(ms);
   if(ms===stop){
    if(still)done=true;
    else{session=match();start=now;last=-1;}
   }
   return snapshot;
  }
 };
}
