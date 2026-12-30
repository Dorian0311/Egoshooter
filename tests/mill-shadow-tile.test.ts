import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {millShadowRegion} from '../client/millShadowRegion';
import {millShadowTile} from '../client/millShadowTile';

function setup(){
 const world=new T.Scene(),camera=new T.PerspectiveCamera(),sun=new T.DirectionalLight();
 const map=new T.WebGLRenderTarget(6144,6144);
 map.depthTexture=new T.DepthTexture(6144,6144,T.UnsignedIntType);
 map.scissorTest=true;map.scissor.set(2211,1827,982,785);
 sun.shadow.map=map;world.add(sun,sun.target);
 const walls=Array.from({length:10},()=>new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial()));
 const door=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial(),1);
 for(const m of [...walls,door]){world.add(m);m.castShadow=true;}
 const region=millShadowRegion();
 function update(){
  world.updateMatrixWorld(true);sun.shadow.updateMatrices(sun);
  return region.update(world,camera,sun.shadow.getFrustum(),sun.shadow.matrix,120,6144);
 }
 update();update();
 const draws:string[]=[],blits:number[][]=[],binding=new Map<number,unknown>();
 const gl={
  FRAMEBUFFER:1,READ_FRAMEBUFFER:2,DRAW_FRAMEBUFFER:3,COLOR_BUFFER_BIT:4,DEPTH_BUFFER_BIT:8,NEAREST:16,FRAMEBUFFER_COMPLETE:1,
  bindFramebuffer:(slot:number,value:unknown)=>binding.set(slot,value),checkFramebufferStatus:()=>1,
  blitFramebuffer:(...args:number[])=>{blits.push(args);if(fail)throw Error('copy aborted');},
 };
 let current:T.WebGLRenderTarget|null=null,fail=false,scissor=true;
 const clear=()=>draws.push('clear');
 const draw=(_:T.Light[],scene:T.Scene)=>{
  current=map;renderer.clear();
  draws.push([scene.children.includes(walls[0])&&walls[0].castShadow?'walls':'',
   scene.children.includes(door)&&door.castShadow?'gate':''].join(''));
  current=null;
 };
 const renderer={
  getContext:()=>gl,getRenderTarget:()=>current,setRenderTarget:(rt:T.WebGLRenderTarget|null)=>{current=rt;},
  clear,state:{setScissorTest:(enabled:boolean)=>{scissor=enabled;}},
  properties:{get:(target:T.WebGLRenderTarget)=>({__webglFramebuffer:target})},
  shadowMap:{render:draw,type:T.PCFSoftShadowMap,needsUpdate:true,enabled:true},
 } as unknown as T.WebGLRenderer;
 const tile=millShadowTile(renderer,world,sun,region);
 function frame(){
  update();
  tile.begin(sun.shadow.getFrustum());
  try{renderer.shadowMap.render([sun],world,camera);}finally{tile.end();}
 }
 return {tile,renderer,frame,walls,door,draws,blits,binding,map,draw,clear,setFail(){fail=true;},scissor:()=>scissor};
}

test('reuse a static shadow tile until the footprint escapes or a fixed caster moves',()=>{
 const {tile,renderer,frame,walls,door,draws,blits,binding,map,draw}=setup();
 const rect=map.scissor.clone();
 frame();frame();
 assert.deepEqual(draws,['clear','walls','gate','gate']);
 assert.deepEqual(blits[0].slice(4),[0,0,2048,2048,12,16]);
 assert.deepEqual(blits[1].slice(4),[2211,1827,3193,2612,12,16]);
 assert.ok(map.scissor.equals(rect)&&walls.every(w=>w.castShadow)&&door.castShadow);
 assert.equal(binding.get(2),map);assert.equal(binding.get(3),map);
 map.scissor.x=0;frame();
 assert.equal(blits[2][6],2048);
 walls[1].position.z=4;frame();
 assert.equal(blits[3][6],2048);
 map.scissor.z=2130;frame();
 assert.equal(blits.length,4);assert.equal(draws.at(-1),'wallsgate');
 tile.dispose();assert.equal(renderer.shadowMap.render,draw);
});

test('restore GPU state and normal caster flags if shadow transfer fails',()=>{
 const {tile,renderer,frame,walls,door,binding,map,clear,setFail,scissor}=setup();
 const rect=map.scissor.clone();
 setFail();
 assert.throws(frame,/copy aborted/);
 assert.equal(binding.get(3),map);
 assert.equal(renderer.clear,clear);assert.ok(scissor());
 assert.ok(map.scissor.equals(rect)&&walls.every(w=>w.castShadow)&&door.castShadow);
 tile.dispose();
});
