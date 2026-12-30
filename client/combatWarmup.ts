import * as T from 'three';
import {createMillKnife} from './millKnife';
import {acquireWorldShotgun} from './millShotgun';
import {createAbdominalEffect} from './abdominalEffect';
import {createMillStain,prepareMillFabric} from './millStains';
import {createWoundFlow} from './woundFlow';
import {acquireWoundMaterial} from './woundSurfaces';

// A zero-instance draw reaches the program cache but skips WebGL's
// indexed instanced draw. Submit one dormant record behind the loading
// screen, restoring counts and visibility before simulation resumes.
export function withIdleEffects(objects:readonly T.Object3D[],draw:()=>void){
 const restore:(()=>void)[]=[];
 try{
  for(const object of objects){
   if(object.visible)continue;
   object.visible=true;
   restore.push(()=>{object.visible=false;});
   if(object instanceof T.InstancedMesh&&object.count===0&&object.instanceMatrix.count>0){
    object.count=1;
    restore.push(()=>{object.count=0;});
   }
   if(object instanceof T.Points&&object.geometry.drawRange.count===0&&object.geometry.getAttribute('position')?.count){
    const {start}=object.geometry.drawRange;
    object.geometry.setDrawRange(0,1);
    restore.push(()=>object.geometry.setDrawRange(start,0));
   }
  }
  draw();
 }finally{for(const reset of restore)reset();}
}

// The first impact changes shader variants: animated cloth becomes a
// rigid surface, while the lining and the stain can each be either kind.
// Borrow the actual attributes, textures and palettes for the upload.
// Never reparent, modify or dispose a live actor's resources here.
export function prepareCombatMaterials(){
 const group=new T.Group(),knife=createMillKnife(),stain=createMillStain(0,'scatter');
 const abdomen=createAbdominalEffect(0),fluid=createWoundFlow('head',0,true);
 const wound=acquireWoundMaterial(),shotgun=acquireWorldShotgun();
 group.name='combat-warmup';
 group.add(knife.group,stain.group,abdomen.group,fluid.mesh,shotgun.object);
 let disposed=false;
 function upload(renderer:Pick<T.WebGLRenderer,'initTexture'>){
  if(!disposed)for(const map of stain.dyeMaps)renderer.initTexture(map);
 }
 function preparePoses(actors:readonly T.Group[]){
  const poses=new T.Group(),rigs=new Set<string>();
  // Exercise the same active buffers as the first impact. Both simulated
  // endpoints belong to this isolated group and are discarded after upload.
  fluid.update(group,0,-1,knife.group);
  fluid.update(group,.033,-1,knife.group);
  fluid.update(group,.091,-1,knife.group);
  let bound=false;
  for(const root of actors){
   const front=prepareMillFabric(root);
   if(front&&!rigs.has('mill')){
    abdomen.setSupport(front);
    abdomen.update(.02,1/60,-1.04);abdomen.update(.13,1/60,-1.04);
   }
   const kind=root.userData.millKit?'mill':root.userData.fieldUniform?'field':'other';
   if(rigs.has(kind))continue;
   root.traverse(o=>{
    if(!(o instanceof T.SkinnedMesh)||o.userData.nonAnatomic)return;
    rigs.add(kind);
    const rigid=new T.Mesh(o.geometry,o.material);
    rigid.receiveShadow=true;
    poses.add(rigid);
    if(bound||!o.geometry.hasAttribute('uv')||!o.geometry.hasAttribute('skinWeight'))return;
    bound=true;
    const dye=stain.dye();
    for(const material of [dye,wound.material]){
     const live=new T.SkinnedMesh(o.geometry,material);
     live.bindMode=o.bindMode;live.bind(o.skeleton,o.bindMatrix);
     live.receiveShadow=true;
     if(material===wound.material){
      live.name='lining-warmup';live.castShadow=true;live.frustumCulled=false;
      live.customDepthMaterial=wound.uploadDepth();
     }
     poses.add(live);
    }
    const dry=new T.Mesh(o.geometry,dye);dry.receiveShadow=true;poses.add(dry);
   });
  }
  group.add(poses);
  return poses;
 }
 function detach(){
  group.removeFromParent();group.clear();
 }
 function dispose(){
  if(disposed)return;
  disposed=true;detach();
  knife.dispose();stain.dispose();abdomen.dispose();fluid.dispose();wound.release();shotgun.release();
 }
 return {group,preparePoses,upload,detach,dispose};
}
