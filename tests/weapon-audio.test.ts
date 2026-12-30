import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {weapons,SHOTGUN_ID} from '../shared/weapons';
import {gunProfiles,isGunVoice,reloadCues,weaponAudioDuration,weaponAudioUrl,weaponClip,weaponVoices} from '../client/weaponAudio';
import {weaponSound} from '../client/battleAudio';
import {designSound} from '../client/battleSoundDesign';

const pcm=readFileSync(new URL('../public'+weaponAudioUrl,import.meta.url));
const rate=48000;

test('all weapon and handling takes fill a single seekable 48 kHz mono bank with headroom',()=>{
 assert.equal(pcm.toString('ascii',0,4),'RIFF');
 assert.equal(pcm.toString('ascii',8,12),'WAVE');
 assert.equal(pcm.readUInt16LE(20),1);
 assert.equal(pcm.readUInt16LE(22),1);
 assert.equal(pcm.readUInt32LE(24),rate);
 assert.equal(pcm.readUInt16LE(34),16);
 assert.equal(pcm.toString('ascii',36,40),'data');
 assert.equal(pcm.readUInt32LE(40),pcm.length-44);
 assert.equal(Math.round(weaponAudioDuration*rate)*2,pcm.length-44);
 const names=new Set<string>([...weaponVoices,'saw-bite','equip']);
 for(const name of weaponVoices)for(const [,key] of reloadCues(name,0))names.add(key);
 const regions:{from:number;to:number}[]=[],fingerprints=new Set<string>();
 for(const name of names){
  const clip=weaponClip(name);assert.ok(clip,name);
  if(isGunVoice(name))assert.equal(clip.takes,4,name);
  for(let i=0;i<clip.takes;i++){
   const from:number=Math.round(rate*(clip.start+i*clip.length));
   const to:number=from+Math.round(rate*clip.length);
   const sound=pcm.subarray(44+from*2,44+to*2);
   assert.equal(sound.length,(to-from)*2,name);
   assert.equal(sound.readInt16LE(0),0,name);assert.equal(sound.readInt16LE(sound.length-2),0,name);
   let energy=0,peak=0,onset=Infinity;
   for(let j=0;j<sound.length;j+=2){
    const value=sound.readInt16LE(j)/32768;
    peak=Math.max(peak,Math.abs(value));energy+=value*value;
    if(Math.abs(value)>.05)onset=Math.min(onset,j/(2*rate));
   }
   assert.ok(peak>.5&&peak<.90&&Math.sqrt(energy/(to-from))>.013,name);
   if(isGunVoice(name))assert.ok(onset<.005,name);
   fingerprints.add(sound.subarray(0,rate/10).toString('base64'));
   regions.push({from,to});
  }
 }
 assert.equal(fingerprints.size,regions.length);
 let offset=0;
 for(const {from,to} of regions.sort((a,b)=>a.from-b.from)){assert.equal(from,offset);offset=to;}
 assert.equal(offset*2+44,pcm.length);
});

test('each weapon has its own sound even when recordings are unavailable',()=>{
 const fallback=new Set<string>();
 for(const [id,weapon] of weapons.entries()){
  const name=weaponSound(id,weapon.name);
  assert.ok(weaponClip(name),weapon.name);
  assert.equal(isGunVoice(name),weapon.reload>0,weapon.name);
  fallback.add(Buffer.from(designSound(name,48000,1).buffer).toString('base64'));
 }
 assert.equal(fallback.size,weapons.length);
});

test('handling cues follow each reload and only replace the empty chambers',()=>{
 const signatures=new Set<string>();
 for(const name of weaponVoices){
  const cues=reloadCues(name,0);
  if(!isGunVoice(name)){assert.equal(cues.length,0);continue;}
  let last=0;
  for(const [at,key,gain,rate] of cues){
   assert.ok(at>last&&at<1&&gain>0&&gain<1&&rate>0&&weaponClip(key),name);last=at;
  }
  signatures.add(cues.map(([,key])=>key).join(','));
 }
 assert.equal(signatures.size,Object.keys(gunProfiles).length);
 const shotgun=weaponSound(SHOTGUN_ID);
 for(const ammo of [0,1,2]){
  for(const part of ['brass','round'])assert.equal(reloadCues(shotgun,ammo).filter(([,key])=>key===part).length,2-ammo);
 }
 assert.equal(reloadCues(shotgun,2).length,0);
});
