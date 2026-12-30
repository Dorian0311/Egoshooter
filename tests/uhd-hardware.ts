import {execFileSync,spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {cpus,freemem} from 'node:os';

function usage(){
 let sum=0,idle=0;
 for(const {times:t} of cpus()){
  sum+=t.user+t.sys+t.irq+t.nice+t.idle;
  idle+=t.idle;
 }
 return {sum,idle};
}

// Kernel-Power entry/resume and the last kernel boot, newest first.
// A wake during the interval also counts, even when entry preceded it.
export function standbyDuring(xml:string,start:number,end:number){
 for(const event of xml.split('</Event>')){
  const id=event.match(/<EventID\b[^>]*>(506|507|12)<\/EventID>/)?.[1];
  const time=Date.parse(event.match(/<TimeCreated\b[^>]*SystemTime=['"]([^'"]+)/)?.[1]??'');
  if(!id||!Number.isFinite(time)||time>end)continue;
  return id==='506'||id==='507'&&time>start;
 }
 return undefined;
}

// AC state is separate from the driver's actual power budget. A previous
// boot's last cable event says nothing about the current session.
export function supplyDuring(xml:string,start:number,end:number){
 let latest:boolean|undefined;
 for(const event of xml.split('</Event>')){
  const id=event.match(/<EventID\b[^>]*>(105|12)<\/EventID>/)?.[1];
  const at=Date.parse(event.match(/<TimeCreated\b[^>]*SystemTime=['"]([^'"]+)/)?.[1]??'');
  if(!id||!Number.isFinite(at)||at>end)continue;
  if(id==='12')return;
  const ac=event.match(/<Data\s+Name=['"]AcOnline['"]>(true|false)<\/Data>/i)?.[1];
  if(!ac)return;
  const current=ac.toLowerCase()==='true';
  if(latest!==undefined&&current!==latest)return 'Wechsel';
  if(at<=start)return current?'Netz':'Akku';
  latest=current;
 }
}

function reportPower(start:number,end:number){
 if(process.platform!=='win32'||!(start<end))return;
 const tool=join(process.env.SystemRoot!,'System32','wevtutil.exe');
 // Only after the last sample, never poll the event log while rendering.
 function events(filter:string){
  const query="*[System[(Provider[@Name='Microsoft-Windows-Kernel-Power'] and ("+filter+")) or (Provider[@Name='Microsoft-Windows-Kernel-General'] and EventID=12)]]";
  try{
   return execFileSync(tool,['qe','System','/q:'+query,'/rd:true','/c:4','/f:xml'],
    {encoding:'utf8',stdio:['ignore','pipe','ignore'],windowsHide:true,timeout:6000});
  }catch{return '';}
 }
 const result=standbyDuring(events('EventID=506 or EventID=507'),start,end);
 console.log('Windows · moderner Standby im Messzeitraum '+(result===undefined?'unbekannt':
  result?'erkannt, für den Spielbetrieb bei aktivem Rechner erneut messen':'nicht erkannt'));
 const source=supplyDuring(events('EventID=105'),start,end);
 console.log('Stromversorgung · '+(source??'unbekannt')+' · '+new Date(start).toISOString()+' bis '+new Date(end).toISOString());
}

// A 4K framebuffer can be bandwidth limited even at a high core clock.
// Capture the memory clock and the enforced budget in the very same poll.
export function gpuSample(line:string){
 const [clock,busy,c,w,cap,thermal,slow,brake,highTemp,vram,memClock,memMax,memBusy,limit,nominal,state]=line.split(',').map(s=>s.trim());
 const read=(s?:string)=>s?Number(s):NaN;
 return {clock:read(clock),busy:read(busy),c:read(c),w:read(w),cap:cap==='Active',thermal:thermal==='Active'||highTemp==='Active',
  slow:slow==='Active',brake:brake==='Active',vram:read(vram),memClock:read(memClock),memMax:read(memMax),memBusy:read(memBusy),
  limit:read(limit),nominal:read(nominal),state:/^P\d+$/.test(state)?state:'?'};
}

// Opt-in, local and read-only. Report hardware samples only from the same
// interval as the 120 frames, excluding page startup and shader preparation.
export function monitorHardware(nvidia:boolean,trace=true){
 let peakTemperature:number|undefined;
 let first=Infinity,lastReport=0;
 const history:{at:number;busy:number;memory:number}[]=[];
 const gpu:(ReturnType<typeof gpuSample>&{at:number})[]=[];
 let last=trace?usage():{sum:0,idle:0};
 const tick=trace?setInterval(()=>{
  const now=usage(),dt=now.sum-last.sum;
  const idle=now.idle-last.idle;
  if(dt>0&&idle>=0&&idle<=dt)history.push({at:Date.now(),busy:100*(1-idle/dt),memory:freemem()/1073741824});
  last=now;
 },500):undefined;
 const smi=join(process.env.SystemRoot!,'System32','nvidia-smi.exe');
 const processor:{at:number;perf:number;limit:number;mhz:number;busy:number}[]=[];
 const german=Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de');
 const counters=german?['% Prozessorleistung','% Leistungslimit','Prozessorfrequenz','Prozessorzeit (%)']:
  ['% Processor Performance','% Performance Limit','Processor Frequency','% Processor Time'];
 const category=german?'Prozessorinformationen':'Processor Information';
 const typeperf=join(process.env.SystemRoot!,'System32','typeperf.exe');
 const cpu=trace&&existsSync(typeperf)?spawn(typeperf,[...counters.map(key=>'\\'+category+'(_Total)\\'+key),'-si','1','-sc','360'],
  {windowsHide:true,stdio:['ignore','pipe','ignore']}):undefined;
 if(cpu){
  cpu.on('error',()=>console.warn('CPU-Takt nicht verfügbar'));
  createInterface({input:cpu.stdout}).on('line',line=>{
   const [,perf,limit,mhz,busy]=line.replaceAll('"','').split(',').map(Number);
   if(mhz>0&&perf>=0&&limit>=0&&busy>=0&&busy<=100)processor.push({at:Date.now(),perf,limit,mhz,busy});
  });
 }
 const fields=['clocks.current.graphics','utilization.gpu','temperature.gpu','power.draw','clocks_event_reasons.sw_power_cap',
  'clocks_event_reasons.sw_thermal_slowdown','clocks_event_reasons.hw_slowdown','clocks_event_reasons.hw_power_brake_slowdown',
  'clocks_event_reasons.hw_thermal_slowdown','memory.used'];
 if(trace)fields.push('clocks.current.memory','clocks.max.memory','utilization.memory','enforced.power.limit','power.default_limit','pstate');
 const probe=nvidia&&existsSync(smi)?spawn(smi,['--query-gpu='+fields.join(','),'--format=csv,noheader,nounits','-lms','500'],
  {windowsHide:true,stdio:['ignore','pipe','ignore']}):undefined;
 if(probe){
  probe.on('error',()=>console.warn('GPU-Sensoren nicht verfügbar'));
  createInterface({input:probe.stdout}).on('line',line=>{
   const sample=gpuSample(line);
   if(Number.isFinite(sample.c)&&sample.c>0)peakTemperature=Math.max(peakTemperature??0,sample.c);
   if(!trace||!Number.isFinite(sample.clock)||!Number.isFinite(sample.busy))return;
   gpu.push({at:Date.now(),...sample});
  });
 }
 function range(values:number[]){
  const valid=values.filter(Number.isFinite);
  return valid.length?Math.round(Math.min(...valid))+'–'+Math.round(Math.max(...valid)):'?';
 }
 return {
  get peakTemperature(){return peakTemperature;},
  report(end:number,duration:number){
   first=Math.min(first,end-duration);lastReport=Math.max(lastReport,end);
   const during=(r:{at:number})=>r.at>end-duration&&r.at<=end;
   const system=history.filter(during),samples=gpu.filter(during),clock=processor.filter(during);
   const reading=(key:'clock'|'busy'|'c'|'w'|'vram'|'memClock'|'memMax'|'memBusy'|'limit'|'nominal')=>range(samples.map(s=>s[key]));
   const flags=(['cap','thermal','slow','brake'] as const).map(key=>key+'='+samples.filter(s=>s[key]).length);
   console.log('CPU gesamt '+range((clock.length?clock:system).map(x=>x.busy))+' %, frei '+range(system.map(x=>x.memory))+' GiB RAM'+
    (clock.length?' · '+range(clock.map(s=>s.mhz))+' MHz Leistung '+range(clock.map(s=>s.perf))+' % Limit '+range(clock.map(s=>s.limit))+' %':'')+
    (samples.length?' · GPU '+reading('busy')+' % '+reading('clock')+' MHz '+reading('c')+' °C '+reading('w')+' W '+
     reading('vram')+' MiB · '+samples.length+' Messpunkte '+flags.join(' '):''));
   if(samples.length)console.log('Speichertakt '+reading('memClock')+' MHz, Maximum '+reading('memMax')+' MHz · Speicheraktivität '+
    reading('memBusy')+' % · GPU-Limit '+reading('limit')+' W, Standard '+reading('nominal')+' W · '+[...new Set(samples.map(s=>s.state))].join('/'));
  },
  stop(){
   clearInterval(tick);for(const child of [cpu,probe])if(child&&child.exitCode===null)child.kill();
   if(trace)reportPower(first,lastReport);
  }
 };
}
