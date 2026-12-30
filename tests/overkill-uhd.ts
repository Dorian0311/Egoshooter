import {createScene} from '../client/scene';
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {createGpuTiming} from '../client/gpuTiming';
import {defaultSettings} from '../client/gameSettings';
import {getWorld,ground,type MapId} from '../shared/world';
import {VERSION,makePlayer,type Snapshot} from '../shared/game';
import {initialInteriors} from '../shared/interiors';
import {createOperation} from '../shared/operations';
import {SHOTGUN_ID} from '../shared/weapons';
import type {BodyPartItem} from '../shared/remains';

// Local, repeatable render workload. No network match or saved preferences.
const cameras:Record<MapId,[number,number,number]>={
 foundry:[-14,0,-Math.PI/2],alpine:[-62,0,-1.3],frontline:[-28,0,-.9],
 cologne:[-25,1.7,-Math.PI/2],storm:[-25,9,-1.18],
};
const query=new URLSearchParams(location.search);
const mapId=query.get('map') as MapId;
if(!Object.hasOwn(cameras,mapId))throw Error('Missing map');
const [x,z,yaw]=cameras[mapId],world=getWorld(mapId);
const canvas=document.querySelector('canvas')!;
const me=makePlayer('review','Test','de',0,world);
Object.assign(me,{x,y:ground(x,z,world),z,yaw,pitch:-.09,heldPart:'review-limb'});
const opponents=Array.from({length:6},(_,i)=>{
 const actor=makePlayer('review-'+i,'Test '+i,'fr',0,world);
 actor.kind='bot';actor.yaw=yaw+Math.PI;
 return actor;
});
const source=opponents[0];
const item:BodyPartItem={
 id:me.heldPart!,corpseId:null,sourceId:'review-source',sourceLife:1,name:source.name,
 uniform:source.uniform,team:source.team,kind:source.kind,part:query.has('leg')?'legL':'armR',
 x,y:me.y,z,yaw,pitch:0,roll:0,vx:0,vy:0,vz:0,spinX:0,spinY:0,spinZ:0,
 state:'held',carrierId:me.id,throwerId:null,spawnedAt:0,
};
const snapshot:Snapshot={
 version:VERSION,mapId,training:true,operation:createOperation(undefined,world,()=>.55),
 npcs:[],pickups:[],projectiles:[],corpses:[],bodyParts:[item],aidTents:[],roomCode:'REVIEW',
 matchId:'review',interiors:initialInteriors(world),phase:'playing',now:0,startsAt:0,endsAt:3600000,
 host:me.id,scores:{de:0,fr:0},players:[me,...opponents],winner:null,events:[],persistence:'practice',
};
const scene=createScene(canvas,()=>{},mapId,'uhd',{...defaultSettings,goreLevel:'Overkill'});
scene.setResolutionScaling(false);
// The production governor times adaptive presets only. Sample the composer
// directly in this isolated page without enabling the resolution governor.
scene.gpuTiming(false);
const timerQuery=createGpuTiming(canvas.getContext('webgl2')!);
const draw=EffectComposer.prototype.render,gpu:number[]=[];
const trace=query.has('profile');
const passes=new Map<string,{timer:ReturnType<typeof createGpuTiming>;samples:number[];calls:number;triangles:number}>();
const submitted=new Map<string,number>();
const counts={shadow:0,world:0};
function instrument(composer:EffectComposer){
 const renderer=composer.renderer;
 // Capture one draw inventory outside the GPU queries.
 const original=renderer.renderBufferDirect;
 renderer.renderBufferDirect=function(...args){
  if(frame===3){
   const [camera,,geometry,material,obj]=args;
   const before=renderer.info.render.triangles;
   original.apply(this,args);
   const delta=renderer.info.render.triangles-before;
   const mode=camera.type==='OrthographicCamera'?'shadow':'world';
   counts[mode]+=delta;
   const key=mode+' '+(obj.name||obj.parent?.name||material.name||material.type)+' '+geometry.type;
   submitted.set(key,(submitted.get(key)??0)+delta);
   return;
  }
  if(frame>3)renderer.renderBufferDirect=original;
  return original.apply(this,args);
 };
 for(const pass of composer.passes){
  if(!pass.enabled)continue;
  const timer=createGpuTiming(renderer.getContext() as WebGL2RenderingContext);
  const bucket={timer,samples:[] as number[],calls:0,triangles:0};
  passes.set(pass.constructor.name,bucket);
  const render=pass.render.bind(pass);
  pass.render=(...args)=>{
   if(!timing||frame%4!==2)return render(...args);
   const prior=timer.state.samples;
   timer.poll();
   if(timer.state.samples>prior&&timer.state.ms!==undefined)bucket.samples.push(timer.state.ms);
   const {calls,triangles}=renderer.info.render;
   timer.begin();
   try{render(...args);}finally{
    timer.end();
    bucket.calls=renderer.info.render.calls-calls;
    bucket.triangles=renderer.info.render.triangles-triangles;
   }
  };
 }
}
let frame=0,timing=false;
EffectComposer.prototype.render=function(dt){
 if(trace&&timing&&passes.size===0)instrument(this);
 if(!timing||frame++%12!==0)return draw.call(this,dt);
 const prior=timerQuery.state.samples;
 timerQuery.poll();
 if(timerQuery.state.samples>prior&&timerQuery.state.ms!==undefined)gpu.push(timerQuery.state.ms);
 timerQuery.begin();
 try{draw.call(this,dt);}finally{timerQuery.end();}
};
let tick=0,hits=0,swings=0,combat=false;
const start=performance.now();
function simulate(){
 const ms=performance.now()-start;
 snapshot.now=ms;snapshot.events=[];
 for(const [i,p] of opponents.entries()){
  const across=(i-2.5)*1.18+Math.sin(ms*.002+i)*.49,ahead=4.3+(i%3)*1.38;
  p.x=x+Math.cos(yaw)*across-Math.sin(yaw)*ahead;
  p.z=z-Math.sin(yaw)*across-Math.cos(yaw)*ahead;
  p.y=ground(p.x,p.z,world);
 }
 if(combat){
  if(tick%30===0){
   me.fireAt=ms+800;swings++;
   snapshot.events.push({type:'part-melee',id:me.id,target:item.id,eventId:'s'+tick,bodyPart:item.part,weapon:6});
  }
  if(tick%4===0){
   const target=opponents[(tick/4)%6];
   hits++;
   snapshot.events.push({type:'hit',eventId:'h'+tick,id:me.id,target:target.id,
    point:[target.x,target.y+1.12,target.z],weapon:SHOTGUN_ID,hitZone:'body'});
  }
  if(tick%9===0){
   const a=opponents[(tick/9)%6];
   snapshot.events.push({type:'shot',id:a.id,eventId:'f'+tick,weapon:2,point:[x,me.y+1.22,z]});
  }
  if(tick%60===17){
   const a=opponents[4];
   snapshot.events.push({type:'explosion',id:me.id,eventId:'e'+tick,point:[a.x,a.y+.28,a.z],radius:3});
  }
  tick++;
 }
 scene.update(snapshot,me.id);
}
simulate();
const timer=setInterval(simulate,1000/30);
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const ready=scene.worldPrepared.then(async()=>{
 const since=performance.now();
 while(!scene.getRenderStats().heldDetail){
  if(performance.now()-since>60000)throw Error('Held model did not load');
  await wait(150);
 }
 await wait(1400);
});
const rounded=(x:number)=>Math.round(x*100)/100;
function describe(samples:number[]){
 const values=samples.slice().sort((a,b)=>a-b);
 const mean=(a:number[])=>a.reduce((n,x)=>n+x,0)/a.length;
 const slow=(fraction:number)=>rounded(1000/mean(values.slice(-Math.ceil(values.length*fraction))));
 const percentile=(q:number)=>rounded(values[Math.ceil(q*values.length)-1]);
 return {frames:values.length,fps:rounded(1000/mean(values)),low1:slow(.01),low01:slow(.001),
  medianMs:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs:percentile(1),
  above16_67:values.filter(t=>t>16.67).length,above20:values.filter(t=>t>20).length};
}
function validate(){
 const stats=scene.getRenderStats();
 if(canvas.width!==3840||canvas.height!==2160||stats.worldWidth!==3840||stats.worldHeight!==2160||
    stats.quality!=='uhd'||stats.scale!==1||!stats.heldDetail||stats.antialias==='temporal'){
  throw Error('Invalid 4K run '+JSON.stringify(stats));
 }
 return stats;
}
async function run(seconds:number){
 await ready;
 if(frame){timerQuery.reset();gpu.length=0;frame=0;}
 combat=true;
 await wait(5000);
 const initial=validate();
 scene.profileFrames(3600);
 const from=performance.now(),initialHits=hits,initialSwings=swings;
 let checkpoint=from;
 const samples:number[]=[],cpu:number[]=[],submit:number[]=[];
 timing=true;
 let peak=0;
 // Drain the engine's own frame log, not a second animation-frame counter.
 // No discarded long frames and no screenshot readbacks inside this interval.
 while(checkpoint-from<seconds*1000){
  await wait(1000);
  const stats=validate();
  peak=Math.max(peak,stats.particles);
  for(const f of scene.frameProfile()){
   samples.push(f.frameMs);cpu.push(f.cpuMs);
   submit.push(f.renderMs);
  }
  scene.profileFrames(3600);
  checkpoint=performance.now();
 }
 timing=false;scene.profileFrames(0);
 if(!samples.length||!peak||initialHits===hits||initialSwings===swings)throw Error('No active workload');
 return {mapId,part:item.part,quality:initial.quality,level:'Overkill',width:initial.worldWidth,height:initial.worldHeight,
  cache:[initial.shadowCache,validate().shadowCache],
  ...(trace?{counts,top:Array.from(submitted).sort((a,b)=>b[1]-a[1]).slice(0,8),passes:Object.fromEntries(Array.from(passes,([name,b])=>[name,
   {median:b.samples.length?describe(b.samples).medianMs:null,calls:b.calls,triangles:b.triangles}]))}:{}),
  times:{frameMs:samples.map(rounded),cpuMs:cpu.map(rounded),submitMs:submit.map(rounded),gpuSmoothedMs:gpu.map(rounded)},
  aa:initial.antialias,seconds:rounded((checkpoint-from)/1000),hits:hits-initialHits,swings:swings-initialSwings,
  peakParticles:peak,...describe(samples),cpuP95:describe(cpu).p95Ms,submitP95:describe(submit).p95Ms,
  gpuSamples:gpu.length,gpuSmoothedMedianMs:gpu.length?describe(gpu).medianMs:null};
}
// Capture during presentation, before WebGL clears its non-preserved buffer.
// The encoder runs offline. Keep the actual time of each submitted frame.
const videoFrames:string[]=[];
async function record(){
 await ready;
 validate();combat=true;
 return new Promise<number[]>((resolve,reject)=>{
  const times:number[]=[];
  scene.capture(()=>{
   const stamp=performance.now();
   if(times.length&&stamp-times[times.length-1]<1000/24)return;
   try{
    videoFrames.push(canvas.toDataURL('image/jpeg',.95).split(',')[1]);
    times.push(stamp);
   }catch(error){scene.capture();reject(error);return;}
   if(stamp-times[0]>=5300){
    scene.capture();combat=false;scene.setEnabled(false);resolve(times);
   }
  });
 });
}
Object.assign(window,{overkill:{ready,run,record,takeFrame:()=>videoFrames.shift(),stats:()=>scene.getRenderStats()}});
window.addEventListener('pagehide',()=>{
 clearInterval(timer);EffectComposer.prototype.render=draw;timerQuery.dispose();
 for(const pass of passes.values())pass.timer.dispose();
 scene.dispose();
});
