import {AccountAdmin} from './AccountAdmin';
import React,{useEffect,useRef,useState} from 'react';
import {defaultSettings,goreLevels,validBinding,type Action,type GameSettings} from './gameSettings';
import {graphicsPresets,type GraphicsQuality} from './graphicsSettings';
const labels:Record<Action,string>={forward:'Vorwärts',back:'Rückwärts',left:'Links',right:'Rechts',jump:'Springen',reload:'Nachladen',sprint:'Sprint',crouch:'Ducken',prone:'Kriechen (halten)',rocket:'Stielrakete starten',strike:'Nahkampfschlag',salvo:'Doppelschuss (Guss 13)',interact:'Benutzen',throwStar:'Wurfstern werfen',bandage:'Medkit verwenden',weapon1:'Waffenplatz 1',weapon2:'Waffenplatz 2',weapon3:'Waffenplatz 3',weapon4:'Waffenplatz 4',weapon5:'Waffenplatz 5'};
export function GameSettingsPanel({value,onChange,onClose,graphics,onLeave,adminName}:{adminName?:string;value:GameSettings;onChange:(value:GameSettings)=>void;onClose:()=>void;onLeave?:()=>void;graphics?:{value:GraphicsQuality;onChange:(value:GraphicsQuality)=>void}}){
  const dialog=useRef<HTMLDialogElement>(null),[notice,setNotice]=useState('');
  const [accountsOpen,setAccountsOpen]=useState(false);
  const managing=!!adminName&&accountsOpen;
  useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
  return <dialog className="game-settings" ref={dialog} onCancel={onClose} aria-labelledby="settings-title">
    <div className="settings-heading"><h2 id="settings-title">{managing?'Spielerverwaltung':'Dein Spielgefühl'}</h2><button onClick={onClose} aria-label="Einstellungen schließen">×</button></div>
    {adminName&&<button className="settings-admin-tab" aria-pressed={managing} onClick={()=>setAccountsOpen(!accountsOpen)}>
      {managing?'← Spieleinstellungen':'Spielerverwaltung'}
    </button>}
    {adminName&&managing?<AccountAdmin adminName={adminName}/>:<>
    <p>Änderungen werden automatisch gespeichert. Das Multiplayer-Spiel läuft weiter.</p>
    {graphics&&<label className="settings-sprint">Grafikqualität<select aria-label="Grafikqualität" value={graphics.value} onChange={e=>graphics.onChange(e.target.value as GraphicsQuality)}>{(Object.keys(graphicsPresets) as GraphicsQuality[]).map(key=><option key={key} value={key}>{graphicsPresets[key].label}</option>)}</select></label>}
    {graphics?.value==='uhd'&&<p>Feste Renderauflösung bis 3840 × 2160. Kleine Fenster nutzen Supersampling. Bei niedriger Bildrate kannst du auf „Ultra“ oder „Auto“ wechseln.</p>}
    {graphics?.value==='temporal'&&<p>Ausgabe bis 3840 × 2160. Die Spielwelt wird aus vier zeitversetzten Bildern mit bis zu 1920 × 1080 Pixeln rekonstruiert. Schnelle Bewegungen können weicher wirken.</p>}
    {([['sensitivity','Mausempfindlichkeit',.2,3,.05],['aimSensitivity','Empfindlichkeit beim Zielen',.2,1.5,.05],['fov','Sichtfeld',60,100,1],['volume','Lautstärke',0,1,.05],['music','Kampfmusik',0,1,.01]] as const).map(([key,label,min,max,step])=><label className="settings-range" key={key}>{label}<output>{key==='fov'?`${value[key]}°`:key==='volume'||key==='music'?`${Math.round(value[key]*100)} %`:`${value[key].toFixed(2)}×`}</output><input type="range" min={min} max={max} step={step} value={value[key]} onChange={e=>onChange({...value,[key]:Number(e.target.value)})}/></label>)}
    <label className="settings-sprint">Bluteffekte<select value={value.goreLevel} onChange={e=>onChange({...value,goreLevel:goreLevels[e.currentTarget.selectedIndex]})}>{goreLevels.map(level=><option key={level}>{level}</option>)}</select></label>
    <label className="settings-toggle"><input type="checkbox" checked={value.headshotSlowMotion} onChange={e=>onChange({...value,headshotSlowMotion:e.target.checked})}/> Kopfzerplatzen in Zeitlupe bei eigenen Kopftreffern</label>
    <label className="settings-sprint">Sprint-Verhalten <select aria-label="Sprint-Verhalten" value={value.sprintMode} onChange={e=>onChange({...value,sprintMode:e.target.value==='toggle'?'toggle':'hold'})}><option value="hold">Taste gedrückt halten</option><option value="toggle">Mit Tastendruck umschalten</option></select></label>
    <p>3,2 Sekunden Sprint · kurze Erholungspause · 4 Sekunden zum vollständigen Aufladen. Die Sprint-Taste lässt sich unten ändern.</p>
    {onLeave&&<button onClick={onLeave}>Einsatz verlassen · zur Lobby</button>}
    <h3>Tastenbelegung</h3><p>Feld anklicken und gewünschte Taste drücken. Esc schließt dieses Menü.</p>
    <div className="settings-bindings">{(Object.keys(labels) as Action[]).map(action=><label key={action}>{labels[action]}<input aria-label={labels[action]} readOnly value={value.bindings[action].replace('Key','').replace('Digit','')} onKeyDown={e=>{
      if(e.code==='Escape'||e.code==='Tab')return;e.preventDefault();
      if(!validBinding(e.code)){setNotice('Bitte eine Buchstaben-, Zahlen-, Pfeil-, Umschalt-, Strg- oder Leertaste wählen.');return;}
      const other=(Object.keys(labels) as Action[]).find(k=>k!==action&&value.bindings[k]===e.code);
      if(other){setNotice(`Diese Taste ist bereits für „${labels[other]}“ belegt.`);return;}
      setNotice('');onChange({...value,bindings:{...value.bindings,[action]:e.code}});
    }}/></label>)}</div><p role="status">{notice}</p>
    <div className="settings-heading"><button onClick={()=>{onChange({...defaultSettings,bindings:{...defaultSettings.bindings}});setNotice('Standardwerte wiederhergestellt.');}}>Zurücksetzen</button><button onClick={onClose}>Fertig</button></div>
    </>}
  </dialog>;
}
