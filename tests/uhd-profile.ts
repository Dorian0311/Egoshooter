import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {createGpuTiming} from '../client/gpuTiming';
import type {createScene} from '../client/scene';

// Optional measurements for the local preview. Only one timer is active per
// frame and its result is read several frames later, without a GPU fence.
export function previewMeter(diagnose=true,trace=false,stepped=false){
 const readout=document.createElement('pre');
 readout.setAttribute('aria-label','4K-Profil');
 readout.style.cssText='position:absolute;top:82px;left:16px;padding:10px;color:#fff;background:#101916dd;pointer-events:none';
 document.body.appendChild(readout);
 const original=EffectComposer.prototype.render;
 let engine:ReturnType<typeof createScene>|undefined;
 let frame=0,device='',started=Infinity;
 const costs=new Map<string,number>(),visits=new Map<string,number>();
 let measuredFrames=0;
 // Network-style updates run between two render callbacks. Attribute
 // them separately from the draw and from the synthetic server tick.
 let origin=-1,at=0;
 const packets:{at:number;simulation:number;apply:number}[]=[];
 const programs:string[]=[];
 function actionReport(){
  const slowest=(key:'simulation'|'apply')=>packets.slice().sort((a,b)=>b[key]-a[key]).slice(0,4)
   .map(row=>row.at+'+'+row[key].toFixed(2)).join(' ');
  const draws=[...slow].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([name,value])=>name+' '+value.toFixed(1)).join(', ');
  return ['Aufbereitung '+slowest('simulation'),'Übernahme '+slowest('apply'),
   ...(programs.length?['Neue Programme '+programs.slice(0,18).join(', ')]:[]),
   ...(stepped?['Langsame Draws '+draws]:[])].join(' · ');
 }
 let total:ReturnType<typeof createGpuTiming>|undefined;
 function cost(key:string,dt:number){
  costs.set(key,(costs.get(key)??0)+dt);
  visits.set(key,(visits.get(key)??0)+1);
 }
 const timers=new Map<string,ReturnType<typeof createGpuTiming>>();
 const cpu=new Map<string,number>();
 const slow=new Map<string,number>();
 const measured=new WeakSet<EffectComposer>();
 function install(composer:EffectComposer){
  const renderer=composer.renderer,gl=renderer.getContext() as WebGL2RenderingContext;
  const info=gl.getExtension('WEBGL_debug_renderer_info');
  device=String(gl.getParameter(info?info.UNMASKED_RENDERER_WEBGL:gl.RENDERER));
  measured.add(composer);
  if(trace&&!diagnose)total=createGpuTiming(gl);
  if(!diagnose)return;

  const draw=renderer.renderBufferDirect.bind(renderer);
  renderer.renderBufferDirect=(...args)=>{
   const beforeCount=renderer.info.programs?.length??0;
   const before=performance.now();
   draw(...args);
   const duration=performance.now()-before;
   if(before<started)return;
   const [, ,geometry,material,object]=args;
   cost(material.type,duration);
   const added=(renderer.info.programs?.length??0)-beforeCount;
   if(duration<1&&added<=0)return;
   const label=[material.type,object.name||object.parent?.name||object.type,geometry.id].join('/');
   if(added>0&&programs.length<18){
    const parents:string[]=[];
    for(let n=object.parent;n;n=n.parent)if(n.name)parents.push(n.name);
    programs.push(at+' '+label+' +'+added+' '+[material.name,...parents].filter(Boolean).join('/'));
   }
   if(duration<1)return;
   slow.set(label,(slow.get(label)??0)+duration);
  };
  const stages=composer.passes.filter(p=>p.enabled);
  const world=(stages[0] as import('../client/worldRenderPass').WorldRenderPass).scene;
  const updateWorld=world.updateMatrixWorld.bind(world);
  world.updateMatrixWorld=force=>{
   const before=performance.now();
   updateWorld(force);
   if(before>=started){cost('Transforms',performance.now()-before);measuredFrames++;}
  };
  const measure=(name:string,slot:number)=>{
   const timer=createGpuTiming(gl);
   timers.set(name,timer);
   return (fn:()=>void)=>{
    const start=performance.now();
    if(start<started){fn();return;}
    const record=()=>cpu.set(name,(cpu.get(name)??0)*.95+(performance.now()-start)*.05);
    if(frame%(stages.length+1)!==slot){fn();record();return;}
    timer.poll();timer.begin();
    try{fn();}finally{timer.end();record();}
   };
  };
  const shadows=measure('Shadow',0),shadow=renderer.shadowMap.render.bind(renderer.shadowMap);
  renderer.shadowMap.render=(...args)=>renderer.shadowMap.needsUpdate?shadows(()=>shadow(...args)):shadow(...args);
  stages.forEach((stage,i)=>{
   const wrap=measure(stage.constructor.name+' '+i,i+1),render=stage.render.bind(stage);
   stage.render=(...args)=>wrap(()=>render(...args));
  });
 }
 EffectComposer.prototype.render=function(dt){
  if(!measured.has(this))install(this);
  frame++;
  if(!total||frame%4!==0){original.call(this,dt);return;}
  total.poll();total.begin();
  try{original.call(this,dt);}finally{total.end();}
 };
 return {
  begin(scene:ReturnType<typeof createScene>){
   engine=scene;engine.gpuTiming(false);
   started=Infinity;
   void scene.worldPrepared.then(()=>{
    if(engine!==scene)return;
    started=performance.now()+(stepped?0:2000);
    scene.profileFrames(1600);
   });
  },
  packet(now:number,before:number,received:number){
   if(!diagnose)return;
   if(origin<0)origin=now;
   at=Math.round(now-origin);
   if(before>=started)packets.push({at,simulation:received-before,apply:performance.now()-received});
  },
  still(){
   if(!stepped||!engine)return;
   const frames=engine.frameProfile(),first=frames[0],last=frames.at(-1);
   const draws=frames.slice().sort((a,b)=>b.cpuMs-a.cpuMs).slice(0,6).map(f=>
    [packets[frames.indexOf(f)-1]?.at??0,f.cpuMs.toFixed(1),f.actorMs.toFixed(1),f.renderMs.toFixed(1)].join('/'));
   console.info('UHD_STEPS '+JSON.stringify({frames:frames.length,programs:[first?.programs,last?.programs],
    draws:draws.join(' '),actions:actionReport()}));
  },
  report(){
   if(stepped)return;
   if(!engine)return;
   const frames=engine.frameProfile().slice(-120);
   if(frames.length<120||performance.now()<started)return;
   const line=(key:'cpuMs'|'actorMs'|'renderMs'|'frameMs')=>{
    const seq=frames.map(f=>f[key]).sort((a,b)=>a-b);
    return key+' '+[.5,.95,.99].map(q=>seq[Math.floor(seq.length*q)].toFixed(2)).join(' / ');
   };
   const stats=engine.getRenderStats();
   const gpu=[...timers].map(([key,t])=>key+' '+(t.state.ms?.toFixed(2)??'–')+'/'+cpu.get(key)?.toFixed(2)).join('   ');
   const actions=diagnose&&packets.length?actionReport():undefined;
   const waits=[...slow].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([name,value])=>name+' '+Math.round(value)+' ms');
   slow.clear();
   readout.textContent=[device,stats.quality+' · '+stats.worldWidth+'×'+stats.worldHeight+' · '+stats.antialias+' · '+stats.triangles+' Dreiecke · '+stats.calls+' Draws',
    'P50 / P95 / P99 in ms',line('frameMs'),line('actorMs'),line('renderMs'),line('cpuMs'),
    frames.filter(f=>f.frameMs>17).length+' von '+frames.length+' Frames über 17 ms',
    ...(diagnose?[timers.values().next().value?.state.supported?'GPU/CPU '+gpu:'GPU-Zeit nicht verfügbar',...waits]:[])].join('\n');
   const mean=frames.reduce((sum,f)=>sum+f.frameMs,0)/frames.length;
   const canvas=document.querySelector('canvas')!;
   const native=stats.quality==='uhd'&&canvas.width===3840&&canvas.height===2160&&stats.worldWidth===3840&&stats.worldHeight===2160
    &&frames.every(f=>!f.resized&&f.shadowUpdated&&f.triangles>0);
   const times=frames.map(f=>+f.frameMs.toFixed(2));
   const send=(cpu?:string)=>console.info('UHD_REPORT '+JSON.stringify({fps:+(1000/mean).toFixed(2),summary:readout.textContent,native,times,cpu,actions,
    end:Date.now(),gpuMs:total?.state.ms,programs:[frames[0].programs,frames.at(-1)!.programs]}));
   send(!diagnose||!measuredFrames?undefined:[...costs].sort((a,b)=>b[1]-a[1]).slice(0,14).map(([key,ms])=>key+' '+(ms/measuredFrames).toFixed(2)+'ms/'+Math.round(visits.get(key)!/measuredFrames)).join(' '));
   costs.clear();visits.clear();measuredFrames=0;
   packets.length=programs.length=0;
   engine.profileFrames(360);
  },
  reset(){
   total?.dispose();total=undefined;
   started=Infinity;costs.clear();visits.clear();measuredFrames=0;
   packets.length=programs.length=0;origin=-1;at=0;
   for(const t of timers.values())t.dispose();
   timers.clear();cpu.clear();slow.clear();engine=undefined;readout.textContent='';
  },
 };
}
