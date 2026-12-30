import type {GameEvent,Player,Snapshot} from '../shared/game';

export type ScoreLevel='quiet'|'tension'|'battle'|'surge';
export const scoreLevels:readonly ScoreLevel[]=['quiet','tension','battle','surge'];
export const scoreUrl='/shooter/audio/einsatz-v1.ogg';
// The cue is a single stereo asset at 120 BPM. Every section has half a
// second of circular padding on either side to protect codec boundaries.
export const scoreRegions=[[.5,32],[33.5,32],[66.5,32],[99.5,16]] as const;
const mix:Record<ScoreLevel,readonly number[]>={
 quiet:[.47,0,0,0],tension:[.15,.64,0,0],battle:[0,.16,.78,0],surge:[0,.08,.91,.69],
};
export class BattleDirector{
 private heat=0;
 private lastTime=-1;
 private lastWave=0;
 private battle='';
 private life=-1;
 private hold=0;
 private intensity=0;
 private breakTime=false;
 private live=false;
 private danger=false;
 private duck=false;

 begin(s:Snapshot,p?:Player){
  const reset=this.battle!==s.matchId||this.life!==p?.life||s.now<this.lastTime;
  const dt=reset||this.lastTime<0?0:Math.max(0,s.now-this.lastTime);
  this.battle=s.matchId;this.lastTime=s.now;this.life=p?.life??-1;this.duck=false;
  this.live=s.phase==='playing'&&!!p?.hp&&!!p.connected&&!s.operation.paused;
  this.breakTime=!!s.operation.nextWaveAt;
  if(reset||!this.live||this.breakTime){
   this.heat=this.hold=this.intensity=0;
  }else{
   this.heat*=Math.exp(-dt/3440);
   if(s.operation.wave>this.lastWave&&s.operation.wave>1)this.heat=Math.max(this.heat,.62);
  }
  this.lastWave=s.operation.wave;
  this.danger=!!p&&p.hp>0&&p.hp<=32;
 }
 // Only audible events and local damage can escalate the cue. A concealed
 // opponent's position and bot targeting state never drive the soundtrack.
 hear(e:GameEvent,listener:Player,source?:Player){
  if(!this.live||this.breakTime)return;
  const mine=listener.id===e.id,incoming=e.target===listener.id;
  const x=e.type==='explosion'?e.point?.[0]:source?.x,z=e.type==='explosion'?e.point?.[2]:source?.z;
  const d=mine&&e.type!=='explosion'?0:x===undefined||z===undefined?Infinity:Math.hypot(listener.x-x,listener.z-z);
  let impact=0;
  if(e.type==='hit'){
   if(incoming)impact=this.danger?1.92:1.28;
   else if(mine)impact=.74;
  }else if(e.type==='shot'||e.type==='melee'){
   if(d<34)impact=(e.variant==='salvo'?.80:mine?.36:.52)*(1-d/34);
  }else if(e.type==='explosion'){
   if(d<48)impact=1.42*(1-d/48);
  }else if(e.type==='down'&&d<14)impact=.66;
  if(!impact)return;
  if(incoming||mine||d<10)this.duck=true;
  this.heat=Math.min(3.6,this.heat+impact);
 }
 finish(){
  const t=this.lastTime;
  const desired=this.heat>=2.28?3:this.heat>=1.02?2:this.heat>=.29?1:0;
  // A lower release threshold and minimum hold prevent flapping between
  // layers when the last shot's energy is close to an entry threshold.
  if(desired>this.intensity){
   this.intensity=desired;this.hold=t+(desired===3?2600:1800);
  }else if(t>=this.hold&&this.intensity>desired&&this.heat<[0,.14,.56,1.25][this.intensity]){
   this.intensity--;this.hold=t+1450;
  }
  return {live:this.live,level:scoreLevels[this.intensity],duck:this.duck};
 }
 reset(){this.battle='';this.lastTime=-1;this.life=-1;this.intensity=this.hold=this.heat=this.lastWave=0;this.live=false;}
}

type Layer={source:AudioBufferSourceNode;gain:GainNode};
// Pure audio-clock automation keeps loop timing independent of frame rate.
// Context time can also be supplied by an offline mixing test.
export function createScoreTransport(ctx:BaseAudioContext,out:AudioNode,buffer:AudioBuffer){
 if(buffer.duration<115.5||buffer.numberOfChannels<1)throw new Error('Unvollständige Musikdatei');
 const volume=ctx.createGain(),duck=ctx.createGain();
 volume.gain.value=0;duck.gain.value=1;volume.connect(duck).connect(out);
 const layers:Layer[]=[];
 let level:ScoreLevel|undefined,lastVolume=-1,lastDuck=-1,epoch=0;
 function clear(){
  for(const {source,gain} of layers){source.stop();source.disconnect();gain.disconnect();}
  layers.length=0;level=undefined;lastVolume=lastDuck=-1;
  for(const param of [volume.gain,duck.gain])param.cancelScheduledValues(ctx.currentTime);
  volume.gain.value=0;duck.gain.value=1;
 }
 function set(next:ScoreLevel,amount:number,accent=false,now=ctx.currentTime){
  amount=Math.min(1,Math.max(0,amount));
  if(!amount){if(layers.length)clear();return;}
  if(!layers.length){
   epoch=now+.018;
   for(const [offset,length] of scoreRegions){
    const source=ctx.createBufferSource(),gain=ctx.createGain();
    source.buffer=buffer;source.loop=true;source.loopStart=offset;source.loopEnd=offset+length;
    gain.gain.value=0;source.connect(gain).connect(volume);source.start(epoch,offset);
    layers.push({source,gain});
   }
  }
  if(level!==next){
   const rising=level===undefined||scoreLevels.indexOf(next)>scoreLevels.indexOf(level);
   const at=level===undefined?epoch:epoch+Math.ceil(Math.max(0,now-epoch)/.25)*.25;
   for(let i=0;i<layers.length;i++){
    const param=layers[i].gain.gain;
    param.cancelScheduledValues(at);
    param.setTargetAtTime(mix[next][i],at,rising?.213:.64);
   }
   level=next;
  }
  if(amount!==lastVolume){volume.gain.setTargetAtTime(amount,now,.052);lastVolume=amount;}
  if(accent&&now-lastDuck>=.09){
   duck.gain.cancelScheduledValues(now);
   duck.gain.setTargetAtTime(.45,now,.012);duck.gain.setTargetAtTime(1,now+.095,.15);lastDuck=now;
  }
 }
 return {set,clear,get active(){return layers.length;},dispose(){clear();volume.disconnect();duck.disconnect();}};
}

export function createBattleScore(context:()=>AudioContext|null,output:()=>AudioNode|undefined){
 const director=new BattleDirector(),abort=new AbortController();
 let pending:Promise<boolean>|undefined,transport:ReturnType<typeof createScoreTransport>|undefined;
 let disposed=false,level:ScoreLevel='quiet',live=false,amount=0;
 async function acquire(ctx:AudioContext){
  try{
   const response=await fetch(scoreUrl,{signal:abort.signal});
   if(!response.ok)return false;
   const data=await ctx.decodeAudioData(await response.arrayBuffer());
   if(disposed||ctx.state==='closed')return false;
   const sink=output();if(!sink)return false;
   transport=createScoreTransport(ctx,sink,data);
   if(live)transport.set(level,amount);
   return true;
  }catch{return false;} // A failed music download must never silence the effects.
 }
 function load(){
  const ctx=context();if(!ctx||disposed)return Promise.resolve(false);
  return pending??=acquire(ctx);
 }
 function apply(next:ScoreLevel,value:number,accent=false){
  if(disposed)return;
  level=next;amount=value;
  if(live&&amount>0&&!transport){if(context())void load();return;}
  transport?.set(level,live?amount:0,accent);
 }
 return {
  director,load,
  update(volume:number){
   const frame=director.finish();live=frame.live;
   apply(frame.level,volume,frame.duck);
  },
  preview(next:ScoreLevel,value:number,accent=false){live=true;apply(next,value,accent);},
  volume(value:number){apply(level,value);},
  reset(){director.reset();live=false;transport?.clear();},
  dispose(){disposed=true;live=false;abort.abort();transport?.dispose();transport=undefined;}
 };
}
