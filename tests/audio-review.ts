import * as T from 'three';
import {weapons,SHOTGUN_ID} from '../shared/weapons';
import {createBattleAudio} from '../client/battleAudio';
import {createBattleScore,createScoreTransport,scoreLevels,scoreUrl,type ScoreLevel} from '../client/battleScore';
import {designSound,soundDurations,type SoundName} from '../client/battleSoundDesign';
import {isGunVoice,weaponVoices} from '../client/weaponAudio';

const camera=new T.PerspectiveCamera(),context=new AudioContext(),output=context.createGain(),analyser=context.createAnalyser();
output.connect(analyser);analyser.connect(context.destination);analyser.fftSize=2048;
const audio=createBattleAudio(()=>context,()=>output,camera);
const score=createBattleScore(()=>context,audio.musicInput);
void audio.preload();
const status=document.querySelector<HTMLOutputElement>('#status')!;
const timers:number[]=[];
let generation=0;
function stop(){
 generation++;for(const timer of timers)window.clearTimeout(timer);timers.length=0;audio.clear();score.reset();
 for(const b of document.querySelectorAll('#score [aria-pressed]'))b.setAttribute('aria-pressed','false');
}
async function enable(){await context.resume();await audio.load();audio.listener();}
document.querySelector('#start')!.addEventListener('click',async()=>{await enable();status.value='Audio aktiv';});
document.querySelector('#stop')!.addEventListener('click',()=>{stop();status.value='Gestoppt';});

function button(parent:HTMLElement,label:string,action:()=>void){
 const item=document.createElement('button');item.textContent=label;
 item.addEventListener('click',async()=>{
  stop();const current=generation;await enable();if(generation===current)action();
 });
 parent.append(item);return item;
}
const volume=()=>Number(document.querySelector<HTMLInputElement>('#volume')!.value);
const musicPanel=document.querySelector<HTMLElement>('#score')!;
let selected:ScoreLevel='quiet';
for(const [n,level] of scoreLevels.entries()){
 const element=document.createElement('button');
 element.textContent=['Ruhe','Gefahr','Gefecht','Ansturm'][n];
 element.setAttribute('aria-pressed','false');element.dataset.cue=level;
 element.onclick=async()=>{
  const current=++generation;
  for(const timer of timers)window.clearTimeout(timer);
  timers.length=0;audio.clear();
  await enable();status.value='Kampfmusik wird geladen …';
  const ready=await score.load();if(generation!==current)return;
  if(!ready){status.value='Musik konnte nicht geladen werden';return;}
  selected=level;score.preview(level,volume());
  for(const child of musicPanel.querySelectorAll('[data-cue]'))child.setAttribute('aria-pressed',String(child===element));
  status.value='Kampfmusik · '+element.textContent;
 };
 musicPanel.append(element);
}
const shotOverMusic=document.createElement('button');
shotOverMusic.textContent='Doppelschuss zur Musik';
shotOverMusic.onclick=async()=>{
 const current=generation;await enable();const ready=await score.load();if(generation!==current)return;
 if(ready)score.preview(selected,volume(),true);
 audio.shot(SHOTGUN_ID,undefined,volume(),false,weapons[SHOTGUN_ID].name,false,true);
};
musicPanel.append(shotOverMusic);
document.querySelector('#volume')!.addEventListener('input',()=>score.volume(volume()));
window.addEventListener('pagehide',()=>stop());
function listener(){
 const where=document.querySelector<HTMLSelectElement>('#position')!.value;
 const point=where==='left'?new T.Vector3(-3,0,-1):where==='right'?new T.Vector3(3,0,-1):where==='far'?new T.Vector3(0,0,-30):undefined;
 return {point,wall:where==='wall',indoors:where==='indoors'};
}
const labels={
 "earth": "Erdtreffer",
 "stone": "Steintreffer",
 "wood": "Holztreffer",
 "metal": "Metalltreffer",
 "glass": "Glasbruch",
 "step-stone": "Schritt · Stein",
 "step-wood": "Schritt · Holz",
 "step-metal": "Schritt · Metall",
 "step-earth": "Schritt · Erde",
 "flesh": "Körpertreffer",
 "sever": "Körperteil abreißen",
 "harvest": "Körperteil ernten",
 "body": "Körper aufprallen",
 "cloth-grip": "Jacke greifen",
 "blade-release": "Klingentreffer",
 "reload-out": "Magazin entnehmen",
 "reload-in": "Magazin einsetzen",
 "bolt": "Durchladen",
 "equip": "Waffenwechsel",
 "door": "Tür",
 "confirm": "Trefferbestätigung",
 "hurt": "Eigener Treffer",
 "pickup": "Aufheben",
 "bandage": "Verbinden",
 "blast": "Explosion",
 "surf": "Brandung",
 "rc-warning": "Zündwarnung",
 "saw-bite": "Kettensäge in Kontakt",
 "signal-bell":"Warnsignal · Transport",
 "haul":"Antrieb · Transport",
 "rail-brake":"Bremse · Transport"
} as const;
for(const [id,key] of weaponVoices.entries()){
 const weapon=weapons[id],group=document.createElement('div');group.className='weapon';document.querySelector('#weapons')!.append(group);
 function trigger(count:number){
  const {point,wall,indoors}=listener(),level=volume();
  const shot=()=>audio.shot(id,point,level,wall,weapon.name,indoors);
  if(isGunVoice(key)){
   shot();for(let i=1;i<count;i++)timers.push(window.setTimeout(shot,weapon.interval*i));
  }else if(key==='saw'||key==='rc-engine'){
   const engine=(load:number,loudness:number)=>audio.engines([{
    id:'preview',point:point??camera.position,active:load>.5,muffled:wall,carSpeed:key==='saw'?undefined:load*5.5,
   }],level*loudness);
   engine(0,1);
   timers.push(window.setTimeout(()=>engine(1,1),280),window.setTimeout(()=>engine(.25,1),965),
    window.setTimeout(()=>engine(0,.01),1250),window.setTimeout(()=>audio.engines([],0),1520));
  }else audio.effect(key,point,level*.6,1,wall);
  status.value=weapon.name+(count>1?' · '+count+' Schüsse':'');
 }
 button(group,weapon.name,()=>trigger(1)).dataset.sound=key;
 if(weapon.interval<=140&&isGunVoice(key))button(group,'Feuerstoß',()=>trigger(6));
 if(isGunVoice(key))for(const ammo of id===SHOTGUN_ID?[0,1]:[0]){
  const label=id===SHOTGUN_ID?String(2-ammo)+'× laden':'Nachladen';
  button(group,label,()=>{
   audio.reload(id,weapon.reload/1000,volume(),ammo);status.value=weapon.name+' · '+label;
  });
 }
}
for(const [name,label] of Object.entries(labels)){
 button(document.querySelector('#sounds')!,label,()=>{
  const {point,wall}=listener();audio.effect(name as SoundName,point,volume(),1,wall);status.value=label;
 }).dataset.sound=name;
}
const review={audio,context,output,analyser,camera,designSound,soundDurations,T,score,scoreUrl,createScoreTransport};
Object.assign(window,{audioReview:review});
