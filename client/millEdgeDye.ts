import * as T from 'three';
import type {BodyPart} from '../shared/injuries';
import type {PoseReader} from './limbGeometry';

type Cut={indices:Uint32Array;parts:BodyPart[]};
type Channel={points:Uint32Array;triangles:Uint16Array|Uint32Array;uv:Float32Array;color:Float32Array};
const templates=new WeakMap<BodyPart[],Map<BodyPart,Channel[]>>();
const {clamp,smoothstep}=T.MathUtils;

// U repeats along a torn edge, V measures distance from it. Dark soaked
// fibres, irregular wet fronts and narrow runs share one mipmapped strip.
export function edgeMask(){
 const size=192,data=new Uint8Array(4*size*size);
 let seed=12701;
 const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const thread=Array.from({length:size},()=>noise()**5);
 for(let j=0;j<size;j++)for(let i=0;i<size;i++){
  const u=(i+.5)*Math.PI*2/size,v=(j+.5)/size;
  const drift=u+.064*Math.sin(10*v+u*2)+.026*Math.cos(v*24-u);
  const wet=.29+.087*Math.sin(u*3+v)+.075*Math.cos(u*7)+.035*Math.sin(u*17);
  const run=(.31+.23*Math.cos(4*drift))*Math.pow(.5+.5*Math.cos(drift*9),14);
  const front=wet+run+.073*thread[i]+.063*noise()+.024*Math.sin(72*u+17*v);
  const coverage=(1-smoothstep(v,front-.05,front+.075))*(1-smoothstep(v,.93,1));
  const grain=.78+.12*noise()+.055*Math.cos(29*drift)+.05*thread[i];
  const n=4*(j*size+i);
  data[n]=255*grain;data[n+1]=163*grain;data[n+2]=197*grain;
  data[n+3]=255*coverage*clamp(1.09-.84*v/front,0,1);
 }
 const map=new T.DataTexture(data,size,size);
 map.name='mill-seam';map.wrapS=T.RepeatWrapping;map.colorSpace=T.SRGBColorSpace;
 map.generateMipmaps=true;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
 return map;
}

function pattern(cut:Cut,skin:T.SkinnedMesh,part:BodyPart,edges:[number,number][]){
 let cuts=templates.get(cut.parts);
 if(!cuts){cuts=new Map();templates.set(cut.parts,cuts);}
 const existing=cuts.get(part);
 if(existing)return existing;
 const p=skin.geometry.attributes.position;
 const neck=part==='head',reach=neck?.119:part.startsWith('arm')?.141:.164;
 const bounds=new T.Box3(),point=new T.Vector3(),delta=new T.Vector3();
 const segments=edges.map(([a,b])=>{
  const from=new T.Vector3().fromBufferAttribute(p,a),along=new T.Vector3().fromBufferAttribute(p,b);
  bounds.expandByPoint(from);bounds.expandByPoint(along);along.sub(from);
  return {from,along,scale:1/Math.max(1e-10,along.lengthSq())};
 });
 bounds.expandByScalar(reach);
 const dist=new Float32Array(p.count).fill(2);
 for(let i=0;i<p.count;i++){
  point.fromBufferAttribute(p,i);
  if(!bounds.containsPoint(point))continue;
  let nearest=reach*reach,dy=0;
  for(const s of segments){
   delta.subVectors(point,s.from);
   delta.addScaledVector(s.along,-clamp(delta.dot(s.along)*s.scale,0,1));
   const d=delta.lengthSq();
   if(d<nearest){nearest=d;dy=delta.y;}
  }
  // Liquid travels farther down the fabric than up it.
  dist[i]=Math.sqrt(nearest)/reach*(1+.78*smoothstep(dy,0,.043));
 }
 function side(label:BodyPart){
  const mapping=new Map<number,number>(),triangles:number[]=[],uv:number[]=[],color:number[]=[];
  function vertex(i:number){
   const mapped=mapping.get(i);if(mapped!==undefined)return mapped;
   const index=mapping.size;mapping.set(i,index);
   const v=dist[i],u=4.71*p.getX(i)+3.19*p.getZ(i)-.93*p.getY(i);
   const tint=(neck?.62:.72)+.34*smoothstep(v,0,.48);
   uv.push(u,v);color.push(tint,.19*tint,.27*tint);
   return index;
  }
  for(let i=0;i<cut.indices.length;i+=3){
   if(cut.parts[i/3]!==label)continue;
   const a=cut.indices[i],b=cut.indices[i+1],c=cut.indices[i+2];
   if(Math.min(dist[a],dist[b],dist[c])>=1)continue;
   triangles.push(vertex(a),vertex(b),vertex(c));
  }
  return {points:Uint32Array.from(mapping.keys()),uv:new Float32Array(uv),color:new Float32Array(color),
   triangles:mapping.size>65535?new Uint32Array(triangles):new Uint16Array(triangles)};
 }
 const channels=[side('body'),side(part)];
 cuts.set(part,channels);return channels;
}

// Retain the actual skin weights on the moving side. The released piece
// uses the very same posed triangles, in the reversed cut's local frame.
export function edgeDye(cut:Cut,skin:T.SkinnedMesh,part:BodyPart,edges:[number,number][],
 detached:boolean,toCap:T.Matrix4,material:T.MeshBasicMaterial,read?:PoseReader){
 const {points,triangles,uv,color}=pattern(cut,skin,part,edges)[Number(detached)];
 if(!triangles.length)return;
 const g=new T.BufferGeometry(),pos=new Float32Array(points.length*3);
 const {skinIndex,skinWeight,position}=skin.geometry.attributes;
 const v=new T.Vector3();
 for(let i=0;i<points.length;i++){
  if(detached){
   (read?read(points[i],v):skin.getVertexPosition(points[i],v)).applyMatrix4(toCap);
   v.y=-v.y;v.z=-v.z;
  }else v.fromBufferAttribute(position,points[i]);
  pos[3*i]=v.x;pos[3*i+1]=v.y;pos[3*i+2]=v.z;
 }
 g.setAttribute('position',new T.BufferAttribute(pos,3));
 g.setAttribute('uv',new T.BufferAttribute(uv,2));
 g.setAttribute('color',new T.BufferAttribute(color,3));
 g.setIndex(new T.BufferAttribute(triangles,1));
 let mesh:T.Mesh;
 if(detached){
  const copy=material.clone();
  copy.onBeforeCompile=material.onBeforeCompile;copy.customProgramCacheKey=material.customProgramCacheKey;
  mesh=new T.Mesh(g,copy);
 }else{
  const ids=new Uint16Array(4*points.length),weights=new Float32Array(ids.length);
  for(let i=0;i<points.length;i++)for(let k=0;k<4;k++){
   ids[4*i+k]=skinIndex.getComponent(points[i],k);
   weights[4*i+k]=skinWeight.getComponent(points[i],k);
  }
  g.setAttribute('skinIndex',new T.BufferAttribute(ids,4));g.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
  const fitted=new T.SkinnedMesh(g,material);
  fitted.bindMode=skin.bindMode;fitted.bind(skin.skeleton,skin.bindMatrix);fitted.frustumCulled=false;
  mesh=fitted;
 }
 mesh.name='wicking-'+part;mesh.userData.nonAnatomic=true;
 return mesh;
}
