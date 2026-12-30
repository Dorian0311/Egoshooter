import * as T from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {World} from '../shared/world';

export function fieldSearchlight(root:T.Group,world:World){
 const stand=world.boxes.find(b=>b.kind==='cover'&&b.x===8&&b.z===4.5);
 if(!stand||typeof window==='undefined')return;
 let closed=false,model:T.Group|undefined,drum:T.Object3D|undefined,yoke:T.Object3D|undefined;
 // Reserve the light before scene warmup. Keep a single shadowless spotlight.
 const lamp=new T.SpotLight(0xffe6bd,0,17,.174,.67,2);
 root.add(lamp,lamp.target);
 function release(group:T.Group){
  group.removeFromParent();
  const materials=new Set<T.Material>(),textures=new Set<T.Texture>();
  group.traverse(o=>{
   if(!(o instanceof T.Mesh))return;
   o.geometry.dispose();
   for(const material of Array.isArray(o.material)?o.material:[o.material])materials.add(material);
  });
  for(const material of materials){
   for(const value of Object.values(material))if(value instanceof T.Texture)textures.add(value);
   material.dispose();
  }
  for(const map of textures)map.dispose();
 }
 void new GLTFLoader().loadAsync('/shooter/models/field-1944/searchlight-60.glb').then(({scene})=>{
  if(closed){release(scene);return;}
  drum=scene.getObjectByName('Tilting_drum');
  yoke=scene.getObjectByName('Swivel_yoke');
  if(!drum||!yoke){release(scene);throw Error('Missing lamp pivot');}
  model=scene;
  model.position.set(stand.x,(stand.y??stand.h/2)+stand.h/2,stand.z);
  root.add(model);
  model.traverse(o=>{
   if(!(o instanceof T.Mesh))return;
   o.castShadow=o.receiveShadow=true;
   if(o.material.name==='Reflector'){
    o.material.emissive.set(0xffe7b6);
    o.material.emissiveIntensity=3.1;
   }
  });
  // The lens, pivot and light direction stay together as the drum tilts.
  drum.add(lamp,lamp.target);
  lamp.position.set(0,0,-.39);
  lamp.target.position.set(0,0,-6);
  lamp.intensity=320;
  update(0);
 }).catch(error=>{if(!closed)console.warn('Scheinwerfer nicht verfügbar.',error);});
 function update(seconds:number){
  if(!model||!drum||!yoke)return;
  yoke.rotation.y=1.11+.265*Math.sin(seconds*.31);
  drum.rotation.x=-.285+.068*Math.sin(seconds*.49+.5);
 }
 return {update,dispose(){
  closed=true;
  lamp.removeFromParent();lamp.target.removeFromParent();lamp.dispose();
  if(model)release(model);
 }};
}
