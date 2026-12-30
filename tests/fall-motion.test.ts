import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makePlayer} from '../shared/game';
import {createHuman} from '../client/humanoid';
import {headshotPose} from '../client/headshotAnimation';

const data={
 ...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
 motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8')),
 coat:JSON.parse(readFileSync('public/shooter/characters/greatcoat/foundry.json','utf8')),
};

// Sample the rendered workwear as well as the skeleton. An ankle position
// alone cannot tell whether the heel clips the floor as the foot rolls.
function surface(mesh:T.SkinnedMesh,include:(x:number,y:number)=>boolean){
 const pos=mesh.geometry.getAttribute('position'),point=new T.Vector3();
 const indices=Array.from(new Set(mesh.geometry.getIndex()!.array)).filter(i=>include(pos.getX(i),pos.getY(i)));
 assert.ok(indices.length);
 return ()=>{
  let y=Infinity;
  for(const i of indices)y=Math.min(y,mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld).y);
  return y;
 };
}

test('foundry boots stay supported and the body settles into its cached pose regardless of stride and yaw',t=>{
 t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
 const fabric=new T.MeshStandardMaterial();
 t.after(()=>fabric.dispose());
 for(const [team,speed,steps,crouching] of [['fr',0,94,false],['de',6.2,88,false],['fr',6.2,94,false],['de',1.8,94,true]] as const){
  const player=makePlayer('crew-'+steps,'Test',team);
  Object.assign(player,{x:0,z:0,yaw:0,grounded:true,crouching,sprinting:speed>5,uniform:team==='fr'?'foundry-rust':'foundry-blue'});
  const rig=createHuman(data,team,'foundry',fabric,player.uniform,false,player.id);
  const template=createHuman(data,team,'foundry',fabric,player.uniform,false,player.id,'remains');
  t.after(()=>{rig.dispose();template.dispose();});
  const mount=new T.Group(),yaw=team==='fr'?-.73:2.41;
  mount.add(rig.group);
  const [body,jacket,trousers]=rig.group.children.filter((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh);
  const soles=surface(trousers,(_,y)=>y<.22),back=surface(jacket,(x,y)=>Math.abs(x)<.3&&y>1.28);
  const hands=surface(body,(x,y)=>Math.abs(x)>.32&&y<1.10),head=surface(body,(_,y)=>y>1.55);
  const knees=['L','R'].map(s=>rig.group.getObjectByName('lowerleg01.'+s)!);
  for(let i=0;i<steps;i++){
   player.z-=speed/60;mount.position.z=player.z;
   rig.update(player,i*1000/60,1/60);mount.updateMatrixWorld(true);
  }
  const last=knees.map(k=>k.quaternion.clone());
  player.hp=0;
  let before=0,impact=0,rebound=0;
  for(let i=0;i<=44;i++){
   const pose=headshotPose(i/60,false);
   rig.group.userData.fallProgress=pose.fall;
   mount.rotation.set(0,yaw,0);mount.rotateX(pose.fall*Math.PI/2+pose.recoil);
   mount.position.y=.25*pose.fall;
   rig.update(player,(steps+i)*1000/60,1/60);mount.updateMatrixWorld(true);
   const y=soles();
   assert.ok(y>-.008&&y<(i<18?.07:.012),team+' '+speed+' boot height at '+i+' = '+y);
   for(const [side,k] of knees.entries()){
    assert.ok(last[side].angleTo(k.quaternion)<(i===0?.00001:.24),'knee jump at '+i);
    last[side].copy(k.quaternion);
   }
   if(i>=32){
    const floor=Math.min(back(),hands(),head());
    assert.ok(floor>-.007,'surface below floor at '+i+' = '+floor);
    if(i===35)before=head();
    if(i===37)impact=head();
    if(i===39)rebound=head();
    if(i===44)assert.ok(head()<.03&&hands()<.02&&back()<.015);
   }
  }
  assert.ok(before>impact+.08&&rebound>impact+.01);
  template.update(player,0,1/60);
  for(const name of ['root','spine02','spine04','head','foot.L','foot.R','lowerleg01.L','lowerleg01.R','wrist.L','wrist.R']){
   const a=rig.group.getObjectByName(name)!,b=template.group.getObjectByName(name)!;
   assert.ok(a.quaternion.angleTo(b.quaternion)<.00001&&a.position.distanceTo(b.position)<.00001,name+' changes on handoff');
  }
 }
});
