import {shotgunCycle} from './shotgunCycle';

// Keep this order in sync with the mono 48 kHz PCM atlas. Lengths are in
// milliseconds so a resampling AudioContext can seek the same take at any rate.
export const weaponAudioUrl='/shooter/audio/weapon-voices-v1.wav';
export const gunProfiles={
 rifle:{ms:1070,body:98,edge:2820,tail:.254,cycle:.32,gain:.82},
 pistol:{ms:505,body:181,edge:5790,tail:.093,cycle:.063,gain:.57},
 smg:{ms:335,body:138,edge:3110,tail:.108,cycle:.053,gain:.54},
 g36:{ms:445,body:157,edge:6100,tail:.132,cycle:.071,gain:.6},
 stg44:{ms:535,body:112,edge:3590,tail:.17,cycle:.082,gain:.64},
 g43:{ms:750,body:104,edge:4100,tail:.199,cycle:.101,gain:.71},
 mg42:{ms:323,body:126,edge:6500,tail:.102,cycle:.034,gain:.51},
 mp34:{ms:402,body:165,edge:4340,tail:.117,cycle:.091,gain:.55},
 p38:{ms:450,body:208,edge:4850,tail:.125,cycle:.09,gain:.57},
 fg42:{ms:503,body:131,edge:4930,tail:.156,cycle:.054,gain:.61},
 zf39:{ms:1300,body:85,edge:3190,tail:.302,cycle:.42,gain:.87},
 zf4:{ms:935,body:119,edge:5360,tail:.215,cycle:.084,gain:.74},
 guss13:{ms:1450,body:73,edge:2530,tail:.382,cycle:.018,gain:.92},
} as const;
export type GunVoice=keyof typeof gunProfiles;
export function isGunVoice(name:string):name is GunVoice{return Object.hasOwn(gunProfiles,name);}

// The third item is the locally synthesized substitute for unavailable recordings.
const actions={
 'saw':[1200,1,'saw'],
 'rc-engine':[1350,1,'rc-engine'],
 'throw':[390,2,'throw'],
 'swing':[420,2,'swing'],
 'rocket':[995,2,'rocket'],
 'blade-draw':[396,2,'blade-draw'],
 'saw-bite':[257,3,'saw-bite'],
 'reload-out':[259,2,'reload-out'],
 'reload-in':[228,2,'reload-in'],
 'bolt':[319,2,'bolt'],
 'equip':[206,2,'equip'],
 'action-open':[332,2,'bolt'],
 'action-close':[307,2,'reload-in'],
 'brass':[209,2,'metal'],
 'round':[165,2,'reload-in'],
 'belt':[440,2,'reload-out'],
 'latch':[136,2,'equip'],
 'slide':[232,2,'bolt'],
 'clip':[352,2,'reload-in'],
 'cloth':[258,2,'cloth-grip'],
} as const;
type Action=keyof typeof actions;
export type WeaponClip=GunVoice|Action;
type Clip={start:number;length:number;takes:number;fallback:GunVoice|typeof actions[Action][2]};
const clips=new Map<string,Clip>();
let endMs=0;
function register(key:string,ms:number,takes:number,fallback:Clip['fallback']){
 clips.set(key,{start:endMs/1000,length:ms/1000,takes,fallback});endMs+=ms*takes;
}
for(const [name,profile] of Object.entries(gunProfiles))register(name,profile.ms,4,name as GunVoice);
for(const [name,[ms,takes,fallback]] of Object.entries(actions))register(name,ms,takes,fallback);
export const weaponAudioDuration=endMs/1000;
export function weaponClip(name:string){return clips.get(name);}

// IDs are shared with saved highlights and network events.
export const weaponVoices=[
 'rifle','pistol','smg','g36','saw','throw','swing','stg44','g43','mg42',
 'mp34','p38','fg42','zf39','rocket','rc-engine','zf4','guss13','blade-draw',
] as const satisfies readonly WeaponClip[];

// Fractions follow hand contact, extraction, seating and cycling in animatePose.
// Pitch modifies individual pieces of hardware, never the timing of the next cue.
type Cue=readonly [fraction:number,sound:Action,gain:number,rate:number,leadSeconds?:number];
const {eject,seat,closed}=shotgunCycle;
const reloads:Record<GunVoice,readonly Cue[]>={
 rifle:[[.1,'bolt',.23,.84],[.33,'clip',.19,.95],[.56,'round',.17,1.08],[.68,'latch',.15,1],[.81,'action-close',.25,1.07]],
 pistol:[[.19,'latch',.14,1.21],[.26,'reload-out',.16,1.27],[.65,'reload-in',.21,1.25],[.8,'bolt',.18,1.41]],
 smg:[[.23,'reload-out',.22,.94],[.49,'cloth',.13,1.08],[.66,'reload-in',.24,.92],[.82,'slide',.23,.83]],
 g36:[[.21,'latch',.12,1.1],[.29,'reload-out',.18,1.18],[.55,'cloth',.13,1.17],[.68,'reload-in',.19,1.06],[.81,'bolt',.2,1.2]],
 stg44:[[.23,'latch',.15,.88],[.31,'reload-out',.2,.86],[.63,'reload-in',.2,.86],[.71,'latch',.13,1],[.82,'bolt',.24,.96]],
 g43:[[.16,'slide',.2,.91],[.27,'reload-out',.19,1],[.65,'reload-in',.21,.99],[.83,'action-close',.2,1.17]],
 mg42:[[.09,'latch',.2,.78],[.19,'action-open',.22,.89],[.32,'belt',.18,.92],[.5,'cloth',.14,.91],[.6,'belt',.22,1.09],[.77,'action-close',.28,.78],[.87,'bolt',.23,.86]],
 mp34:[[.2,'latch',.16,1.13],[.28,'slide',.17,.96],[.61,'reload-in',.22,1.05],[.7,'latch',.15,.94],[.8,'bolt',.19,1.03]],
 p38:[[.24,'reload-out',.2,1.16],[.63,'reload-in',.2,1.26],[.71,'latch',.12,1.38],[.81,'slide',.19,1.16]],
 fg42:[[.18,'bolt',.2,1.14],[.29,'reload-out',.19,.93],[.57,'cloth',.14,.93],[.69,'reload-in',.21,.93],[.82,'slide',.22,1.07]],
 zf39:[[.12,'action-open',.19,.79],[.32,'clip',.18,.86],[.5,'round',.17,.95],[.62,'brass',.12,.91],[.81,'bolt',.24,.87]],
 zf4:[[.11,'bolt',.22,1.1],[.28,'reload-out',.19,1.09],[.62,'reload-in',.22,1.09],[.71,'latch',.15,1.1],[.83,'slide',.21,.94]],
 // Compensate for the measured attack of each recording through the mixer.
 guss13:[[.09,'action-open',.23,.82],[eject[0],'brass',.19,.96,.011],[eject[1],'brass',.17,1.1,.016],[.51,'cloth',.13,.91],
  [seat[0],'round',.21,.87,.020],[seat[1],'round',.22,.97,.019],[closed,'action-close',.3,.81,.032]],
};
export function reloadCues(name:string,ammo:number):readonly Cue[]{
 if(!isGunVoice(name))return [];
 const cues=reloads[name];
 if(name!=='guss13'||ammo<=0)return cues;
 // With the left chamber still full, only the right shell is ejected and replaced.
 return ammo>=2?[]:cues.filter(([at])=>at!==eject[0]&&at!==seat[0]);
}
