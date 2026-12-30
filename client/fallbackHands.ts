import * as T from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {applyHandMaterials,sleeveColour} from './handMaterials';
import type {MapId} from '../shared/world';
import type {UniformId} from '../shared/uniforms';
import {reloadEnvelope} from './viewmodel';
import {createViewmodelArms} from './viewmodelArms';

/** Anatomical hands for the existing pistol / French weapon placeholders.
 * Parent is the camera's weapon group, so ADS/recoil/bob apply consistently.
 * update returns true only when the replacement is loaded AND visible.
 */
export function createFallbackHands(weapon:T.Group,gloved=false){
  const root=new T.Group();root.name='fallback-anatomical-hands';root.visible=false;
  root.position.set(.24,-.23,-.4);root.rotation.y=Math.PI;weapon.add(root);
  let disposed=false,loaded=false,pending=false,index=0,reloadProgress=0;
  let cloth:T.MeshStandardMaterial|undefined;
  let arms:ReturnType<typeof createViewmodelArms>|undefined,aimBlend=0;
  const parts:{object:T.Object3D;rest:T.Vector3;left:boolean}[]=[];
  function release(object:T.Object3D){
    const materials=new Set<T.Material>(),geometries=new Set<T.BufferGeometry>();
    object.traverse(o=>{if(o instanceof T.Mesh){geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);}});
    geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());
  }
  async function load(){
    if(pending||loaded||disposed)return;pending=true;
    try{
      const {scene}=await new GLTFLoader().loadAsync('/shooter/models/viewmodel-hands.glb');
      if(disposed){release(scene);return;}
      cloth=applyHandMaterials(scene,0x292d30,gloved).cloth;
      scene.traverse(object=>{
        object.layers.mask=weapon.layers.mask;
        if(object instanceof T.Mesh){object.castShadow=true;object.receiveShadow=true;}
        if(/^(hand-|view-sleeve-)[lr]$/.test(object.name))parts.push({object,rest:object.position.clone(),left:object.name.endsWith('-l')});
      });
      arms=createViewmodelArms(scene);root.add(scene);loaded=true;
    }catch(error){console.warn('Fallback hands unavailable',error);}
    // A failed asset must not trigger a new HTTP request on every animation frame.
  }
  function pose(){
    const reload=reloadEnvelope(reloadProgress);
    for(const part of parts){
      part.object.position.copy(part.rest);
      // One-handed pistol stance; support grip moves back to the SMG magwell.
      part.object.visible=!(part.left&&index===1);
      if(part.left){part.object.position.z-=index===2?.14:0;part.object.position.y-=reload*.16;}
      else if(index===1)part.object.position.z-=.05;
    }
    arms?.update(aimBlend);
  }
  return {
    update(weaponIndex:number,team:'de'|'fr',map:MapId,visible:boolean,uniform?:UniformId){
      if(disposed)return false;index=weaponIndex;
      if(visible)void load();
      root.visible=visible&&loaded;
      cloth?.color.set(sleeveColour(team,map,uniform));
      pose();return root.visible;
    },
    animatePose(progress:number,aim=0){reloadProgress=progress;aimBlend=aim;pose();},
    dispose(){disposed=true;root.visible=false;release(root);root.removeFromParent();parts.length=0;},
  };
}
