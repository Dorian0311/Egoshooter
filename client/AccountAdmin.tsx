import React,{useEffect,useRef,useState} from 'react';

type Player={id:string;username:string;expiresAt:number|null};
type IssuedCode={code:string;expiresAt:number};
type ResetAction='issue'|'revoke';

export function AccountAdmin({adminName}:{adminName:string}){
 const [players,setPlayers]=useState<Player[]|null>(null),[reload,setReload]=useState(0);
 const [selected,setSelected]=useState(''),[password,setPassword]=useState('');
 const [issued,setIssued]=useState<IssuedCode|null>(null),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const [now,setNow]=useState(Date.now);
 const codeField=useRef<HTMLInputElement>(null);
 const player=players?.find(p=>p.id===selected);
 const expires=player?.expiresAt&&player.expiresAt>now?player.expiresAt:null;
 useEffect(()=>{
  const request=new AbortController();
  async function load(){
   try{
    const response=await fetch('/game/account/admin/players',{credentials:'include',cache:'no-store',signal:request.signal});
    if(!response.ok)throw Error(response.status===403?'Bitte erneut mit einem berechtigten Konto anmelden.':'Spielerliste nicht verfügbar.');
    const data=await response.json();
    if(!Array.isArray(data.players))throw Error('Spielerliste nicht verfügbar.');
    if(!request.signal.aborted)setPlayers(data.players);
   }catch(e){if(!request.signal.aborted)setError(e instanceof Error?e.message:'Spielerliste nicht erreichbar.');}
  }
  void load();
  return ()=>request.abort();
 },[reload]);
 useEffect(()=>{
  if(!expires)return;
  const timer=window.setTimeout(()=>{setNow(Date.now());setIssued(null);setNotice('Der Einmalcode ist abgelaufen.');},Math.max(0,expires-Date.now())+100);
  return ()=>window.clearTimeout(timer);
 },[expires]);
 function choose(id:string){
  setSelected(id);setNow(Date.now());setPassword('');setIssued(null);setError('');setNotice('');
 }
 async function manage(action:ResetAction){
  if(!player||busy||!password)return;
  setBusy(true);setError('');setNotice('');
  try{
   const response=await fetch('/game/account/admin/reset',{
    method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({playerId:player.id,action,password})
   });
   const result=await response.json().catch(()=>null);
   if(!response.ok||!result)throw Error(result?.error??'Änderung fehlgeschlagen.');
   setNow(Date.now());
   setPlayers(list=>list?.map(p=>p.id===player.id?{...p,expiresAt:result.expiresAt}:p)??null);
   setIssued(action==='issue'?result:null);
   setNotice(action==='issue'?'Einmalcode erstellt.':'Einmalcode widerrufen.');
  }catch(e){setError(e instanceof Error?e.message:'Verbindung fehlgeschlagen.');}
  finally{setPassword('');setBusy(false);}
 }
 async function copy(){
  if(!issued||issued.expiresAt<=Date.now())return;
  try{await navigator.clipboard.writeText(issued.code);setNotice('Code kopiert.');}
  catch{codeField.current?.select();setNotice('Code markiert. Bitte manuell kopieren.');}
 }
 return <section className="account-admin" aria-label="Passwortverwaltung">
  <h3>Passwort zurücksetzen</h3>
  <p>Prüfe zuerst die Identität des Spielers. Gib den Einmalcode privat weiter. Der Spieler wählt sein neues Passwort selbst unter „Passwort vergessen?“.</p>
  {!players&&!error&&<p role="status">Spieler werden geladen …</p>}
  {players?.length===0&&<p>Es gibt noch keine weiteren Spielerprofile.</p>}
  {players&&players.length>0&&<label>Spielerprofil
   <select value={selected} disabled={busy} onChange={event=>choose(event.target.value)}>
    <option value="">Spieler auswählen …</option>
    {players.map(p=><option key={p.id} value={p.id}>{p.username}</option>)}
   </select>
  </label>}
  {player&&<>
   <div className="admin-target"><strong>{player.username}</strong><span>{expires?'Code gültig bis '+new Date(expires).toLocaleTimeString('de-DE'):'Kein aktiver Code'}</span></div>
   {issued&&expires&&<div className="admin-issued">
    <label>Einmalcode für {player.username}<input ref={codeField} readOnly value={issued.code} autoComplete="off" onFocus={e=>e.target.select()}/></label>
    <p>Nur jetzt sichtbar. Gültig für 15 Minuten und eine Verwendung.</p>
    <button onClick={()=>void copy()}>Code kopieren</button>
   </div>}
   <form method="post" onSubmit={event=>{event.preventDefault();void manage('issue');}}>
    <input type="hidden" name="username" autoComplete="username" value={adminName}/>
    <label>Dein eigenes Spielpasswort ({adminName})
     <input type="password" autoComplete="current-password" required minLength={8} maxLength={128} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/>
    </label>
    <div className="admin-actions">
     <button className="admin-issue" disabled={busy||!password}>{expires?'Code ersetzen':'Code erstellen'}</button>
     {expires&&<button type="button" disabled={busy||!password} onClick={()=>void manage('revoke')}>Widerrufen</button>}
    </div>
   </form>
  </>}
  {busy&&<p role="status">Änderung wird gespeichert …</p>}
  {notice&&<p className="admin-confirmation" role="status">{notice}</p>}
  {error&&<p className="admin-warning" role="alert">{error}</p>}
  {!issued&&<button className="admin-refresh" disabled={busy} onClick={()=>{choose('');setPlayers(null);setReload(n=>n+1);}}>Liste aktualisieren</button>}
 </section>;
}
