import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Game,neutral,validInput,validLoadout} from '../shared/game';
import {SHOTGUN_ID,KNIFE_ID,weapons} from '../shared/weapons';
import {TAKEDOWN_CUT,TAKEDOWN_END,takedownTarget} from '../shared/takedown';
import {difference,mergeSnapshot} from '../shared/protocol';
import {corpseHeadPoint} from '../shared/remains';
import {Bots} from '../server/bots';
import type {Navigation} from '../server/navigation';

function match(){
 const g=new Game('MILL',600000,'foundry',()=>.5);
 const a=g.add('a','A'),b=g.add('b','B');
 assert.ok(g.selectLoadout(a.id,[SHOTGUN_ID,0,1,2,7]));
 g.ready(a.id,true,1000);g.ready(b.id,true,1000);g.tick(4000);g.tick(7000);
 Object.assign(a,{x:0,y:0,z:1.2,yaw:0,pitch:0,crouching:true});
 Object.assign(b,{x:0,y:0,z:0,yaw:0,pitch:0});
 return {g,a,b};
}

test('a follow-up impact keeps a grounded victim prone across the network and fresh lives start upright',()=>{
 const {g,a,b}=match();
 const before=structuredClone(g.state);
 const hit=(part:'body'|'legL',power:number)=>g.operation.damage(b,a.id,SHOTGUN_ID,power,part,[0,.57,.1],false,a);
 assert.ok(hit('legL',55));
 const injured=mergeSnapshot(before,difference(before,g.state))!;
 assert.deepEqual(injured.events.filter(e=>e.type==='sever'||e.type==='hit').map(e=>e.at),[7000,7000]);
 assert.ok(b.injuries.lost&8);
 g.tick(8090);
 assert.ok(hit('body',80));
 const dead=mergeSnapshot(injured,difference(injured,g.state))!;
 const victim=dead.players.find(p=>p.id===b.id)!;
 assert.ok(!victim.hp&&victim.prone);
 const corpse=dead.corpses.find(c=>c.sourceId===b.id)!;
 assert.equal(corpse.prone,true);
 const head=corpseHeadPoint(corpse);
 assert.ok(Math.hypot(head.x-b.x+Math.sin(b.yaw)*.55,head.z-b.z+Math.cos(b.yaw)*.55)<.001);
 const oldLife=b.life;
 g.tick(13700);
 assert.ok(b.life>oldLife&&b.hp&&!b.prone);
 assert.equal(g.state.corpses.find(c=>c.sourceLife===oldLife)?.prone,true);
 const lethal=match();
 assert.ok(lethal.g.operation.damage(lethal.b,lethal.a.id,SHOTGUN_ID,130,'legL',[0,.52,0],false,lethal.a));
 assert.ok(!lethal.g.state.corpses[0].prone,'a lethal first leg hit starts from the actual standing pose');
});

test('a crouched player can close the gap to a patrolling bot, while a noisy or frontal approach is detected',()=>{
 const navigation:Navigation={sync(){},dispose(){},reachable(){return true;},path(_start,end){return [end];}};
 for(const approach of ['quiet','running','facing','shot'] as const){
  const {g,a,b}=match(),bots=new Bots(g,navigation);
  b.kind='bot';a.z=4.5;
  if(approach==='facing')b.yaw=Math.PI;
  if(approach==='running'){a.sprinting=true;a.crouching=false;}
  if(approach==='shot')a.fireAt=g.state.now+150;
  for(let i=1;i<=70;i++){
   const now=g.state.now;
   bots.update(now);
   const input=g.inputs.get(b.id);
   assert.ok(input);
   if(approach!=='quiet'){assert.ok(input.aim,approach);break;}
   assert.ok(!input.aim&&!input.fire);
   g.input(a.id,{...neutral(i),forward:1,crouch:true,weapon:SHOTGUN_ID,time:now});
   g.tick(now+1000/30);
   if(takedownTarget(a,g.state.players,g.world(),g.state.now)){
    assert.ok(g.interact(a.id,'takedown:b'));
    break;
   }
  }
  if(approach==='quiet')assert.equal(a.takedown?.target,b.id);
  bots.dispose();
 }
});

test('the foundry shotgun fires one timed cluster and replicates a lower torso impact through death',()=>{
 const {g,a,b}=match();
 assert.ok(validInput({...neutral(),weapon:SHOTGUN_ID}));
 assert.equal(validInput({...neutral(),weapon:KNIFE_ID}),false);
 assert.equal(validLoadout(a.loadout,a.uniform,'storm'),false);
 g.tick(7000); // Store this pose in the server's rewind buffer.
 const before=structuredClone(g.state);
 const input={...neutral(2),time:g.state.now,weapon:SHOTGUN_ID} as const;
 g.shoot(a,input,7000);g.shoot(a,input,7001);
 assert.equal(a.ammo,1);
 assert.equal(a.fireAt,7000+weapons[SHOTGUN_ID].interval);
 assert.equal(g.state.events.filter(e=>e.type==='shot').length,1);
 const hits=g.state.events.filter(e=>e.type==='hit');
 assert.equal(hits.length,1);assert.equal(hits[0].trauma,'abdomen');
 assert.equal(hits[0].damage,126);assert.equal(b.hp,0);assert.equal(a.kills,1);
 const packet=JSON.parse(JSON.stringify(difference(before,g.state)));
 const next=mergeSnapshot(before,packet)!;
 assert.equal(next.players[1].injuries.abdomen?.at,7000);
 assert.deepEqual(next.corpses[0].abdomen,next.players[1].injuries.abdomen);
 assert.equal(next.bodyParts.length,0);
});

test('the shotgun respects cover, stance, range and damage absorption',()=>{
 for(const mode of ['cover','chest','far','protected','limb','weak','crouch'] as const){
  const {g,a,b}=match();
  if(mode==='cover'){a.z=10;b.z=6;}
  if(mode==='chest')a.pitch=.30;
  if(mode==='far'){a.x=b.x=12;a.z=16;b.z=-16;}
  if(mode==='protected')b.protectedUntil=7200;
  if(mode==='limb')a.x=.31;
  if(mode==='crouch'){b.crouching=true;a.pitch=-.31;}
  g.tick(7000);
  if(mode==='weak')g.operation.damage(b,a.id,SHOTGUN_ID,25,'body',[0,1,0]);
  else g.shoot(a,{...neutral(1),time:g.state.now,weapon:SHOTGUN_ID},7000);
  assert.equal(!!b.injuries.abdomen,mode==='crouch',mode);
  if(mode==='cover'||mode==='protected')assert.equal(b.hp,100,mode);
  if(mode==='far')assert.ok(b.hp>0&&b.hp<100,'one central contact at long range');
  if(mode==='limb')assert.equal(g.state.bodyParts[0]?.part,'armR');
 }
});

test('the contextual action requires a crouched attacker behind a reachable opponent',()=>{
 const {g,a,b}=match();
 assert.equal(takedownTarget(a,g.state.players,g.world(),7000),b);
 const world={...g.world(),boxes:[{x:0,y:1,z:.60,w:2,h:2,d:.08,kind:'cover'}]};
 assert.equal(takedownTarget(a,g.state.players,world,7000),undefined);
 assert.equal(g.interact(a.id,'takedown:someone-else'),false);
 for(const change of [{crouching:false},{sprinting:true},{yaw:Math.PI},{z:2},{prone:true},{grounded:false},{heldPart:'test'}]){
  assert.equal(takedownTarget({...a,...change},g.state.players,g.world(),7000),undefined);
 }
 for(const change of [{team:a.team},{protectedUntil:7001},{yaw:Math.PI},{hp:0},{connected:false},{y:1}]){
  assert.equal(takedownTarget(a,[a,{...b,...change}],g.world(),7000),undefined);
 }
});

test('one synchronized sequence controls both combatants and yields one persistent head and corpse',()=>{
 const {g,a,b}=match(),t=g.state.now;
 assert.equal(g.interact(a.id,'takedown:b'),true);
 assert.equal(g.interact(b.id,'throw'),false);
 const active=structuredClone(g.state);
 g.input(a.id,{...neutral(3),weapon:SHOTGUN_ID,fire:true,forward:1});
 g.input(b.id,{...neutral(3),fire:true,forward:1});
 g.tick(t+150);
 assert.ok(a.z>.49&&a.z<1.2);assert.equal(b.z,0);
 assert.equal(a.ammo,2);assert.equal(b.ammo,5);
 g.tick(t+TAKEDOWN_CUT-1);assert.equal(b.hp,100);assert.ok(Math.abs(a.z-.46)<1e-6);
 g.tick(t+TAKEDOWN_CUT);g.tick(t+TAKEDOWN_CUT+40);
 assert.equal(b.hp,0);assert.ok(a.takedown?.cut);
 assert.equal(g.state.bodyParts.length,1);assert.equal(g.state.bodyParts[0].part,'head');
 assert.equal(g.state.corpses.length,1);assert.equal(g.state.corpses[0].lost,1);assert.equal(a.kills,1);
 for(const type of ['melee','sever','hit','kill'])assert.equal(g.state.events.filter(e=>e.type===type&&e.weapon===KNIFE_ID).length,1);
 g.tick(t+TAKEDOWN_END);
 const next=mergeSnapshot(active,JSON.parse(JSON.stringify(difference(active,g.state))))!;
 for(const p of next.players)assert.equal(p.takedown,undefined);
 assert.equal(a.ammo,2);
});

test('disconnect, damage and a new life interrupt a pending sequence without phantom hits',()=>{
 for(const mode of ['leave','hurt','respawn'] as const){
  const {g,a,b}=match();
  assert.ok(g.interact(a.id,'takedown:b'));
  g.tick(7200);
  if(mode==='leave')g.remove(a.id);
  if(mode==='hurt')g.operation.damage(a,b.id,1,8,'body',[0,1,1]);
  if(mode==='respawn')b.life++;
  g.tick(7000+TAKEDOWN_CUT);
  assert.equal(b.hp,100);assert.equal(a.takedown,undefined);assert.equal(b.takedown,undefined);
  assert.equal(g.state.bodyParts.length,0);
 }
});
