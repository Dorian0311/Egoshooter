import * as T from 'three';
import {handSurface,projectGripSkin,sleeveSurface} from './gripSurfaces';
import {uniforms,type UniformId} from '../shared/uniforms';
import {isTimeTravel} from '../shared/combatMaps';
import type {MapId} from '../shared/world';

// One colour for the equipped and transitional hand models. A weapon
// switch must not change the cut or colour of the player's uniform.
export function sleeveColour(team:'de'|'fr',map:MapId,uniform?:UniformId):T.ColorRepresentation{
  if(map==='foundry')return team==='de'?0x496074:0x744a3d;
  if(isTimeTravel(map)&&uniform&&uniforms[uniform])return uniforms[uniform].color;
  return team==='de'?0x292d30:map==='alpine'?0x303b4a:0x62624b;
}

/** One skin and one cloth material per owned model, shared by both sides. */
export function applyHandMaterials(root:T.Object3D,sleeveColor:T.ColorRepresentation,gloved=false){
  let skin:T.MeshStandardMaterial|undefined,cloth:T.MeshStandardMaterial|undefined;
  const old=new Set<T.Material>();
  root.traverse(o=>{
    if(!(o instanceof T.Mesh))return;
    const isSkin=o.name.startsWith('hand-'),isCloth=o.name.startsWith('view-sleeve-');
    if(!isSkin&&!isCloth)return;
    for(const m of Array.isArray(o.material)?o.material:[o.material])old.add(m);
    if(isSkin){
      skin??=handSurface(gloved);o.material=skin;
      projectGripSkin(o.geometry);
    }else{
      cloth??=sleeveSurface(sleeveColor,o.geometry,gloved);o.material=cloth;
      if(gloved)o.userData.workSleeve=true;
    }
  });
  // Some source materials can also be referenced by non-hand meshes.
  const retained=new Set<T.Material>();
  root.traverse(o=>{if(o instanceof T.Mesh)for(const m of Array.isArray(o.material)?o.material:[o.material])retained.add(m);});
  for(const m of old)if(!retained.has(m))m.dispose();
  return {skin,cloth};
}
