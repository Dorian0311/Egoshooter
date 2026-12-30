import * as T from 'three';
import {SHOTGUN_ID,weapons} from '../shared/weapons';
import {gunProfiles,isGunVoice,reloadCues,weaponAudioDuration,weaponAudioUrl,weaponClip,weaponVoices,type WeaponClip} from './weaponAudio';
import {TAKEDOWN_CUT,type Takedown} from '../shared/takedown';
import type {World} from '../shared/world';
import {insideBuilding} from '../shared/interiors';
import {designSound,type SoundName,type FootMaterial} from './battleSoundDesign';
import type {ImpactRequest,ImpactResult} from './impactAudio.worker';

type Surface='footstep'|'metal'|'wood'|'stone'|'glass';
type Position={x:number;y:number;z:number};
type Voice={source:AudioBufferSourceNode;stop:()=>void};
type Engine={source:AudioBufferSourceNode;gain:GainNode;filter:BiquadFilterNode;pan:PannerNode};
export type StepState=Position&{distance:number;grounded:boolean;life?:number};

// Follow server time, so interruptions, pause and late joins cannot
// schedule the rest of the action after the participants have separated.
const knifeCues=[
 {at:110,name:'blade-draw',gain:.21,pitch:1,height:1.04},
 {at:536,name:'cloth-grip',gain:.23,pitch:.93,height:1.42},
 {at:TAKEDOWN_CUT-186,name:'swing',gain:.24,pitch:1.06,height:1.51},
 {at:TAKEDOWN_CUT+601,name:'body',gain:.41,pitch:.83,height:.18},
 {at:2340,name:'blade-draw',gain:.105,pitch:.77,height:.97},
] as const;
export function takedownCue(action:Pick<Takedown,'started'|'cut'>,previous:number,now:number){
 const elapsed=now-action.started;
 if(now<=previous)return;
 for(const cue of knifeCues){
  if(elapsed<cue.at)return;
  if(elapsed-cue.at<=130&&previous<action.started+cue.at&&(cue.at<TAKEDOWN_CUT||action.cut))return cue;
 }
}

export function footstepMaterial(world:World,p:Position):FootMaterial{
 const support=world.boxes.find(b=>Math.abs(p.x-b.x)<=b.w/2&&Math.abs(p.z-b.z)<=b.d/2&&Math.abs(p.y-(b.y+b.h/2))<.32);
 if(support&&['truck','container','fence','metal','steel','railing'].includes(support.kind??''))return 'metal';
 if(support?.kind==='stair'||support?.kind==='floor'&&insideBuilding(world,p.x,p.z)>=0)return 'wood';
 if(insideBuilding(world,p.x,p.z)>=0||support)return 'stone';
 return world.id==='cologne'||world.id==='frontline'&&Math.abs(Math.abs(p.z)-12)>2.4?'stone':'earth';
}

/** Distance-based cadence ignores walls, jumps, teleports and respawns. */
export function advanceFootstep(previous:StepState|undefined,p:Position&{grounded:boolean;hp:number;crouching:boolean;sprinting:boolean;life?:number},eligible=true){
 const travel=previous?Math.hypot(p.x-previous.x,p.z-previous.z):0;
 const reset=!previous||!eligible||!p.hp||p.life!==previous.life||!p.grounded||!previous.grounded||travel>3||Math.abs(p.y-previous.y)>1;
 let distance=reset?0:previous.distance+travel;
 const stride=p.crouching?.95:p.sprinting?1.85:1.45,step=distance>=stride;
 if(step)distance%=stride;
 return {state:{x:p.x,y:p.y,z:p.z,distance,grounded:p.grounded,life:p.life},step};
}

export function weaponSound(weapon:number,name=''):SoundName{
 if(weaponVoices[weapon])return weaponVoices[weapon];
 if(/pistol|p38|luger|colt|revolver|m1911|tt.?33|webley/i.test(name))return 'pistol';
 if(/maschinenpistole|\bmp\s?\d|thompson|sten|ppsh|pps.?43|grease|beretta|\bm3\b/i.test(name))return 'smg';
 if(/sturm|g36|stg|fg\s?42|automatic|\bbar\b|bren|\bmg\s?\d/i.test(name))return 'g36';
 return 'rifle';
}

export function createBattleAudio(context:()=>AudioContext|null,output:()=>AudioNode|null,camera:T.Camera){
 const buffers=new Map<string,AudioBuffer>(),voices=new Set<Voice>(),engines=new Map<string,Engine>();
 const sequences=new Map<SoundName|WeaponClip,number>();let disposed=false,mix:DynamicsCompressorNode|undefined,limiter:WaveShaperNode|undefined,mixSink:AudioNode|null=null;
 const controller=new AbortController();
 let recording:Promise<ArrayBuffer|undefined>|undefined,bank:AudioBuffer|undefined;
 function preload(){
  if(disposed||bank)return;
  recording??=fetch(weaponAudioUrl,{signal:controller.signal}).then(response=>response.ok?response.arrayBuffer():undefined).catch(()=>undefined);
  return recording;
 }
 async function decodeWeapons(audio:AudioContext){
  try{
   const bytes=await preload();if(!bytes||disposed)return;
   const decoded=await audio.decodeAudioData(bytes);
   if(!disposed&&context()===audio&&decoded.numberOfChannels===1&&Math.abs(decoded.duration-weaponAudioDuration)<.0001)bank=decoded;
  }catch{ /* The procedural voices remain playable on a network or codec failure. */ }
 }
 let warmup:Promise<void>|undefined;
 let cancelImpactWorker:(()=>void)|undefined;
 let reloadVoices:Voice[]=[];
 let shoreline:{source:AudioBufferSourceNode;gain:GainNode;filter:BiquadFilterNode}|undefined;
 function stopShoreline(){
  if(!shoreline)return;
  shoreline.source.stop();shoreline.source.disconnect();shoreline.gain.disconnect();shoreline.filter.disconnect();shoreline=undefined;
 }
 const direction=new T.Vector3(),position=new T.Vector3(),up=new T.Vector3(),rotation=new T.Quaternion();
 function sink(){const audio=context(),target=output();if(!audio||!target||disposed)return;
  if(!mix){mix=audio.createDynamicsCompressor();mix.threshold.value=-13;mix.knee.value=8;mix.ratio.value=8;mix.attack.value=.003;mix.release.value=.16;
   limiter=audio.createWaveShaper();const curve=new Float32Array(4097);
   for(let i=0;i<curve.length;i++){const x=i/2048-1,a=Math.abs(x);curve[i]=Math.sign(x)*(a<=.65?a:.65+.33*Math.tanh((a-.65)/.33));}
   limiter.curve=curve;mix.connect(limiter);
  }
  if(target!==mixSink){limiter!.disconnect();limiter!.connect(target);mixSink=target;}return mix;
 }
 function buffer(name:SoundName,variant:number){const audio=context();if(!audio)return;const key=`${name}:${variant}`;let cached=buffers.get(key);
  if(!cached){const data=designSound(name,audio.sampleRate,variant);cached=audio.createBuffer(1,data.length,audio.sampleRate);cached.getChannelData(0).set(data);buffers.set(key,cached);}return cached;
 }
 async function warmImpactSounds(audio:AudioContext){
  const request:ImpactRequest={sampleRate:audio.sampleRate,names:['glass','flesh','body','stone','cloth-grip','blade-release','step-stone','step-earth','sever','rc-warning','haul','signal-bell','rail-brake']};
  if(typeof Worker!=='undefined'){
   const complete=await new Promise<boolean>(resolve=>{
    let worker:Worker;
    try{worker=new Worker(new URL('./impactAudio.worker.ts',import.meta.url),{type:'module'});}
    catch{resolve(false);return;}
    function finish(ok:boolean){
     worker.onmessage=null;worker.onerror=null;worker.onmessageerror=null;
     worker.terminate();cancelImpactWorker=undefined;resolve(ok);
    }
    cancelImpactWorker=()=>finish(true);
    worker.onerror=()=>finish(false);
    worker.onmessageerror=()=>finish(false);
    worker.onmessage=({data}:MessageEvent<ImpactResult>)=>{
     if(!data){finish(true);return;}
     const key=`${data.name}:${data.variant}`;
     if(buffers.has(key))return; // An early impact already prepared its own sample.
     const prepared=audio.createBuffer(1,data.samples.length,audio.sampleRate);
     prepared.getChannelData(0).set(data.samples);buffers.set(key,prepared);
    };
    try{worker.postMessage(request);}catch{finish(false);}
   });
   if(complete||disposed)return;
  }
  for(let variant=0;variant<4;variant++)for(const name of request.names){
   await new Promise<void>(resolve=>setTimeout(resolve,0));
   if(disposed)return;
   buffer(name,variant);
  }
 }
 function panner(point:Position){const audio=context()!,pan=audio.createPanner();pan.panningModel='equalpower';pan.distanceModel='inverse';pan.refDistance=3;pan.maxDistance=110;pan.rolloffFactor=1.25;pan.positionX.value=point.x;pan.positionY.value=point.y;pan.positionZ.value=point.z;return pan;}
 function play(name:SoundName|WeaponClip,point:Position|undefined,volume:number,rate=1,muffled=false,delay=0,echo=false):Voice|undefined{
  const audio=context(),target=sink();if(!audio||audio.state!=='running'||!target||disposed||volume<=0)return;
  if(point&&camera.position.distanceToSquared(position.copy(point))>110*110)return;
  if(voices.size>=64){if(point)return;voices.values().next().value?.stop();}
  const sequence=sequences.get(name)??0;sequences.set(name,sequence+1);
  const source=audio.createBufferSource(),gain=audio.createGain(),filter=audio.createBiquadFilter(),nodes:AudioNode[]=[source,gain,filter];
  const clip=weaponClip(name);
  source.buffer=bank&&clip?bank:buffer(clip?.fallback??name as SoundName,sequence%4)??null;if(!source.buffer)return;
  source.playbackRate.value=rate*(1+((sequence*7%11)-5)*(bank&&clip ? .003 : .005));filter.type='lowpass';filter.frequency.value=muffled?1050:18000;
  gain.gain.value=volume*(muffled?.38:1);source.connect(filter).connect(gain);
  let tail:AudioNode=gain;if(point){const pan=panner(point);nodes.push(pan);gain.connect(pan);tail=pan;}tail.connect(target);
  if(echo){const reflection=audio.createDelay(.2),level=audio.createGain();reflection.delayTime.value=.078;level.gain.value=.12;nodes.push(reflection,level);tail.connect(reflection).connect(level).connect(target);}
  let stopped=false;
  const voice:Voice={source,stop(){if(stopped)return;stopped=true;source.stop();for(const node of nodes)node.disconnect();voices.delete(voice);}};
  voices.add(voice);source.onended=()=>{stopped=true;for(const node of nodes)node.disconnect();voices.delete(voice);};
  if(bank&&clip)source.start(audio.currentTime+delay,clip.start+sequence%clip.takes*clip.length,clip.length);
  else source.start(audio.currentTime+delay);
  return voice;
 }
 function effect(name:SoundName,point:Position|undefined,volume:number,rate=1,muffled=false){return !!play(name,point,volume,rate,muffled);}
 function cancelReload(){for(const voice of reloadVoices)voice.stop();reloadVoices=[];}
 function stopEngine(id:string){const engine=engines.get(id);if(!engine)return;engine.source.stop();engine.source.disconnect();engine.gain.disconnect();engine.filter.disconnect();engine.pan.disconnect();engines.delete(id);}
 return {
  preload,
  musicInput:sink,
  async load(){
   const audio=context();if(disposed||!audio)return;
   warmup??=Promise.all([decodeWeapons(audio),warmImpactSounds(audio)]).then(()=>{});
   await warmup;
  },
  sample(surface:Surface,point:T.Vector3|undefined,volume:number,rate=1){return effect(surface==='footstep'?'step-stone':surface,point,volume,rate);},
  effect,
  shot(weapon:number,point:T.Vector3|undefined,volume:number,muffled:boolean,name='',indoors=false,salvo=false){
   const voice=weaponSound(weapon,name);
   const gain=isGunVoice(voice)?gunProfiles[voice].gain:weapon===4?.28:.6;
   if(salvo&&weapon===SHOTGUN_ID){
    play(voice,point,volume*gain*.88,.992,muffled,0,indoors);
    play(voice,point,volume*gain*.65,.84,muffled,.013,indoors);
   }else play(voice,point,volume*gain,1,muffled,0,indoors);
  },
  footstep(material:FootMaterial,point:T.Vector3|undefined,volume:number,sprinting=false,crouching=false,muffled=false,covered=false){play(`step-${material}`,point,volume*(crouching?.35:sprinting?1:.7),sprinting?1.06:crouching?.9:1,muffled,0,covered);},
  coastalAmbience(level:number,shelter:number){
   const audio=context(),target=sink();if(!audio||audio.state!=='running'||!target||!shoreline&&level<=0)return;
   if(!shoreline){
    const source=audio.createBufferSource(),gain=audio.createGain(),filter=audio.createBiquadFilter();
    source.buffer=buffer('surf',0)??null;source.loop=true;gain.gain.value=0;
    filter.type='lowpass';source.connect(filter).connect(gain).connect(target);source.start();
    shoreline={source,gain,filter};
   }
   shoreline.gain.gain.setTargetAtTime(level*(1-shelter*.72),audio.currentTime,.28);
   shoreline.filter.frequency.setTargetAtTime(2100-shelter*1650,audio.currentTime,.28);
  },
  reload(weapon:number,remaining:number,volume:number,ammo=0){
   cancelReload();
   const duration=(weapons[weapon]?.reload??0)/1000,elapsed=Math.max(0,duration-remaining);
   for(const [at,key,gain,rate,lead=0] of reloadCues(weaponSound(weapon),ammo)){
    const delay=duration*at-elapsed-lead;if(delay<-.035)continue;
    const voice=play(key,undefined,volume*gain,rate,false,Math.max(0,delay));
    if(voice)reloadVoices.push(voice);
   }
  },
  cancelReload,
  engines(actors:{id:string;point:T.Vector3;active:boolean;muffled:boolean;carSpeed?:number;haulSpeed?:number}[],volume:number){
   const audio=context(),target=sink();if(!audio||audio.state!=='running'||!target)return;
   const present=new Set<string>();
   for(const actor of actors){if(volume<=0||camera.position.distanceToSquared(actor.point)>45*45)continue;present.add(actor.id);let engine=engines.get(actor.id);
    const car=actor.carSpeed!==undefined,haul=actor.haulSpeed!==undefined;
    const load=Math.min(1,haul?Math.abs(actor.haulSpeed!)/3.3:Math.abs(actor.carSpeed??0)/5.5);
    if(engine&&!haul&&bank&&engine.source.buffer!==bank){stopEngine(actor.id);engine=undefined;}
    if(!engine){
     const key=haul?'haul':car?'rc-engine':'saw',clip=!haul&&bank&&weaponClip(key);
     const source=audio.createBufferSource(),gain=audio.createGain(),filter=audio.createBiquadFilter(),pan=panner(actor.point);
     source.buffer=(haul?buffer('haul',0):bank??buffer(key,0))??null;
     if(!source.buffer)continue;
     source.loop=true;gain.gain.value=0;
     if(clip){source.loopStart=clip.start;source.loopEnd=clip.start+clip.length;}
     source.connect(filter).connect(gain).connect(pan).connect(target);source.start(0,source.loopStart);
     engine={source,gain,filter,pan};engines.set(actor.id,engine);
    }
    engine.source.playbackRate.setTargetAtTime(haul?.71+load*.7:car?.95+load*1.65:actor.active?1.9:.85,audio.currentTime,.08);
    engine.gain.gain.setTargetAtTime(volume*(haul?.015+load*.168:car?.035+load*.07:actor.active?.23:.065)*(actor.muffled?.35:1),audio.currentTime,.06);
    engine.filter.frequency.setTargetAtTime(actor.muffled?650:haul?560+load*1450:car?2100+load*1800:actor.active?6500:2200,audio.currentTime,.06);
    engine.pan.positionX.value=actor.point.x;engine.pan.positionY.value=actor.point.y;engine.pan.positionZ.value=actor.point.z;
   }
   for(const id of engines.keys())if(!present.has(id))stopEngine(id);
  },
  listener(){const audio=context();if(!audio||disposed)return;camera.getWorldPosition(position);camera.getWorldDirection(direction);camera.getWorldQuaternion(rotation);up.set(0,1,0).applyQuaternion(rotation);const listener=audio.listener;
   listener.positionX.value=position.x;listener.positionY.value=position.y;listener.positionZ.value=position.z;listener.forwardX.value=direction.x;listener.forwardY.value=direction.y;listener.forwardZ.value=direction.z;listener.upX.value=up.x;listener.upY.value=up.y;listener.upZ.value=up.z;
  },
  clear(){stopShoreline();cancelReload();for(const voice of [...voices])voice.stop();for(const id of engines.keys())stopEngine(id);},
  dispose(){this.clear();disposed=true;controller.abort();recording=undefined;bank=undefined;cancelImpactWorker?.();buffers.clear();mix?.disconnect();limiter?.disconnect();mix=undefined;limiter=undefined;mixSink=null;},
 };
}
