import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Game,type GameEvent} from '../shared/game';
import {BattleDirector,scoreRegions,scoreUrl} from '../client/battleScore';

function setup(){
 const g=new Game('MUSIC',600000,'foundry',()=>.5),s=g.state;
 const me=g.add('p','Player'),other=g.add('q','Other');
 g.ready('p',true,1);g.ready('q',true,1);g.tick(3001);other.x=me.x+4;
 const director=new BattleDirector();
 const tick=(elapsed:number,events:Partial<GameEvent>[]=[])=>{
  s.now+=elapsed;director.begin(s,me);
  for(const event of events)director.hear({id:'q',type:'shot',...event},me,event.id==='p'?me:other);
  return director.finish();
 };
 return {me,other,s,tick,director};
}

test('music reacts to combat, not silent positions or distant gunfire, and decays with hysteresis',()=>{
 const {tick,other}=setup();
 assert.deepEqual(tick(0),{live:true,level:'quiet',duck:false});
 assert.equal(tick(1000).level,'quiet');
 other.x=70;assert.equal(tick(0,[{},{}]).level,'quiet');
 other.x=-14;
 assert.deepEqual(tick(70,[{}]),{level:'tension',live:true,duck:true});
 assert.equal(tick(220,[{type:'hit',target:'p'}]).level,'battle');
 assert.equal(tick(100,[{type:'explosion',point:[-15,0,0]}]).level,'surge');
 assert.equal(tick(2300).level,'surge');
 assert.equal(tick(1100).level,'battle');
 assert.equal(tick(3500).level,'tension');
 assert.equal(tick(5000).level,'quiet');
});
test('hit, salvo and pressure can escalate within one tick, wave break and restart clear danger',()=>{
 const {tick,s,me,director}=setup();
 tick(0);me.hp=22;
 assert.equal(tick(180,[{type:'hit',target:me.id},{id:me.id,variant:'salvo'}]).level,'surge');
 s.operation.nextWaveAt=s.now+5000;s.operation.wave=3;
 assert.deepEqual(tick(80,[{}]),{level:'quiet',live:true,duck:false});
 s.operation.nextWaveAt=0;s.operation.wave++;
 assert.equal(tick(5000).level,'tension');
 me.life++;assert.equal(tick(33).level,'quiet');
 assert.equal(tick(100,[{type:'explosion',point:[-16,0,0]}]).level,'battle');
 director.reset();assert.equal(tick(0).level,'quiet');
 s.operation.paused=true;assert.equal(tick(0,[{}]).live,false);
 s.operation.paused=false;assert.equal(tick(0).live,true);
 me.hp=0;assert.equal(tick(0).live,false);
 me.hp=80;s.phase='finished';assert.equal(tick(20).live,false);
});
test('danger envelopes follow simulation time rather than packet count',()=>{
 const results:number[][]=[];
 for(const rate of [10,20,30,60]){
  const {tick}=setup();tick(0,[{type:'hit',target:'p'},...Array(8).fill({})]);
  const list:number[]=[];
  for(let i=1;i<=rate*14;i++){
   const cue=tick(1000/rate);
   if(i%rate===0)list.push(['quiet','tension','battle','surge'].indexOf(cue.level));
  }
  results.push(list);
 }
 for(const r of results)assert.deepEqual(r,results[0]);
});
test('score file is one stereo Ogg with isolated padded loop regions',()=>{
 const bytes=readFileSync('public'+scoreUrl);
 assert.equal(bytes.subarray(0,4).toString(),'OggS');
 assert.equal(bytes[bytes.indexOf('vorbis')+10],2);
 const lastPage=bytes.lastIndexOf('OggS'),samples=Number(bytes.readBigUInt64LE(lastPage+6));
 assert.equal(samples,48000*116);
 for(let i=0;i<scoreRegions.length;i++){
  const [offset,length]=scoreRegions[i];
  assert.ok(offset>=.5&&offset+length<=115.5);assert.equal(length%8,0);
  if(i)assert.equal(offset,scoreRegions[i-1][0]+scoreRegions[i-1][1]+1);
 }
});
