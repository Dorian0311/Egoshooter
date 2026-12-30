import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Game,neutral,validInput,STEP,type Input} from '../shared/game';
import {strikeProfile,STAGGER_MS,SALVO_RECOVERY} from '../shared/alternateAttack';
import {SHOTGUN_ID,weapons,type WeaponId} from '../shared/weapons';
import {difference,mergeSnapshot} from '../shared/protocol';
import {strikeMotion} from '../client/strikeMotion';
import {createViewmodel} from '../client/viewmodel';
import {createMuzzleEffects} from '../client/muzzleEffects';
import {defaultSettings,parseSettings} from '../client/gameSettings';

function duel(weapon:WeaponId=SHOTGUN_ID){
 const g=new Game('TEST',600000,'foundry',()=>.5);
 const a=g.add('a','A'),b=g.add('b','B');
 assert.ok(g.selectLoadout(a.id,[SHOTGUN_ID,0,1,2,9]));
 g.ready(a.id,true,1000);g.ready(b.id,true,1000);g.tick(4000);g.tick(7000);
 Object.assign(a,{weapon,ammo:weapons[weapon].mag,x:3,y:0,z:1.2,yaw:0,pitch:-.24});
 Object.assign(b,{x:3,y:0,z:0,yaw:Math.PI,pitch:0});
 g.tick(7001); // Record the fixture in the server's rewind window.
 let seq=0;
 const send=(extra:Partial<Input>={})=>g.input('a',{...neutral(++seq),weapon,time:g.state.now,pitch:a.pitch,...extra});
 return {g,a,b,send};
}

test('simultaneous barrels consume exactly two shells and deliver one clustered hit, one kill and one event',()=>{
 const {g,a,b,send}=duel();
 const before=structuredClone(g.state);
 send({alternate:'salvo'});send();g.tick(7034);
 const next=mergeSnapshot(before,difference(before,g.state))!;
 assert.equal(a.ammo,0);assert.equal(a.ammoByWeapon[17],0);assert.equal(b.hp,0);
 assert.equal(a.fireAt,7034+SALVO_RECOVERY);assert.equal(a.kills,1);
 for(const type of ['shot','hit','kill'])assert.equal(next.events.filter(e=>e.type===type).length,1);
 assert.equal(next.events.find(e=>e.type==='shot')?.variant,'salvo');
 assert.equal(next.events.find(e=>e.type==='kill')?.variant,'salvo');
 assert.equal(next.players.find(p=>p.id===a.id)?.salvoAt,7034);
 assert.ok(next.events.find(e=>e.type==='hit')!.damage!>weapons[17].damage);
 send({reload:true});g.tick(7100);assert.equal(a.reloadAt,7100+weapons[17].reload);
 g.tick(a.reloadAt);assert.equal(a.ammo,2);assert.equal(a.salvoAt,undefined);
});
test('a short reload press after both barrels survives a frame burst but never crosses a weapon switch',()=>{
 for(const count of [1,2,3,4]){
  const {g,a,send}=duel();
  send({alternate:'salvo'});send();g.tick(7034);
  send({reload:true});for(let i=1;i<count;i++)send();
  g.tick(7068);
  assert.equal(a.reloadAt,7068+weapons[SHOTGUN_ID].reload);
  assert.equal(g.inputs.get(a.id)?.reload,false);
  g.tick(a.reloadAt);assert.equal(a.ammo,2);
  a.ammoByWeapon[0]=1;
  send({reload:true});send({weapon:0});g.tick(g.state.now+34);
  assert.equal(a.weapon,0);assert.equal(a.ammo,1);assert.equal(a.reloadAt,0);
 }
});

test('a partial chamber, other gun, sprint, treatment and invalid input cannot fire a salvo',()=>{
 for(const reason of ['one','rifle','sprint','bandage','reload','dead','held'] as const){
  const {g,a,b,send}=duel(reason==='rifle'?0:17);
  if(reason==='one')a.ammo=1;
  if(reason==='bandage'){a.hp=75;a.bandages=1;a.treatment={kind:'bandage',target:a.id,targetLife:a.life,until:10000,started:7000,x:a.x,z:a.z};}
  if(reason==='reload')a.reloadAt=9000;
  if(reason==='dead'){a.hp=0;a.respawnAt=9500;}
  if(reason==='held')a.heldPart='held';
  const ammo=a.ammo;
  send({alternate:'salvo',sprint:reason==='sprint'});g.tick(7034);
  assert.equal(a.ammo,ammo,reason);assert.equal(b.hp,100);assert.ok(!g.state.events.some(e=>e.type==='shot'));
 }
 for(const v of [true,1,'',{},'burst',null])assert.equal(validInput({...neutral(),alternate:v}),false);
 for(const v of ['strike','salvo',undefined])assert.ok(validInput({...neutral(),alternate:v}));
});
test('a four-frame input burst cannot retrigger or combine strike and firearm, and impact waits for the actual contact',()=>{
 for(const weapon of [0,1,9,17] as const){
  const {g,a,b,send}=duel(weapon),spec=strikeProfile(weapon);
  send({fire:true});send({alternate:'strike'});send({alternate:'salvo'});send();
  g.tick(7034);assert.ok(a.strike);assert.equal(b.hp,100);assert.equal(a.ammo,weapons[weapon].mag);
  assert.equal(g.interact(a.id,'throw'),false);
  send({weapon:2,reload:true,fire:true});g.tick(7034+spec.contact-1);assert.equal(b.hp,100);
  assert.equal(a.weapon,weapon);
  g.tick(7034+spec.contact);assert.equal(b.hp,100-spec.damage);
  const x=b.x,z=b.z;
  for(let n=1;n<=12;n++)g.tick(7034+spec.contact+n*STEP*1000);
  assert.ok(Math.abs((z-b.z)-spec.push)<.001);assert.equal(b.x,x);
  assert.ok(!b.stagger);g.tick(7034+spec.duration+1);assert.ok(!a.strike);
  assert.equal(g.state.events.filter(e=>e.type==='melee').length,1);
  assert.equal(g.state.events.filter(e=>e.type==='shot').length,0);
  assert.equal(g.state.events.filter(e=>e.variant==='strike'&&e.type==='hit').length,1);
 }
});
test('a late tick and repeated timestamps cannot shorten or duplicate a knockback',()=>{
 const {g,b,send}=duel(),spec=strikeProfile(SHOTGUN_ID);
 send({alternate:'strike'});g.tick(7034);
 const contact=7034+spec.contact;
 g.tick(contact);const z=b.z;
 for(const delay of [11,11,101,103,103,250,375])g.tick(contact+delay);
 assert.ok(Math.abs((z-b.z)-spec.push)<1e-6);
 assert.equal(b.stagger,undefined);
});

test('a lethal pistol grip strike is identified as melee in the kill feed and never spends a round',()=>{
 const {g,a,b,send}=duel(1);
 b.hp=15;
 send({alternate:'strike'});g.tick(7034);g.tick(7034+strikeProfile(1).contact);
 assert.equal(a.ammo,weapons[1].mag);assert.equal(b.hp,0);
 assert.equal(g.state.events.find(e=>e.type==='kill')?.variant,'strike');
 assert.equal(g.state.events.some(e=>e.type==='shot'),false);
});

test('an evasion, wall, teammate, broken grip or interrupted attacker stops a strike',()=>{
 for(const reason of ['dodge','cover','team','lost','death','facing','prone','immune'] as const){
  const {g,a,b,send}=duel();
  send({alternate:'strike',prone:reason==='prone',yaw:reason==='facing'?Math.PI:0});
  g.tick(7034);
  if(reason==='dodge')b.x+=2;
  if(reason==='cover'){a.x=b.x=8;a.z=6.4;b.z=5.1;}
  if(reason==='team')b.team=a.team;
  if(reason==='lost')a.injuries.lost|=2;
  if(reason==='death'){a.hp=0;a.respawnAt=12000;}
  if(reason==='immune')b.protectedUntil=9500;
  g.tick(7300);assert.equal(b.hp,100,reason);assert.equal(b.stagger,undefined);
 }
});
test('a stagger cannot pass through an obstacle, even with no incoming player packets',()=>{
 const {g,a,b,send}=duel();a.x=b.x=8;
 // Strike toward the back edge of the z=-4.5 cover.
 a.z=-1.24;b.z=-2.44;
 send({alternate:'strike'});g.tick(7034);g.tick(7280);
 assert.ok(b.stagger);
 for(let n=1;n<=Math.ceil(STAGGER_MS/33);n++)g.tick(7280+n*STEP*1000);
 assert.ok(b.z>=-2.66&&b.z<-2.55);assert.equal(b.stagger,undefined);
});
test('weapon motion peaks on contact, returns to rest and works in the first-person rig',()=>{
 for(const weapon of [0,1,9,17] as const){
  const strike={started:1000,weapon,yaw:0,pitch:0},spec=strikeProfile(weapon);
  const start=strikeMotion(strike,1000),contact=strikeMotion(strike,1000+spec.contact);
  assert.ok(contact.advance>.18);assert.ok(strikeMotion(strike,1000+spec.contact*.45).advance<0);
  const end=strikeMotion(strike,1000+spec.duration);
  for(const key of Object.keys(end) as (keyof typeof end)[])assert.ok(Math.abs(start[key])+Math.abs(end[key])<1e-8);
  const parent=new T.Group(),vm=createViewmodel(parent);
  const input={dt:1/60,weaponIndex:weapon,aim:false,yaw:0,pitch:0,moving:0,sprinting:false,grounded:true,reloadRemainingMs:0,reloadDurationMs:1,muzzleY:0};
  for(let n=0;n<60;n++)vm.update({...input,now:n*16.67});
  vm.update({...input,now:1000+spec.contact,strike:contact});assert.ok(parent.position.z<-.18);
  if(weapon===SHOTGUN_ID){
   const tip=parent.localToWorld(new T.Vector3(.24,.053-.23,-.802-.4));
   assert.ok(Math.abs(tip.x)<.018&&tip.y<-.1&&tip.y>-.18&&tip.z<-1.35);
  }
  vm.update({...input,now:1000+spec.duration,strike:end});assert.ok(Math.abs(parent.position.z)<.0001);
 }
});
test('both shotgun flashes follow the muzzle while smoke stays behind and other shots retain their own origin',()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
 const context={createRadialGradient:()=>({addColorStop(){}}),fillRect(){}};
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>context})}});
 try{
  const scene=new T.Scene(),start=new T.Vector3(0,1.3,-1),tip=start.clone(),d=new T.Vector3(0,0,-1);
  let samples=0;
  const effects=createMuzzleEffects(scene,()=>{samples++;return tip;});
  const [fire,smoke]=effects.group.children as T.Mesh<T.InstancedBufferGeometry>[];
  const glows=fire.geometry.getAttribute('centerWorld'),clouds=smoke.geometry.getAttribute('centerWorld');
  effects.emit(start,d,new T.Vector3(0,1,-17),undefined,'both',true);
  effects.update(0);assert.equal(samples,1);
  assert.equal((effects.group.children[2] as T.InstancedMesh).count,0);
  assert.equal(fire.geometry.instanceCount,12);assert.equal(smoke.geometry.instanceCount,6);
  assert.ok(Math.abs((glows.getX(6)-glows.getX(0))-.0342)<1e-4);
  tip.set(.23,1.57,-.98);
  effects.update(.033);assert.equal(samples,2);
  assert.ok(Math.abs(glows.getY(0)-tip.y)<.01&&Math.abs(glows.getY(6)-tip.y)<.01);
  assert.ok(Math.abs(clouds.getY(0)-start.y)<.01&&Math.abs(clouds.getY(3)-start.y)<.01);
  effects.update(1);effects.emit(start,d,new T.Vector3(0,1,-18),undefined,'left',false);
  effects.update(.01);assert.ok(Math.abs(glows.getY(0)-start.y)<1e-5);
  for(let n=0;n<12;n++)effects.emit(start,d,undefined,undefined,'both',true);
  effects.update(.01);assert.ok(fire.geometry.instanceCount+smoke.geometry.instanceCount<=96);
  effects.update(1);assert.equal(fire.visible,false);assert.equal(smoke.visible,false);
  effects.dispose();
 }finally{
  if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');
 }
});

test('existing bindings survive both new defaults and music can be muted independently',()=>{
 const {strike,salvo,...old}=defaultSettings.bindings;
 const value=parseSettings({bindings:{...old,interact:'KeyV',reload:'KeyF'},volume:.62,music:0});
 assert.equal(value.volume,.62);assert.equal(value.music,0);
 assert.equal(value.bindings.interact,'KeyV');assert.equal(value.bindings.reload,'KeyF');
 assert.equal(new Set(Object.values(value.bindings)).size,Object.keys(defaultSettings.bindings).length);
 assert.equal(strike,'KeyV');assert.equal(salvo,'KeyQ');
});
