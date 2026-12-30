import * as T from 'three';
import {skinShadowBounds} from './skinShadowBounds';

type Caster={
 stamp:number;
 geometry:T.BufferGeometry;
 matrix:T.Matrix4;
 instances?:T.InstancedBufferAttribute;
 instanceCount:number;
 transformRevision:number;
 position:T.BufferAttribute|T.InterleavedBufferAttribute;
 positionRevision:number;
 index:T.BufferAttribute|null;
 indexRevision:number;
 count:number;start:number;
 material:T.Material|T.Material[];
 groups?:number[];
 revision:number;
 side:T.Side;
 rect:T.Vector4;
};

function version(a:T.BufferAttribute|T.InterleavedBufferAttribute){
 return a instanceof T.InterleavedBufferAttribute?a.data.version:a.version;
}

function displaced(m:T.Material){return 'displacementMap' in m&&!!m.displacementMap;}
function solid(m:T.Material){return !m.alphaTest&&!m.alphaHash&&!m.clipShadows;}
// Multi-material building shells cover the entire map. Compare the actual
// group ranges and depth state, including in-place changes to material arrays.
function groupState(g:T.BufferGeometry,materials:T.Material[],saved?:number[]){
 let cursor=0;
 if(saved&&saved.length===materials.length*4+g.groups.length*3+1&&saved[cursor++]===materials.length){
  let matches=true;
  for(const m of materials){
   if(saved[cursor++]!==m.id||saved[cursor++]!==m.version||
      saved[cursor++]!==(m.shadowSide??m.side)||saved[cursor++]!==Number(m.visible)){matches=false;break;}
  }
  if(matches)for(const {start,count,materialIndex} of g.groups){
   if(saved[cursor++]!==start||saved[cursor++]!==count||saved[cursor++]!==(materialIndex??0)){matches=false;break;}
  }
  if(matches)return saved;
 }
 const state=[materials.length];
 for(const m of materials)state.push(m.id,m.version,m.shadowSide??m.side,Number(m.visible));
 for(const group of g.groups)state.push(group.start,group.count,group.materialIndex??0);
 return state;
}

// A stationary orthographic light makes shadow texels independent of camera
// motion. Track both ends of a move so a vacated part of the floor never keeps
// a stale silhouette. Rectangles are (left,bottom,right,top) in map UV space.
export function millShadowRegion(){
 const previous=new Map<T.Mesh,Caster>();
 const fixed=new Set<T.Mesh>(),moving:T.Mesh[]=[];
 let epoch=0;
 const dirty=new T.Vector4(),projection=new T.Matrix4(),local=new T.Matrix4(),transform=new T.Matrix4();
 const lastMatrix=new T.Matrix4(),trimmed=new T.Frustum();
 const box=new T.Box3();
 let valid=false,frame=0,full=false,blocker='';
 function refresh(obj:T.Object3D){full=true;blocker=obj.name||obj.parent?.name||obj.type;}
 function reset(){previous.clear();fixed.clear();moving.length=0;valid=false;epoch++;}
 function clear(r:T.Vector4){r.set(Infinity,Infinity,-Infinity,-Infinity);}
 function include(r:T.Vector4,x:number,y:number,xx:number,yy:number){
  r.x=Math.min(r.x,x);r.y=Math.min(r.y,y);r.z=Math.max(r.z,xx);r.w=Math.max(r.w,yy);
 }
 function touch(r:T.Vector4){include(dirty,r.x,r.y,r.z,r.w);}
 function project(r:T.Vector4,s:T.Sphere,m:T.Matrix4){
  const e=m.elements,{x,y,z}=s.center;
  const u=x*e[0]+y*e[4]+z*e[8]+e[12],v=x*e[1]+y*e[5]+z*e[9]+e[13];
  const w=Math.hypot(e[0],e[4],e[8])*s.radius,h=Math.hypot(e[1],e[5],e[9])*s.radius;
  include(r,u-w,v-h,u+w,v+h);
 }
 function bounds(obj:T.Mesh,r:T.Vector4){
  clear(r);
  local.multiplyMatrices(projection,obj.matrixWorld);
  const g=obj.geometry;
  if(obj instanceof T.SkinnedMesh){
   if(obj.parent?.name==='mill-workwear'&&obj.boundingBox){
    box.copy(obj.boundingBox).applyMatrix4(local);
    include(r,box.min.x,box.min.y,box.max.x,box.max.y);
   }else if(skinShadowBounds(obj,projection,box)){
    include(r,box.min.x,box.min.y,box.max.x,box.max.y);
   }else if(obj.frustumCulled&&obj.boundingSphere){
    project(r,obj.boundingSphere,local);
   }else refresh(obj);
   return;
  }
  if(!g.boundingSphere)g.computeBoundingSphere();
  if(!g.boundingSphere){refresh(obj);return;}
  if(obj instanceof T.InstancedMesh){
   for(let i=0;i<obj.count;i++){
    obj.getMatrixAt(i,transform);transform.premultiply(local);
    project(r,g.boundingSphere,transform);
   }
  }else project(r,g.boundingSphere,local);
 }
 let layers=0;
 function visit(obj:T.Object3D){
  if(!obj.castShadow||!(obj.layers.mask&layers))return;
  if(!(obj instanceof T.Mesh)){
   if(obj instanceof T.Line||obj instanceof T.Points)refresh(obj);
   return;
  }
  const g=obj.geometry,material=obj.material as T.Material|T.Material[];
  const p=g.getAttribute('position');
  // A GPU-driven offset can change without a buffer or matrix revision.
  // Never reuse a previous bound for these casters, even when stationary.
  if(!p||g instanceof T.InstancedBufferGeometry||obj instanceof T.BatchedMesh||
     (!(obj instanceof T.SkinnedMesh)&&Object.keys(g.morphAttributes).length)){refresh(obj);return;}
  const index=g.index,v=version(p),iv=index?.version??0;
  const multi=Array.isArray(material);
  if(!multi&&!material.visible)return;
  const instance=obj instanceof T.InstancedMesh;
  const instances=instance?obj.instanceMatrix:undefined,instanceCount=instance?obj.count:0;
  const tr=instances?.version??0,count=g.drawRange.count;
  const side=multi?T.FrontSide:material.shadowSide??material.side;
  const revision=multi?0:material.version;
  if((multi?material.some(displaced):displaced(material))||
     obj.onBeforeShadow!==T.Object3D.prototype.onBeforeShadow||obj.onAfterShadow!==T.Object3D.prototype.onAfterShadow){refresh(obj);return;}
  const saved=previous.get(obj);
  const rigid=!(obj instanceof T.SkinnedMesh)&&(!obj.customDepthMaterial||instance)&&
    (multi?material.every(solid):solid(material));
  const groups=multi&&rigid?groupState(g,material,saved?.groups):undefined;
  if(saved){
   saved.stamp=frame;
   const shape=saved.geometry!==g||saved.position!==p||saved.positionRevision!==v;
   if(shape&&!(obj instanceof T.SkinnedMesh))g.computeBoundingSphere();
   if(!shape&&rigid&&groups===saved.groups&&
      saved.instances===instances&&saved.instanceCount===instanceCount&&
      saved.transformRevision===tr&&saved.count===count&&saved.start===g.drawRange.start&&
      saved.material===material&&saved.side===side&&saved.revision===revision&&
      saved.index===index&&saved.indexRevision===iv&&saved.matrix.equals(obj.matrixWorld)){
    if(!fixed.has(obj))moving.push(obj);
    return;
   }
   touch(saved.rect);
   // A changing rigid caster leaves the cached set for the rest of its visit.
   if(fixed.delete(obj))epoch++;
  }else if(rigid&&(!instance||obj.parent?.name==='cover-crates')&&!obj.customDepthMaterial&&
           (multi?material.every(m=>!m.transparent):!material.transparent)){
   fixed.add(obj);epoch++;
  }
  if(!fixed.has(obj))moving.push(obj);
  const rect=saved?.rect??new T.Vector4();
  bounds(obj,rect);touch(rect);
  const matrix=saved?.matrix??new T.Matrix4();
  matrix.copy(obj.matrixWorld);
  const state={stamp:frame,geometry:g,matrix,instances,instanceCount,transformRevision:tr,position:p,positionRevision:v,index,indexRevision:iv,
   count,start:g.drawRange.start,material,groups,revision,side,rect};
  previous.set(obj,state);
 }
 function update(scene:T.Scene,camera:T.Camera,light:T.Frustum,matrix:T.Matrix4,span:number,size:number){
  const stale=!valid||!lastMatrix.equals(matrix);
  lastMatrix.copy(matrix);projection.copy(matrix);
  valid=false;frame++;full=false;blocker='';layers=camera.layers.mask;clear(dirty);
  moving.length=0;
  scene.traverseVisible(visit);
  for(const [object,entry] of previous){
   if(entry.stamp===frame)continue;
   touch(entry.rect);previous.delete(object);
   if(fixed.delete(object))epoch++;
  }
  // An unbounded caster also requires a full refresh on the frame it leaves.
  if(full)return light;
  valid=true;
  if(stale){epoch++;return light;}
  const r=dirty;
  if(r.x===Infinity)r.set(0,0,0,0);
  if(!Number.isFinite(r.x+r.y+r.z+r.w))return light;
  const inset=(fraction:number)=>T.MathUtils.clamp(Math.floor(fraction*size)-4,0,size-1)*span/size;
  trimmed.copy(light);
  trimmed.planes[0].constant-=inset(1-r.z);
  trimmed.planes[1].constant-=inset(r.x);
  trimmed.planes[2].constant-=inset(r.y);
  trimmed.planes[3].constant-=inset(1-r.w);
  return trimmed;
 }
 return {reset,update,fixed,moving,get blocker(){return blocker;},get valid(){return valid;},get revision(){return epoch;}};
}
