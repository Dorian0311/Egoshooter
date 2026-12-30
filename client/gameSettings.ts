export const defaultBindings={forward:'KeyW',back:'KeyS',left:'KeyA',right:'KeyD',jump:'Space',reload:'KeyR',sprint:'ShiftLeft',crouch:'KeyC',prone:'KeyX',rocket:'KeyB',strike:'KeyV',salvo:'KeyQ',interact:'KeyE',throwStar:'KeyG',bandage:'KeyH',weapon1:'Digit1',weapon2:'Digit2',weapon3:'Digit3',weapon4:'Digit4',weapon5:'Digit5'};
export type Action=keyof typeof defaultBindings;
export const goreLevels=['Normal','Brutal','Extrem','Overkill'] as const;
export type GoreLevel=typeof goreLevels[number];
export type GameSettings={sensitivity:number;aimSensitivity:number;fov:number;volume:number;music:number;headshotSlowMotion:boolean;goreLevel:GoreLevel;cameraShake:number;sprintMode:'hold'|'toggle';bindings:Record<Action,string>};
export const defaultSettings:GameSettings={sensitivity:1,aimSensitivity:.65,fov:72,volume:.7,music:.42,headshotSlowMotion:true,goreLevel:'Extrem',cameraShake:.65,sprintMode:'hold',bindings:{...defaultBindings}};
export const settingsKey='altstadt-game-settings-v1';
export function validBinding(code:string){return /^(Key[A-Z]|Digit[0-9]|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Control(Left|Right)|Space|Tab)$/.test(code);}
export function parseSettings(value:unknown):GameSettings{
  const v=value&&typeof value==='object'?value as Partial<GameSettings>:{};
  const clamp=(n:unknown,fallback:number,min:number,max:number)=>typeof n==='number'&&Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;
  const bindings={...defaultBindings};
  if(v.bindings&&typeof v.bindings==='object'){
    const entries=Object.keys(bindings) as Action[];
    const proposed=entries.map(k=>v.bindings?.[k]??defaultBindings[k]);
    for(const action of ['interact','throwStar','bandage','weapon5','prone','rocket','strike','salvo'] as Action[]){
      if(v.bindings[action])continue;
      const used=entries.filter(k=>k!==action).map(k=>proposed[entries.indexOf(k)]);
      const candidates=[defaultBindings[action],...(action==='weapon5'?['Digit6','Digit7']:[]),'KeyF','KeyJ','KeyK','KeyL','KeyV','KeyB','KeyN','KeyM','KeyQ','KeyT','KeyY','KeyU','KeyI','KeyO','KeyP'];
      proposed[entries.indexOf(action)]=candidates.find(k=>!used.includes(k))??defaultBindings[action];
    }
    if(proposed.every(k=>typeof k==='string'&&validBinding(k))&&new Set(proposed).size===entries.length)entries.forEach((k,n)=>bindings[k]=proposed[n]);
  }
  return {sensitivity:clamp(v.sensitivity,1,.2,3),aimSensitivity:clamp(v.aimSensitivity,.65,.2,1.5),fov:clamp(v.fov,72,60,100),volume:clamp(v.volume,.7,0,1),music:clamp(v.music,defaultSettings.music,0,1),headshotSlowMotion:typeof v.headshotSlowMotion==='boolean'?v.headshotSlowMotion:true,goreLevel:goreLevels.find(level=>level===v.goreLevel)??defaultSettings.goreLevel,cameraShake:clamp(v.cameraShake,.65,0,1),sprintMode:v.sprintMode==='toggle'?'toggle':'hold',bindings};
}
export function loadSettings():GameSettings{try{return parseSettings(JSON.parse(localStorage.getItem(settingsKey)??'null'));}catch{return parseSettings(null);}}
