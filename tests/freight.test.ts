import test from 'node:test';
import assert from 'node:assert/strict';
import {Game,move,neutral,STEP} from '../shared/game';
import {mapIds,getWorld,ground,type MapId} from '../shared/world';
import {advanceFreight,FreightLayout,freightBox,freightRoutes,FREIGHT_WARNING,freightX} from '../shared/freight';
import {nearbyBoxes} from '../shared/boxIndex';
import {difference,mergeSnapshot} from '../shared/protocol';
import {createNavigation} from '../server/navigation';
import {Bots} from '../server/bots';
import {limbBits} from '../shared/injuries';
import {actionPreview} from './action-preview';

function match(id:MapId='foundry'){
 const g=new Game('RAIL',600000,id,()=>.5);
 const a=g.add('a','A'),b=g.add('b','B');
 if(id!=='storm')assert.ok(g.selectLoadout(a.id,[17,0,1,2,7]));
 g.ready(a.id,true,1000);g.ready(b.id,true,1000);g.tick(4000);
 return {g,a,b,s:g.state,car:g.state.freight!,line:freightRoutes[id]};
}

test('entire cart path clears static layout, terrain, spawns, pickups and objectives on every map',()=>{
 for(const id of mapIds){
  const {g,s,line}=match(id),w=g.world();
  const x1=line.left-line.width/2,x2=line.right+line.width/2;
  for(const b of w.boxes){
   if(b.kind==='freight'||b.y+b.h*.5<=.01||b.y-b.h*.5>=line.height)continue;
   if(b.x+b.w*.5<=x1||b.x-b.w*.5>=x2)continue;
   assert.ok(Math.abs(b.z-line.z)>=(line.depth+b.d)*.5,id+' '+JSON.stringify(b));
  }
  for(const [x,z] of [...w.spawns.de,...w.spawns.fr,...[...s.pickups,...(s.remoteCars??[]),s.operation.objective.point,s.operation.objective.extract].map(p=>[p.x,p.z])]){
   assert.ok(x<x1-.46||x>x2+.46||Math.abs(z-line.z)>line.depth/2+.46,id+' '+[x,z]);
  }
  for(let x=x1;x<=x2;x+=.25)for(let z=line.z-line.depth/2;z<=line.z+line.depth/2;z+=.25)
   assert.ok(Math.abs(ground(x,z,w))<.01,id+' '+[x,z]);
 }
});
test('all routes include warning time, variable speed, braking, destination dwell, return, pause and replication',()=>{
 for(const id of mapIds){
  const {s,car,line}=match(id),before=structuredClone(s);
  s.now+=3200;advanceFreight(s,STEP);assert.equal(car.phase,'warning');
  s.now+=FREIGHT_WARNING-1;advanceFreight(s,STEP);assert.equal(car.x,before.freight!.x);
  const highs=new Set<number>();
  let turned=false,back=false;
  for(let k=0;k<1350;k++){
   const prev=car.x;
   s.now+=STEP*1000;advanceFreight(s,STEP);
   assert.ok(Math.abs(car.x-prev)<=line.speed*STEP+.00001&&car.x>=line.left&&car.x<=line.right);
   if(car.x===line.right)turned=true;
   if(turned&&car.x===line.left)back=true;
   highs.add(Math.round(car.speed*10));
  }
  assert.ok(highs.size>15);assert.ok(turned&&back,id);
  const patch=difference(before,s);
  assert.deepEqual(mergeSnapshot(before,patch)!.freight,s.freight);
  const frozen={...car};s.operation.paused=true;s.now+=800;advanceFreight(s,.1);assert.deepEqual(car,frozen);
  assert.equal(freightX(line,{...car,x:line.right,phase:'moving',direction:1,speed:line.speed},200),line.right);
 }
});
test('bystanders stop the load before contact, including prone players and occupied remote vehicles',()=>{
 for(const target of ['player','prone','car','down','npc']){
  const {s,a,car,line}=match();
  Object.assign(car,{x:-5,speed:2.55,phase:'moving'});
  if(target==='car')s.remoteCars=[{...s.remoteCars![0],x:0,z:0,y:0,spent:false}];
  else Object.assign(a,{x:0,z:0,prone:target==='prone',hp:target==='down'?0:100,downedUntil:target==='down'?9000:0});
  if(target==='npc'){s.npcs=[{...a,kind:'resident'}];a.z=9;}
  for(let n=0;n<75;n++){s.now+=1000/30;advanceFreight(s,STEP);}
  assert.equal(car.phase,'blocked',target);
  assert.ok(car.x<=-line.width/2-(target==='prone'||target==='down'?1.17:.37),target);
  assert.equal(car.speed,0);
  a.z=8;s.npcs=[];s.remoteCars=[];
  s.now+=801;advanceFreight(s,STEP);assert.equal(car.phase,'warning');
  s.now+=FREIGHT_WARNING;advanceFreight(s,STEP);assert.ok(car.speed>0);
 }
});
test('changing x updates raycasts and prediction across cells without leaking state across rooms',()=>{
 const first=match('storm'),second=match('storm'),w=first.g.world(),layout=new FreightLayout();
 const p=first.a,b=first.car,line=first.line;
 for(const x of [line.left,-1,0,line.right]){
  b.x=x;
  const room=first.g.world(),pred=layout.world(getWorld('storm'),structuredClone(b));
  assert.equal(room,w);
  assert.equal(room.boxes.at(-1)?.x,x);assert.equal(second.g.world().boxes.at(-1)?.x,line.left);
  assert.ok(nearbyBoxes(room.boxes,x,line.z,x,line.z).includes(room.boxes.at(-1)!));
  Object.assign(p,{x,z:line.z+line.depth*.5+1,y:0});
  const local=structuredClone(p);
  for(let n=0;n<25;n++){const input={...neutral(n),forward:1};move(p,input,STEP,room);move(local,input,STEP,pred);}
  assert.ok(p.z>=line.z+line.depth*.5+.339);assert.equal(local.z,p.z);
  const hit=first.g.operation.obstacleDistance([x,1,line.z+3],[0,0,-1],0,6);
  assert.ok(Math.abs(hit-(3-line.depth*.5))<.001);
 }
 assert.equal(getWorld('storm').boxes.some(q=>q.kind==='freight'),false);
});
test('a predicted collider stays on its rendered axle, never advancing the server copy',()=>{
 const {car,line,g}=match();
 const layout=new FreightLayout(),world=getWorld('foundry');
 Object.assign(car,{x:1,phase:'moving',speed:2.5});
 for(const ms of [-10,0,45,80,900,0]){
  assert.equal(layout.world(world,car,ms).boxes.at(-1)!.x,freightX(line,car,ms));
  assert.equal(g.world().boxes.at(-1)!.x,1);assert.equal(car.x,1);
 }
});

test('all inspection cameras exercise real hits and follow the moving vehicle on each supported map',()=>{
 for(const id of mapIds)for(const mode of ['strike','salvo','freight']){
  const at=mode==='freight'?'3700':'485';
  const preview=actionPreview(new URLSearchParams({focus:mode,at}),true,id);
  if(mode==='salvo'&&id==='storm'){assert.equal(preview,undefined);continue;}
  assert.ok(preview);
  preview.start();let s=preview.initial;
  for(let n=0;n<150&&!preview.done;n++)s=preview.next(1000/30)!;
  assert.ok(preview.done);
  if(mode==='freight'){
   assert.equal(s.freight?.phase,'moving');
   assert.ok(s.freight!.x>preview.initial.freight!.x);
   assert.equal(preview.view?.target[0],s.freight!.x);
  }else{
   assert.equal(s.events.filter(e=>e.type==='hit'&&e.variant===mode).length,1,id+' '+mode);
   assert.equal(s.players[0].ammo,mode==='salvo'?0:preview.initial.players[0].ammo);
  }
 }
});

test('cover stops both barrels together and stops a timed melee swing',()=>{
 const {g,a,b,car,line}=match();
 car.x=0;car.since=7000;
 Object.assign(a,{x:0,y:0,z:3.1,pitch:-.1,yaw:0});
 Object.assign(b,{x:0,y:0,z:-3.1,protectedUntil:0});
 g.tick(7000);
 g.input('a',{...neutral(2),time:7000,weapon:17,pitch:-.1,alternate:'salvo'});g.tick(7034);
 assert.equal(a.ammo,0);assert.equal(b.hp,100);
 assert.ok(Math.abs(g.state.events.find(e=>e.type==='shot')!.point![2]-line.depth/2)<.01);
 const q=freightBox(line,car.x);assert.ok(q.kind==='freight');
 // Face diagonally across a corner. Both capsules are outside its solid box.
 Object.assign(a,{x:q.w*.5-.55,z:q.d*.5+.38,fireAt:0});
 Object.assign(b,{x:q.w*.5+.38,z:q.d*.5-.55});
 g.input('a',{...neutral(3),time:7034,weapon:17,yaw:-Math.PI*.25,alternate:'strike'});g.tick(7070);g.tick(7320);
 assert.ok(a.strike?.resolved);assert.equal(b.hp,100);
});

test('bot navigation carves and releases a real route as the wagon moves',async()=>{
 const nav=await createNavigation('foundry');
 try{
  const {s,car}=match();car.x=0;
  nav.sync(s.interiors,car);
  const start={x:-5,y:0,z:0},end={x:5,y:0,z:0};
  const through=nav.path(start,end);
  assert.ok(through.some(p=>Math.abs(p.z)>1.9),JSON.stringify(through));assert.equal(nav.reachable({x:0,y:0,z:0}),false);
  for(const side of [-1,1]){
   const waiting=nav.path({x:0,y:0,z:side*5},{x:0,y:0,z:0});
   assert.ok(waiting.length&&waiting.every(p=>p.z*side>1.93),'avoid patrol points beneath the vehicle');
  }
  car.x=-11;nav.sync(s.interiors,car);assert.ok(nav.reachable({x:0,y:0,z:0}));
  assert.ok(nav.path(start,end).every(p=>Math.abs(p.z)<.25));
  nav.sync(s.interiors,null);assert.ok(nav.reachable({x:-11,y:0,z:0}));
 }finally{nav.dispose();}
});

test('a wounded bot next to the chassis can crawl away without clipping the vehicle',()=>{
 const g=new Game('RAIL',600000,'foundry',()=>.5,{kind:'solo',mode:'training'});
 const bots=new Bots(g,{sync(){},dispose(){},reachable(){return true;},path(){return [{x:0,y:0,z:-5}];}});
 try{
  const human=g.add('human','A');g.operation.configureBots();g.ready('human',true,1);g.tick(3001);
  const bot=g.state.players.find(p=>p.kind==='bot')!;
  Object.assign(human,{x:-12,z:-10});Object.assign(bot,{x:0,z:-1.95,y:0,yaw:0});
  bot.injuries.lost=limbBits.legR;
  g.state.freight!.x=0;
  for(let n=1;n<=40;n++){
   const now=3001+n*1000/30;bots.update(now);g.tick(now);
   assert.ok(bot.z+Math.max(.8*Math.cos(bot.yaw),-.55*Math.cos(bot.yaw))<=-1.929);
  }
  assert.ok(bot.z<-2.9);
 }finally{bots.dispose();}
});

test('a live bot crosses the active line without stepping inside the load',async()=>{
 const g=new Game('RAIL',600000,'foundry',()=>.5,{kind:'solo',mode:'training'}),bots=new Bots(g,await createNavigation('foundry'));
 try{
  const human=g.add('human','A');g.operation.configureBots();g.ready('human',true,1);g.tick(3001);
  const bot=g.state.players.find(p=>p.kind==='bot')!,car=g.state.freight!,line=freightRoutes.foundry;
  Object.assign(human,{x:-10,z:-13});Object.assign(bot,{x:3.8,z:6.8});Object.assign(car,{x:-3,phase:'warning',since:3001});
  let crossed=false;
  for(let n=1;n<450;n++){
   const now=3001+n*1000/30;bots.update(now);g.tick(now);
   if(bot.z<-3)crossed=true;
   assert.ok(Math.abs(bot.x-car.x)>=line.width/2+.339||Math.abs(bot.z-line.z)>=line.depth/2+.339);
  }
  assert.ok(crossed);
 }finally{bots.dispose();}
});
