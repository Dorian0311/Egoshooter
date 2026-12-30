import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {Game,makePlayer} from '../shared/game';
import {validUniform} from '../shared/uniforms';
import {getWorld} from '../shared/world';
import {createHuman} from '../client/humanoid';
import {foundryVariant} from '../client/foundryFighter';
import {handSurface} from '../client/gripSurfaces';
import {createBloodTrails} from '../client/bloodTrails';
import {createRemainsScene} from '../client/remainsScene';
import {createHitEffects} from '../client/hitEffects';
import {detailQuality,parseGraphicsQuality,renderPixelRatio,initialResolutionScale} from '../client/graphicsSettings';

const world=getWorld('foundry');

test('work gloves share grain across weapons but own their GPU handles',()=>{
 const a=handSurface(true),b=handSurface(true),plain=handSurface();
 try{
  assert.equal(a.map?.name,'foundry-glove');
  assert.notEqual(a.map,b.map);assert.equal(a.map?.source,b.map?.source);
  assert.equal(a.bumpMap,a.map);assert.equal(plain.name,'viewmodel-skin');
 }finally{a.dispose();b.dispose();plain.dispose();}
});

function startFoundry(){
 const game=new Game('MILL13',600000,'foundry',()=>.5,{kind:'solo',mode:'survival'});
 const human=game.add('human','Test');
 game.operation.configureBots();
 for(const p of game.state.players)game.ready(p.id,true,1000);
 game.tick(4000);
 return {game,human};
}

test('both foundry shelters share a canvas map and keep three material batches apiece',()=>{
 const {game}=startFoundry();
 const scene=new T.Scene(),props=createRemainsScene(scene,new T.PerspectiveCamera(),new T.Group(),'foundry',()=>undefined);
 let releases=0;
 try{
  props.sync(game.state);
  const tents=scene.getObjectsByProperty('name','first-aid-tent');
  assert.equal(tents.length,2);
  const cloth=tents.map(tent=>{
   assert.equal(tent.children.length,3);
   const mesh=tent.children[1] as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;
   assert.equal(mesh.material.map?.name,'foundry-tent-canvas');
   return mesh.material.map!;
  });
  assert.equal(cloth[0],cloth[1]);
  cloth[0].addEventListener('dispose',()=>releases++);
 }finally{props.dispose();}
 assert.equal(releases,1);
});

test('foundry sends 40 attackers in five waves with five-second breaks',()=>{
 const {game,human}=startFoundry();
 let now=4000;
 assert.equal(human.uniform,'foundry-blue');
 assert.equal(game.state.npcs.length,0);
 assert.ok(!validUniform('foundry-blue','fr','foundry')&&!validUniform('foundry-rust','fr','storm'));
 const operation=game.state.operation;
 for(const wave of [1,2,3,4,5]){
  assert.equal(operation.wave,wave);
  assert.equal(operation.remaining,wave*2+2);
  for(let batch=0;operation.remaining&&batch<6;batch++){
   for(const p of game.state.players.filter(p=>p.kind==='bot'&&p.hp>0)){
    assert.equal(p.uniform,'foundry-rust');
    p.protectedUntil=0;
    game.operation.damage(p,human.id,0,100,'body',[p.x,1.2,p.z]);
   }
   game.tick(now+=5100);
  }
  assert.equal(operation.completedWaves,wave);
  if(wave<5){
   assert.equal(operation.nextWaveAt,now+5000);
   game.tick(now+=5000);
  }
 }
 assert.equal(human.kills,40);assert.equal(operation.result,'success');
});

test('foundry rig retains hands, feet and fingers and keeps the support ankle under control',t=>{
 const data=JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8'));
 data.motion=JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8'));
 data.coat=JSON.parse(readFileSync('public/shooter/characters/greatcoat/foundry.json','utf8'));
 t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
 const player=makePlayer('probe','Test','fr',0,world);
 const human=createHuman(data,'fr','foundry',new T.MeshStandardMaterial(),player.uniform);
 try{
  for(const side of ['L','R'])for(const name of ['upperarm01','lowerarm01','wrist','finger3-2','upperleg01','lowerleg01','foot']){
   assert.ok(human.group.getObjectByName(name+'.'+side));
  }
  const mesh=human.group.children.find(o=>o instanceof T.SkinnedMesh) as T.SkinnedMesh;
  assert.ok(mesh.geometry.hasAttribute('color'));
  assert.ok(Array.isArray(mesh.material)&&mesh.material[0] instanceof T.MeshStandardMaterial&&mesh.material[1] instanceof T.MeshStandardMaterial);
  assert.equal(mesh.material[1].bumpMap?.name,'foundry-skin');
  const clothes=human.group.children.filter(o=>o instanceof T.SkinnedMesh&&o!==mesh) as T.SkinnedMesh[];
  assert.equal(clothes.length,2);
  for(const item of clothes){
   assert.ok(item.geometry.hasAttribute('color'));
   assert.ok(item.material instanceof T.MeshStandardMaterial&&item.material.map&&item.material.normalMap);
   assert.equal(item.skeleton,mesh.skeleton);
   assert.equal(item.geometry.getAttribute('position').count,item.geometry.getAttribute('skinWeight').count);
  }
  assert.ok(human.group.getObjectByName('foundry-hair'));
  assert.equal(new Set(['crew-0','crew-1','crew-2'].map(foundryVariant)).size,3);
  const vertex=mesh.geometry.getAttribute('position');
  human.update(player,300,1/60);
  const open=vertex.array.slice();
  human.update(player,3305,1/60);
  assert.ok(open.some((v:number,i:number)=>v!==vertex.array[i]));
  human.update(player,3600,1/60);
  assert.ok(open.every((v:number,i:number)=>v===vertex.array[i]));
  const eye=human.group.getObjectByName('eye.L')!,foot=human.group.getObjectByName('foot.L')!;
  const previous=new T.Vector3(),position=new T.Vector3();
  for(const speed of [3.6,6.2]){
   Object.assign(player,{x:0,z:0,yaw:0,grounded:true,sprinting:speed>5});
   let slip=0,contacts=0;
   for(let frame=0;frame<180;frame++){
    player.z-=speed/60;human.group.position.z=player.z;
    human.update(player,frame*1000/60,1/60);
    foot.getWorldPosition(position);
    if(frame>60&&Math.max(previous.y,position.y)<.137){
     slip+=Math.hypot(previous.x-position.x,previous.z-position.z);contacts++;
    }
    previous.copy(position);
    if(frame>60)assert.ok(eye.getWorldPosition(position).y>(speed>5?1.44:1.49));
   }
   assert.ok(contacts>18);
   assert.ok(slip*60/contacts<(speed>5?1.8:1.25),`drift at ${speed} m/s: ${slip*60/contacts}`);
  }
  const hips=human.group.getObjectByName('root')!,knee=human.group.getObjectByName('lowerleg01.L')!;
  const standing=hips.position.y,start=knee.quaternion.clone();
  player.hp=0;
  human.group.userData.fallProgress=0;human.update(player,3010,1/60);
  assert.ok(knee.quaternion.angleTo(start)<.001);
  human.group.userData.fallProgress=.5;human.update(player,3300,1/60);
  const folded=knee.quaternion.clone();
  assert.ok(hips.position.y<standing-.12);
  human.group.userData.fallProgress=1;human.update(player,3600,1/60);
  assert.ok(knee.quaternion.angleTo(folded)>.1);
  player.hp=100;human.update(player,3700,1/60);
  assert.ok(eye.getWorldPosition(position).y>1.4);
 }finally{human.dispose();}
});

test('foundry hit spray reaches cover, pools grow, marks stay bounded and clear on reset',()=>{
 const scene=new T.Scene(),trails=createBloodTrails(scene,world),fx=createHitEffects(scene,true);
 const direction=new T.Vector3(1,0,0),point:[number,number,number]=[6,.7,4.5];
 const spray=scene.getObjectByName('blood-spray') as T.InstancedMesh,pools=scene.getObjectByName('blood-pools') as T.InstancedMesh;
 const hit={type:'hit',id:'review',point} as const;
 trails.impact(hit,direction);assert.equal(spray.count,2);
 fx.emit(hit);assert.equal(fx.stats().particles,48);
 for(let i=0;i<60;i++)trails.impact({...hit,type:'kill'},direction,{x:6,z:4.5,uniform:'foundry-rust',yaw:Math.PI/2});
 assert.equal(pools.count,48);
 const matrix=new T.Matrix4(),scale=()=>{pools.getMatrixAt(0,matrix);return new T.Vector3().setFromMatrixColumn(matrix,0).length();};
 const initial=scale();trails.update(4);assert.ok(scale()>initial*5);
 assert.ok(Math.abs(matrix.elements[12]-7.04)<.001);
 trails.clear();assert.equal(pools.count+spray.count,0);
 trails.dispose();fx.dispose();assert.equal(scene.children.length,0);
});

test('foundry mist tracks render height and particle identity while batches stay bounded',()=>{
 const scene=new T.Scene(),fx=createHitEffects(scene,true);
 const [drops,fragments,mist]=fx.batches;
 const impact={type:'kill',id:'review',hitZone:'head',point:[0,1.65,0] as [number,number,number]} as const;
 fx.emit(impact);
 assert.equal(fx.stats().particles,116);
 assert.equal(mist.geometry.drawRange.count,18);
 assert.ok(drops.count>fragments.count*6);
 const seeds=mist.geometry.getAttribute('seed');
 const before=seeds.getX(3),start=mist.geometry.getAttribute('particleSize').getX(3);
 fx.update(.125);
 assert.equal(seeds.getX(3),before);
 assert.ok(mist.geometry.getAttribute('particleSize').getX(3)>start);
 for(const height of [1080,2160]){
  const renderer={getCurrentViewport:(v:T.Vector4)=>v.set(0,0,height*16/9,height)} as T.WebGLRenderer;
  mist.onBeforeRender(renderer,scene,new T.Camera(),mist.geometry,mist.material,new T.Group());
  assert.equal(mist.material.uniforms.height.value,height);
 }
 for(let i=0;i<5;i++)fx.emit(impact);
 assert.deepEqual(fx.stats(),{particles:256,drawCalls:3});
 fx.clear();assert.ok(fx.batches.every(b=>!b.visible));
 fx.dispose();assert.equal(scene.children.length,0);
});

test('4K supersamples 16:9 windows, respects the pixel ceiling and retains Ultra detail',()=>{
 assert.equal(parseGraphicsQuality('uhd'),'uhd');assert.equal(detailQuality('uhd'),'ultra');
 for(const width of [1280,1600,1920,2560,3840,7680]){
  const h=width*9/16,ratio=renderPixelRatio('uhd',1,width,h);
  assert.equal(width*ratio,3840);assert.equal(h*ratio,2160);
  assert.equal(initialResolutionScale('uhd',ratio,width,h),1);
 }
 for(const [w,h]of [[3440,1440],[1845,1447],[900,1600]]){
  assert.ok(w*h*renderPixelRatio('uhd',3,w,h)**2<=3840*2160+1);
 }
});
