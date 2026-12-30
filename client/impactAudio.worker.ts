import {designSound} from './battleSoundDesign';

export type ImpactSound='glass'|'flesh'|'body'|'stone'|'cloth-grip'|'blade-release'|'step-stone'|'step-earth'|'sever'|'rc-warning'|'haul'|'signal-bell'|'rail-brake';
export type ImpactRequest={sampleRate:number;names:readonly ImpactSound[]};
export type ImpactResult={name:ImpactSound;variant:number;samples:Float32Array}|null;

self.onmessage=({data}:MessageEvent<ImpactRequest>)=>{
 for(let variant=0;variant<4;variant++)for(const name of data.names){
  if(variant>0&&name==='haul')continue;
  const samples=designSound(name,data.sampleRate,variant);
  self.postMessage({name,variant,samples},{transfer:[samples.buffer]});
 }
 self.postMessage(null);
};
