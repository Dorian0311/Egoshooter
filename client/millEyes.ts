import * as T from 'three';

// Geometry and corneal response are shared. Each actor keeps its gaze,
// convergence and pupil radius (millimetres), and linear iris pigmentation.
type Eyes={sight:T.Vector2;optics:T.Vector2;iris:T.Color};
export const eyeData=new WeakMap<T.Object3D,Eyes>();

export function instanceEyes(mesh:T.InstancedMesh,source:T.Mesh){
 const material=mesh.material as T.MeshStandardMaterial;
 const original=source.material as T.MeshStandardMaterial;
 material.defines={...material.defines,MILL_EYES:1};
 material.onBeforeCompile=original.onBeforeCompile;
 const signature=original.customProgramCacheKey()+'-instanced';
 material.customProgramCacheKey=()=>signature;
 const look=new T.InstancedBufferAttribute(new Float32Array(mesh.count*4),4).setUsage(T.DynamicDrawUsage);
 const pigment=new T.InstancedBufferAttribute(new Float32Array(mesh.count*3),3).setUsage(T.DynamicDrawUsage);
 mesh.geometry.setAttribute('eyeLook',look);
 mesh.geometry.setAttribute('eyeIris',pigment);
 return (items:T.Mesh[])=>{
  for(let i=0;i<items.length;i++){
   const {sight,optics,iris}=eyeData.get(items[i])!;
   look.setXYZW(i,sight.x,sight.y,optics.x,optics.y);
   pigment.setXYZ(i,iris.r,iris.g,iris.b);
  }
  look.needsUpdate=pigment.needsUpdate=true;
 };
}
