// Windows player and standalone GPU throughput test. No global graphics
// policy changes. A private profile keeps the selected GPU process separate
// from other browser windows, including an already running game preview.
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'vite';
import {monitorHardware} from './uhd-hardware';
import {isTimeTravel,supportsCloseCombat} from '../shared/combatMaps';
import {getWorld,validMap} from '../shared/world';

const probe=process.argv.includes('--benchmark');
const host='127.0.0.1';
const local='http://'+host+':5173/';
type Adapter={name:string;high:number;low:number;videoMiB:number};

function video(){
 const command="$ErrorActionPreference='Stop'; Add-Type -Path './scripts/DisplayAdapters.cs'; ConvertTo-Json -Compress -InputObject @([DisplayAdapters]::Hardware())";
 const executable=join(process.env.SystemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const adapters:Adapter[]=JSON.parse(execFileSync(executable,['-NoProfile','-NonInteractive','-Command',command],
  {encoding:'utf8',windowsHide:true,timeout:30000}));
 const adapter=adapters.sort((a,b)=>b.videoMiB-a.videoMiB)[0];
 if(!adapter||!Number.isInteger(adapter.high)||!Number.isInteger(adapter.low))throw Error('Kein DXGI-Grafikadapter gefunden.');
 return adapter;
}

function browser(){
 const dirs=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA];
 for(const binary of ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']){
  for(const dir of dirs)if(dir&&existsSync(join(dir,binary)))return join(dir,binary);
 }
 throw Error('Für den 4K-Start wird Chrome oder Edge benötigt.');
}

async function startLocal(){
 async function ready(){
  try{
   const r=await fetch(local,{signal:AbortSignal.timeout(6000),redirect:'error'});
   return r.ok&&/src="\/client\/main\.tsx(?:\?t=\d+)?"/.test(await r.text());
  }catch{return false;}
 }
 if(await ready())return;
 const server=spawn(process.execPath,['--import','tsx','tests/preview.ts'],{stdio:'inherit'});
 try{
  for(let i=0;i<260;i++){
   await delay(500);
   if(server.exitCode!==null)break;
   if(await ready())return;
  }
  throw Error('Lokaler Spielserver konnte nicht starten. Bitte Port 5173 und 2580 prüfen.');
 }catch(error){server.kill();throw error;}
}

async function benchmark(exe:string,options:string[],gpu:Adapter){
 // Isolated Vite instance without hot reload or a game server. The test
 // scene itself reports real frame samples; no remote debugging or input.
 // Vite interprets 0 as its default port. Keep 5173 and the preview's
 // dependency cache available while an isolated benchmark is warming up.
 const vite=await createServer({server:{host,port:5193,strictPort:false,hmr:false,open:false},
  cacheDir:'node_modules/.vite-uhd',logLevel:'error'});
 try{
  await vite.listen();
  const binding=vite.httpServer?.address();
  if(!binding||typeof binding==='string')throw Error('Kein lokaler Messport.');
  const laptop=process.argv.includes('--laptop');
  const trace=process.argv.includes('--trace');
  const cadence=process.argv.includes('--cadence');
  const combat=process.argv.includes('--combat');
  const map=process.argv.find(arg=>arg.startsWith('--map='))?.slice(6)??'foundry';
  if(!validMap(map))throw Error('Unbekannte Testkarte.');
  const still=process.argv.find(arg=>arg.startsWith('--frame='));
  const capture=still?.match(/^--frame=(portrait|stride|takedown|abdomen|limb|leg|shotgun|reload|combat|strike|salvo|freight),(\d{1,4})(,us-field)?$/);
  if(still&&(!capture||combat||cadence))throw Error('Einzelbild separat aufrufen, z. B. --benchmark --frame=takedown,1375');
  if(combat&&cadence)throw Error('Kampf- und Leerlauftest bitte einzeln starten.');
  if((combat||still)&&!supportsCloseCombat(map)&&capture?.[1]!=='strike'&&capture?.[1]!=='freight')throw Error('Dieser Test ist auf Küstenwacht nicht verfügbar.');
  if(capture&&map!=='foundry'&&(capture[1]==='stride'||capture[1]==='portrait'))
   throw Error('Porträt und Laufstudie sind für die Gießerei eingerichtet.');
  if(capture?.[3]&&map==='alpine')throw Error('Für die Alpen die reguläre Gebirgsuniform verwenden.');
  if(!cadence)console.log('Testkarte · '+getWorld(map).name);
  if(combat)console.log('Kampfszene · 8 Figuren · Außenkamera, Schrotflinte, Arm- und Beintreffer');
  const limit=process.argv.find(arg=>arg.startsWith('--stop-at='))?.split('=')[1];
  const stopAt=limit===undefined?undefined:Number(limit);
  if(stopAt!==undefined&&(!Number.isFinite(stopAt)||stopAt<=0||!/NVIDIA/i.test(gpu.name)))
   throw Error('Für --stop-at wird ein positiver °C-Wert und eine NVIDIA-GPU benötigt.');
  // Two minutes even at the 60 Hz target. Include the whole heated portion
  // of the run and keep counting late frames through the last sample.
  const soak=process.argv.includes('--soak');
  const frames=cadence?360:soak?7200:process.argv.includes('--long')?1440:360;
  const origin='http://'+host+':'+binding.port;
  const preview=origin+'/tests/graphics-preview.html?view='+(map==='cologne'?'street':map)+'&quality=uhd'+(process.argv.includes('--haul')?'&haul=1':'');
  const route=isTimeTravel(map)?'period':'turn';
  const steps=capture&&process.argv.includes('--diagnose');
  const url=capture?preview+'&still=1&report=frame&focus='+capture[1]+'&at='+capture[2]+(capture[3]?'&uniform=us-field':'')+(steps?'&steps=1':''):
   cadence?origin+'/tests/uhd-cadence.html':preview+'&crowd=1&route='+route+'&gpu=1'
   +(combat?'&focus=combat':'')+'&viewport='+(laptop?'laptop':'desktop')+(process.argv.includes('--diagnose')?'':'&timing=0')+(trace?'&trace=1':'');
  const screen=laptop?'1920,1167':'3840,2247';
  const client=spawn(exe,[...options,'--headless=new','--enable-gpu','--enable-logging=stderr',
   '--window-size='+screen,'--force-device-scale-factor=1',url],{windowsHide:true,stdio:['ignore','ignore','pipe']});
  const times:number[]=[];
  const sensors=trace||stopAt!==undefined?monitorHardware(/NVIDIA/i.test(gpu.name),trace):undefined;
  function temperatureError(){
   const peak=sensors?.peakTemperature;
   if(stopAt!==undefined&&peak!==undefined&&peak>=stopAt)
    return Error('Messung bei '+peak+' °C nach '+times.length+' ausgewerteten Bildern abgebrochen.');
  }
  try{
   await new Promise<void>((resolve,reject)=>{
    const timeout=capture?240000+Math.min(6200,Number(capture[2]))*60:180000+frames*110;
    const timer=setTimeout(()=>reject(Error('Zeitlimit bei der GPU-Messung')),timeout);
    if(stopAt!==undefined){
     const guard=setInterval(()=>{
      const error=temperatureError();if(error)reject(error);
     },500);
     client.once('exit',()=>clearInterval(guard));
     guard.unref();
    }
    const lines=createInterface({input:client.stderr});
    let encoded='';
    lines.on('line',line=>{
     if(!line.includes('source: http://'+host+':'+binding.port+'/'))return;
     if(steps&&line.includes('UHD_STEPS ')){
      try{
       const data=JSON.parse(line.slice(line.indexOf('UHD_STEPS ')+10,line.lastIndexOf('}')+1));
       console.log('Einzelschritte '+data.frames+' · Programme '+data.programs.join(' → '));
       console.log('Szene/CPU/Figuren/Render in ms '+data.draws);
       console.log(data.actions);
      }catch(error){reject(error);}
      return;
     }
     if(capture&&line.includes('UHD_FRAME')){
      const chunk=line.match(/UHD_FRAME (\d+) ([A-Za-z0-9+/=]+)/);
      if(chunk){
       if(+chunk[1]!==encoded.length||encoded.length>24*1024*1024)return reject(Error('Ungültiger Einzelbildabschnitt.'));
       encoded+=chunk[2];
       return;
      }
      const end=line.match(/UHD_FRAME_END 3840 2160 (\d+)/);
      if(!end||+end[1]!==encoded.length||!encoded.startsWith('/9j/'))return reject(Error('Unvollständiges 4K-Einzelbild.'));
      const error=temperatureError();if(error)return reject(error);
      try{
       const file=join(process.env.EGOSHOOTER_FRAME_DIR||tmpdir(),'Egoshooter-'+map+'-'+capture[0].slice(8).replaceAll(',','-')+'-'+Date.now()+'.jpg');
       writeFileSync(file,Buffer.from(encoded,'base64'),{flag:'wx'});
       console.log('3840 × 2160 · Einzelbild '+file);
       resolve();
      }catch(error){reject(error);}
      return;
     }
     const mark=cadence?'UHD_CADENCE ':'UHD_REPORT ',start=line.indexOf(mark);
     if(start===-1){
      // Managed extensions sometimes report a disconnected message channel
      // against the page URL, with no line in the game's JavaScript.
      if(line.includes('INFO:CONSOLE:0]')&&line.includes('Could not establish connection. Receiving end does not exist.'))return;
      if(line.includes('CONSOLE')&&/Uncaught|THREE.WebGLProgram: Shader Error/.test(line))reject(Error(line.slice(0,320)));
      return;
     }
     try{
      const data=JSON.parse(line.slice(start+mark.length,line.lastIndexOf('}')+1));
      const error=temperatureError();if(error)throw error;
      if(stopAt!==undefined&&sensors?.peakTemperature===undefined)throw Error('Keine GPU-Temperatur für --stop-at verfügbar.');
      if(data.times?.length!==120||!data.times.every((ms:number)=>Number.isFinite(ms)&&ms>0))throw Error('Unvollständige Messung');
      if(cadence){
       const seq:number[]=data.times.sort((a:number,b:number)=>a-b);
       const duration=seq.reduce((a,b)=>a+b,0);
       console.log('Ohne Spiel '+data.name+' '+data.gpu+' '+(120000/duration).toFixed(2)+' FPS, P10/P50/P95/P99 '+
        [.1,.5,.95,.99].map(q=>seq[Math.ceil(q*seq.length)-1]).join(' / ')+' ms');
       if(trace)sensors?.report(data.end,duration);
       times.push(...seq);if(times.length===frames)resolve();
       return;
      }
      if(!data.native)throw Error('Kein vollständiger 4K-Puffer: '+data.summary);
      if(!soak||trace||data.cpu)console.log(data.fps+' FPS · '+data.summary);
      if(data.cpu)console.log(data.cpu);
      if(data.actions)console.log(data.actions);
      if(trace&&sensors){
       console.log('Programme '+data.programs.join(' → ')+(data.gpuMs?' · GPU gesamt (geglättet) '+data.gpuMs.toFixed(2)+' ms':''));
       sensors.report(data.end,data.times.reduce((a:number,b:number)=>a+b,0));
      }
      times.push(...data.times);
      if(soak&&times.length%600===0){
       const block=times.slice(-600);
       const mean=block.reduce((sum,ms)=>sum+ms,0)/block.length;
       console.log(times.length+'/'+frames+' · '+(1000/mean).toFixed(2)+' FPS · '+block.filter(ms=>ms>17).length+
        ' über 17 ms · Maximum '+Math.max(...block).toFixed(1)+' ms');
      }
      if(times.length===frames)resolve();
     }catch(error){reject(error);}
    });
    client.once('error',reject);
    client.once('exit',code=>{clearTimeout(timer);if(times.length<frames)reject(Error('Grafiktest beendet mit '+code));});
   });
   if(cadence||capture)return;
   times.sort((a,b)=>a-b);
   const fps=1000*times.length/times.reduce((sum,ms)=>sum+ms,0);
   const late=times.filter(ms=>ms>17).length;
   const stable=fps>=59.94&&late===0;
   console.log('Dauer '+(times.length/fps).toFixed(2)+' s · P99 '+times[Math.ceil(times.length*.99)-1]+
    ' ms · Maximum '+times.at(-1)+' ms · '+times.filter(ms=>ms>34).length+' über 34 ms');
   console.log('3840 × 2160 · '+times.length+' Frames · '+fps.toFixed(2)+' FPS · P95 '+times[Math.ceil(times.length*.95)-1]+
    ' ms · '+late+' über 17 ms · 60 FPS stabil: '+(stable?'ja':'nein'));
  }finally{if(client.exitCode===null)client.kill();sensors?.stop();}
 }finally{await vite.close();}
}

async function main(){
 if(process.platform!=='win32')throw Error('Der DXGI-Start ist nur unter Windows verfügbar.');
 const exe=browser(),gpu=video();
 console.log('Grafikadapter angefordert: '+gpu.name+' ('+gpu.videoMiB+' MiB)');
 const folder=probe?join(tmpdir(),'Egoshooter-UHD-Probe'):join(process.env.LOCALAPPDATA!,'Egoshooter','UHD');
 const options=['--user-data-dir='+folder,'--no-first-run','--no-default-browser-check',
  '--use-angle=d3d11','--use-adapter-luid='+gpu.high+','+gpu.low];
 if(probe)return benchmark(exe,options,gpu);
 await startLocal();
 const game=spawn(exe,[...options,'--app='+local+'?foundry=uhd','--start-maximized'],{stdio:'ignore',detached:true});
 game.once('error',error=>{console.error(error.message);process.exitCode=1;});
 game.unref();
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
