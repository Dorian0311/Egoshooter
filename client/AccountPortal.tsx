import React,{useEffect,useState} from 'react';
import {ReleaseNotes} from './ReleaseNotes';
import './accounts.css';
import './lobby.css';
const App=React.lazy(()=>import('./App'));
export type LocalAccount={id:string;username:string;passwordAdmin?:boolean};

type AccountMode='register'|'login'|'reset';

export function AccountPortal(){
 const [user,setUser]=useState<LocalAccount|null>(null),[loading,setLoading]=useState(true),[mode,setMode]=useState<AccountMode>('register');
 const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [code,setCode]=useState(''),[repeat,setRepeat]=useState(''),[changed,setChanged]=useState(false);
 const resetting=mode==='reset';
 function selectMode(next:AccountMode){
  setMode(next);setPassword('');setRepeat('');setCode('');setError('');setChanged(false);
 }
 async function session(){
  setLoading(true);setError('');
  try{const response=await fetch('/game/account/me',{credentials:'include'});if(!response.ok)throw Error('Die Anmeldung ist gerade nicht erreichbar.');const data=await response.json();setUser(data.user??null);}
  catch(e){setError(e instanceof Error?e.message:'Verbindung fehlgeschlagen.');}finally{setLoading(false);}
 }
 useEffect(()=>{void session();},[]);
 async function submit(event:React.FormEvent){
  event.preventDefault();
  if(busy)return;
  if(resetting&&password!==repeat){setError('Die beiden Passwörter stimmen nicht überein.');return;}
  setBusy(true);setError('');setChanged(false);
  try{
   const response=await fetch('/game/account/'+mode,{
    method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(resetting?{username,code,password}:{username,password})
   });
   if(resetting&&response.status===204){
    selectMode('login');setChanged(true);
    return;
   }
   if(resetting&&response.status===404)throw Error('Der Server unterstützt das Zurücksetzen noch nicht. Bitte wende dich an den Betreiber.');
   const data=await response.json().catch(()=>null);
   if(!response.ok||!data?.user||resetting)throw Error(data?.error??(resetting?'Zurücksetzen fehlgeschlagen.':'Anmeldung fehlgeschlagen.'));
   setPassword('');setUser(data.user);
  }catch(e){setError(e instanceof Error?e.message:'Verbindung fehlgeschlagen.');}
  finally{setBusy(false);}
 }
 if(user)return <>{error&&<div role="alert" className="account-logout-error">{error}<button onClick={()=>setError('')}>Schließen</button></div>}<React.Suspense fallback={<main className="account-screen"><p role="status">Lobby wird geladen …</p></main>}><App account={user} onLogout={()=>{void fetch('/game/account/logout',{method:'POST',credentials:'include'}).then(response=>{if(!response.ok)throw Error('logout');setUser(null);setPassword('');setError('');}).catch(()=>setError('Abmelden gerade nicht möglich. Bitte erneut versuchen.'));}}/></React.Suspense></>;
 return <main className="account-screen"><ReleaseNotes/><div className="account-art"/><section className="account-card">
  <div className="lobby-wordmark"><strong>EISERNE FRONT</strong><span>OPERATION 1945</span><small>DEIN TRUPP. DEIN EINSATZ.</small></div>
  {loading?<p role="status">Profil wird geladen …</p>:<>
   <div className="account-tabs" role="group" aria-label="Spielerprofil">
    <button disabled={busy} aria-pressed={mode==='register'} onClick={()=>selectMode('register')}>Profil anlegen</button>
    <button disabled={busy} aria-pressed={mode==='login'} onClick={()=>selectMode('login')}>Anmelden</button>
    <button className="account-forgot" disabled={busy} aria-pressed={resetting} onClick={()=>selectMode('reset')}>Passwort vergessen?</button>
   </div>
   <h1>{resetting?'Passwort zurücksetzen':mode==='register'?'Bereit für deinen ersten Einsatz?':'Willkommen zurück.'}</h1>
   {changed?<div className="account-success" role="status">Passwort geändert. Melde dich jetzt mit deinem neuen Passwort an.</div>:
    <p>{resetting?'Frag deinen Spieladmin nach einem Einmalcode für dein Profil. Der Code gilt 15 Minuten.':
     mode==='register'?'Lege dein Spielerprofil an. Du brauchst nur einen Benutzernamen und ein Passwort.':'Melde dich mit deinem Spielerprofil an.'}</p>}
   <form key={mode} method="post" onSubmit={event=>void submit(event)} aria-busy={busy}>
    <label>Benutzername<input autoFocus={!username} autoComplete="username" name="username" minLength={3} maxLength={24} required value={username} onChange={e=>setUsername(e.target.value)}/></label>
    {resetting&&<label>Einmalcode<input className="account-code" autoFocus={!!username} autoComplete="one-time-code" name="code" spellCheck={false} autoCapitalize="none" maxLength={80} required value={code} onChange={e=>setCode(e.target.value)}/></label>}
    <label>{resetting?'Neues Passwort':'Passwort'}<input type="password" autoFocus={!resetting&&!!username} name="password" autoComplete={mode==='login'?'current-password':'new-password'} minLength={8} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)}/></label>
    {resetting&&<label>Neues Passwort wiederholen<input type="password" name="confirmation" autoComplete="new-password" minLength={8} maxLength={128} required value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}
    <small>{resetting?'8–128 Zeichen. Deine Spielstände bleiben erhalten.':'Benutzername: 3–24 Zeichen · Passwort: mindestens 8 Zeichen'}</small>
    <button className="account-submit" disabled={busy}>{busy?'Bitte warten …':resetting?'Passwort zurücksetzen':mode==='register'?'Profil anlegen & zur Lobby':'Anmelden & zur Lobby'}</button>
   </form>
  </>}
  {error&&<div role="alert" className="account-error">{error}{!resetting&&<button onClick={()=>void session()}>Verbindung erneut prüfen</button>}</div>}
 </section></main>;
}
