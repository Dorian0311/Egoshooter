import * as T from 'three';

function opaque(material:T.Material){
 return !material.transparent&&!material.alphaTest&&!material.alphaHash&&!material.clipShadows&&
  !('displacementMap' in material&&material.displacementMap);
}

// WebGLShadowMap normally alternates one MeshDepthMaterial between rigid,
// skinned and instanced meshes. Each switch forces WebGLRenderer.getProgram
// to rebuild the parameter list and cache key, even for an already linked
// program. Leave rigid casters on Three's material and isolate the other
// vertex formats. Three still supplies the side, textures and draw groups.
export function foundryCasterMaterials(){
 const materials=new Map<string,T.MeshDepthMaterial>();
 const assigned=new Map<T.Mesh,{depth:T.MeshDepthMaterial;uses:number}>();
 function release(mesh:T.Mesh,depth:T.MeshDepthMaterial){
  if(mesh.customDepthMaterial===depth)delete mesh.customDepthMaterial;
  assigned.delete(mesh);
 }
 function registerCasters(root:T.Object3D){
  const registered:T.Mesh[]=[];
  root.traverse(mesh=>{
   if(!(mesh instanceof T.SkinnedMesh||mesh instanceof T.InstancedMesh)||!mesh.castShadow)return;
   const current=assigned.get(mesh);
   if(current){current.uses++;registered.push(mesh);return;}
   if(mesh.customDepthMaterial!==undefined)return;
   const morph=mesh.geometry.morphAttributes;
   if(mesh instanceof T.InstancedMesh&&Object.keys(morph).length)return;
   if(Array.isArray(mesh.material)?!mesh.material.every(opaque):!opaque(mesh.material))return;
   // Animated faces and plain clothing have different depth shaders. Keep
   // the exact morph layout with its material, including the target count.
   const key=mesh instanceof T.SkinnedMesh
    ?'skin/'+(morph.position?.length??0)+'/'+(morph.normal?.length??0)+'/'+(morph.color?.length??0)
    :mesh.instanceColor?'instanceColor':'instance';
   let depth=materials.get(key);
   if(!depth){
    depth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
    materials.set(key,depth);
   }
   mesh.customDepthMaterial=depth;
   assigned.set(mesh,{depth,uses:1});
   registered.push(mesh);
  });
  return ()=>{
   for(const mesh of registered){
    const entry=assigned.get(mesh);
    if(entry&&--entry.uses===0)release(mesh,entry.depth);
   }
   registered.length=0;
  };
 }
 return {
  registerCasters,
  dispose(){
   for(const [mesh,{depth}] of assigned)release(mesh,depth);
   for(const depth of materials.values())depth.dispose();
   materials.clear();
  },
 };
}
