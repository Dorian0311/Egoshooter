import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Scene} from 'three';
import {parseSettings,goreLevels,type GoreLevel} from '../client/gameSettings';
import {createHitEffects} from '../client/hitEffects';
import {createBloodTrails} from '../client/bloodTrails';
import {getWorld} from '../shared/world';

test('legacy flags are dropped and valid intensity preferences survive loading',()=>{
 const legacy=parseSettings({reducedGore:true,goreLevel:'invalid'});
 assert.equal('reducedGore' in legacy,false);
 assert.equal(legacy.goreLevel,'Extrem');
 for(const goreLevel of goreLevels)assert.equal(parseSettings({goreLevel}).goreLevel,goreLevel);
});

for(const map of ['foundry','alpine','cologne','frontline','storm'] as const){
 test(map+' changes intensity without rebuilding the scene',()=>{
  const scene=new Scene();
  let level:GoreLevel='Extrem';
  const trails=createBloodTrails(scene,getWorld(map),()=>level);
  const hits=createHitEffects(scene,true,trails,()=>level);
  const counts=[];
  for(level of goreLevels){
   hits.clear();
   hits.emit({type:'hit',id:'test',point:[0,1,0]});
   counts.push(hits.stats().particles);
  }
  assert.deepEqual(counts,[24,36,48,72]);
  for(let i=0;i<20;i++)hits.emit({type:'sever',id:'test',point:[0,1,0],bodyPart:'head'});
  assert.ok(hits.stats().particles<=256);
  hits.update(.016);
  trails.update(.016);
  hits.dispose();trails.dispose();
  assert.equal(scene.children.length,0);
 });
}
