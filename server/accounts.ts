import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomBytes,randomUUID,scrypt,timingSafeEqual,createHash} from 'node:crypto';
export type Account={id:string;username:string};
type Row=Account&{salt:string;password_hash:string};
export class AccountError extends Error{constructor(message:string,public status=400){super(message);}}
const sessionHash=(token:string)=>createHash('sha256').update(token).digest('hex');
const invalidReset=()=>new AccountError('Spielername oder Einmalcode ist ungültig. Der Code kann auch abgelaufen sein.',400);
let active=0;const waiting:(()=>void)[]=[];
async function derive(password:string,salt:string){
 if(active>=2){if(waiting.length>=16)throw new AccountError('Bitte kurz warten und erneut versuchen.',429);await new Promise<void>(resolve=>waiting.push(resolve));}
 active++;
 try{return await new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024},(error,key)=>error?reject(error):resolve(key)));}
 finally{active--;waiting.shift()?.();}
}
function credentials(username:unknown,password:unknown){
 if(typeof username!=='string'||typeof password!=='string')throw new AccountError('Benutzername und Passwort erforderlich.');
 const name=username.normalize('NFKC').trim();
 if(!/^[\p{L}\p{N}_.-]{3,24}$/u.test(name))throw new AccountError('Benutzername: 3–24 Buchstaben, Zahlen, Punkt, Strich oder Unterstrich.');
 if(password.length<8||password.length>128)throw new AccountError('Das Passwort muss 8–128 Zeichen lang sein.');
 return {name,key:name.toLocaleLowerCase('de'),password};
}
export class Accounts{
 private db:DatabaseSync;
 constructor(path:string){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
  this.db=new DatabaseSync(path);this.db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  this.db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT NOT NULL,username_key TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
   CREATE TABLE IF NOT EXISTS password_admins(
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE
   );
   CREATE TABLE IF NOT EXISTS account_migrations(name TEXT PRIMARY KEY NOT NULL);
   CREATE TABLE IF NOT EXISTS password_resets(
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL
   );
   CREATE TRIGGER IF NOT EXISTS invalidate_password_reset AFTER UPDATE OF password_hash ON users
   BEGIN DELETE FROM password_resets WHERE user_id=NEW.id; END;`);
 }
 // Bind once to the profile that already existed when the owner requested access.
 // Recording even a missing profile prevents a later signup or re-registration taking over.
 migratePasswordAdmin(){
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const first=this.db.prepare('INSERT OR IGNORE INTO account_migrations(name) VALUES(?)').run('password-admin-v1');
   if(first.changes===1){
    const user=this.db.prepare('SELECT id FROM users WHERE username_key=? AND created_at<=?')
     .get('dorian',Date.parse('2026-12-30T16:03:34Z')) as {id:string}|undefined;
    if(user){
     const grant=this.db.prepare('INSERT OR IGNORE INTO password_admins(user_id) VALUES(?)').run(user.id);
     if(grant.changes===1){
      this.db.prepare('DELETE FROM password_resets WHERE user_id=?').run(user.id);
      this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
     }
    }else console.warn('Passwortverwaltung: Kein bestehendes Zielprofil gefunden. Keine Rechte vergeben.');
   }
   this.db.exec('COMMIT');
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 async register(username:unknown,password:unknown):Promise<Account>{
  const v=credentials(username,password);
  if(this.db.prepare('SELECT id FROM users WHERE username_key=?').get(v.key))throw new AccountError('Dieser Benutzername ist bereits vergeben.',409);
  const salt=randomBytes(16).toString('hex'),hash=await derive(v.password,salt),id=randomUUID();
  try{this.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(id,v.name,v.key,salt,hash.toString('hex'),Date.now());}
  catch(error){if(String(error).includes('UNIQUE'))throw new AccountError('Dieser Benutzername ist bereits vergeben.',409);throw error;}
  return {id,username:v.name};
 }
 async login(username:unknown,password:unknown):Promise<Account>{
  const v=credentials(username,password),row=this.db.prepare('SELECT id,username,salt,password_hash FROM users WHERE username_key=?').get(v.key) as Row|undefined;
  const hash=await derive(v.password,row?.salt??'93f7b35f781a502bef4493ac293ec6a7');
  // A concurrent reset may have replaced these credentials while scrypt ran.
  if(!row||!timingSafeEqual(hash,Buffer.from(row.password_hash,'hex'))||
   !this.db.prepare('SELECT 1 FROM users WHERE id=? AND salt=?').get(row.id,row.salt))
   throw new AccountError('Benutzername oder Passwort ist falsch.',401);
  return {id:row.id,username:row.username};
 }
 isPasswordAdmin(id:string){
  return !!this.db.prepare('SELECT 1 FROM password_admins WHERE user_id=?').get(id);
 }
 requirePasswordAdmin(token:unknown){
  const user=this.session(token);
  if(!user||!this.isPasswordAdmin(user.id))throw new AccountError('Keine Berechtigung für die Spielerverwaltung.',403);
  return user;
 }
 resetPlayers(token:unknown){
  this.requirePasswordAdmin(token);
  return this.db.prepare(`SELECT u.id,u.username,r.expires_at AS expiresAt FROM users u
   LEFT JOIN password_resets r ON r.user_id=u.id AND r.expires_at>?
   WHERE NOT EXISTS (SELECT 1 FROM password_admins a WHERE a.user_id=u.id)
   ORDER BY u.username_key`).all(Date.now());
 }
 async manageReset(token:unknown,playerId:unknown,action:unknown,password:unknown){
  const admin=this.requirePasswordAdmin(token);
  if(typeof playerId!=='string'||(action!=='issue'&&action!=='revoke'))throw new AccountError('Ungültige Anfrage.');
  const verified=await this.login(admin.username,password);
  if(this.requirePasswordAdmin(token).id!==verified.id)throw new AccountError('Bitte erneut anmelden.',403);
  this.db.exec('BEGIN IMMEDIATE');
  try{
   // An account promoted while the admin was confirming must no longer be a target.
   if(!this.isPasswordAdmin(verified.id)||this.isPasswordAdmin(playerId))throw new AccountError('Keine Berechtigung für dieses Konto.',403);
   if(!this.db.prepare('SELECT 1 FROM users WHERE id=?').get(playerId))throw new AccountError('Spielerprofil nicht gefunden.',404);
   this.db.prepare('DELETE FROM password_resets WHERE user_id=?').run(playerId);
   const result:{code?:string;expiresAt:number|null}={expiresAt:null};
   if(action==='issue'){
    const raw=randomBytes(16).toString('hex');
    const digest=createHash('sha256').update(raw).digest('hex');
    result.expiresAt=Date.now()+15*60_000;
    this.db.prepare('INSERT INTO password_resets(user_id,code_hash,expires_at) VALUES(?,?,?)').run(playerId,digest,result.expiresAt);
    result.code=raw.match(/.{8}/g)!.join('-');
   }
   this.db.exec('COMMIT');
   return result;
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 async resetPassword(username:unknown,code:unknown,password:unknown){
  const v=credentials(username,password);
  if(typeof code!=='string'||code.length>80)throw invalidReset();
  const token=code.replace(/[\s-]/g,'').toLowerCase();
  if(!/^[a-f0-9]{32}$/.test(token))throw invalidReset();
  const digest=createHash('sha256').update(token).digest('hex');
  const account=this.db.prepare(`SELECT u.id FROM users u JOIN password_resets r ON r.user_id=u.id
   WHERE u.username_key=? AND r.code_hash=? AND r.expires_at>?`).get(v.key,digest,Date.now()) as {id:string}|undefined;
  if(!account)throw invalidReset();
  const salt=randomBytes(16).toString('hex'),hash=await derive(v.password,salt);
  // Recheck expiry and consume the same code under a write lock after the async hash.
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const consumed=this.db.prepare('DELETE FROM password_resets WHERE user_id=? AND code_hash=? AND expires_at>?')
    .run(account.id,digest,Date.now());
   if(consumed.changes!==1)throw invalidReset();
   const updated=this.db.prepare('UPDATE users SET salt=?,password_hash=? WHERE id=? AND username_key=?')
    .run(salt,hash.toString('hex'),account.id,v.key);
   if(updated.changes!==1)throw invalidReset();
   this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id);
   this.db.exec('COMMIT');
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 createSession(user:Account,now=Date.now()){
  const token=randomBytes(32).toString('base64url');
  this.db.prepare('DELETE FROM sessions WHERE expires_at<?').run(now);
  this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sessionHash(token),user.id,now+7*86400000);return token;
 }
 session(token:unknown,now=Date.now()):Account|undefined{
  if(typeof token!=='string'||token.length>128)return undefined;
  const row=this.db.prepare('SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(sessionHash(token),now) as Account|undefined;
  return row?{id:row.id,username:row.username}:undefined;
 }
 logout(token:unknown){if(typeof token==='string'&&token.length<=128)this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sessionHash(token));}
 close(){this.db.close();}
}
