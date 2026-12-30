import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getWorld} from '../shared/world';
import {bakeMillFloor} from '../client/foundryLighting';
import {bakeMillWear,millScuffs} from '../client/millFinishes';

const world=getWorld('foundry');

test('mill traffic and furnace residue share only the unused alpha of the floor bake',()=>{
 const map=bakeMillFloor(world);
 try{
  const {data,width}=map.image;
  assert.ok(data instanceof Uint8Array);
  const original=data.slice();
  bakeMillWear(map);
  for(let i=0;i<data.length;i+=4){
   if(data[i]!==original[i]||data[i+1]!==original[i+1]||data[i+2]!==original[i+2])assert.fail('floor lighting changed');
  }
  const at=(x:number,z:number)=>data[4*(Math.floor((x/75+.5)*width)+width*Math.floor((z/75+.5)*width))+3];
  assert.ok(at(-16,.76)<105,'cart wheel');
  assert.ok(at(-16,.96)>140,'polished edge');
  assert.equal(at(-16,0),128);
  for(const s of [-1,1]){
   assert.ok(at(s*1.65,0)<80,'ladle deposit');
   for(const z of [-4.6,0,4.6])assert.ok(at(s*35.2,z)<90,'hearth residue');
   assert.equal(at(s*8,-4.5),128,'no vehicle path through cover');
   assert.equal(at(0,s*20),128,'workshop');
  }
  const first=data.slice();
  bakeMillWear(map);
  assert.ok(data.every((v,i)=>first[i]===v),'floor marks must stay in place between sessions');
 }finally{map.dispose();}
});

test('scuffs stay coplanar with the floor, rail heads, repaired bins and perimeter steel',()=>{
 const scuffs=millScuffs(world);
 try{
  const bins=world.boxes.filter(b=>b.kind==='cover');
  let triangles=0;
  for(const geometry of scuffs.values()){
   const p=geometry.getAttribute('position'),n=geometry.getAttribute('normal');
   assert.equal(geometry.getAttribute('uv').count,p.count);
   triangles+=geometry.getIndex()!.count/3;
   for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    if(n.getY(i)>.99){
     const rail=Math.abs(Math.abs(z)-1.42)<.05&&Math.abs(y-.041)<.001;
     assert.ok(rail||y>0&&y<.004);
    }else if(Math.max(Math.abs(x),Math.abs(z))>36){
     assert.ok(n.getX(i)*x+n.getZ(i)*z<0,'wall marks face the playable space');
    }else{
     assert.ok(bins.some(b=>Math.abs(x-b.x)<=b.w/2+.005&&Math.abs(z-b.z)<=b.d/2+.005&&y>0&&y<=b.h));
    }
   }
  }
  assert.ok(triangles>0&&triangles<4000);
 }finally{for(const g of scuffs.values())g.dispose();}
});
