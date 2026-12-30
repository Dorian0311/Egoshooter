import * as T from 'three';
import {bladeTransferMask,transferPatch} from './millTransfer';
import {edgeMask} from './millEdgeDye';
import {attachClothMark,jacketSupport,sameSurface,surfaceState} from './clothMark';

type Kind='bullet'|'scatter'|'slash'|'tear';
const radii:Record<Kind,[number,number]>={
 bullet:[.055,.07],scatter:[.08,.08],slash:[.035,.095],tear:[.09,.08]
};
const {lerp,clamp,smoothstep}=T.MathUtils;

// The mask follows two perpendicular sets of threads. Individual yarns
// wick farther than their neighbours. A lower alpha cutoff lets those
// same fibres fill in over time, without scaling the puncture itself.
function weave(dye=false,collar=false){
 const size=192,data=new Uint8Array(size*size*4);
 let state=96413;
 const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 const threads=Array.from({length:size*2},()=>random()**4);
 for(let row=0;row<size;row++)for(let col=0;col<size;col++){
  const x=(col+.5)*2/size-1,y=(row+.5)*2/size-1;
  const r=Math.sqrt(x*x+y*y*(collar?3.2:1)),index=(size*row+col)*4;
  if(r>=1&&(!collar||y>0||Math.abs(x)>.55))continue;
  const grain=random(),warp=threads[col],weft=threads[row+size];
  const thread=warp*Math.abs(y)+weft*Math.abs(x);
  const ridge=Math.sin(23*x+6*y)*Math.sin(11*y-3*x);
  const reach=.77+.064*ridge+.044*Math.sin(13*y+10*x)+.155*thread+.083*(grain-.5);
  const alpha=clamp((reach-r)*2.65+.25,0,1)*(1-smoothstep(r,.93,1));
  // The green channel doubles as a roughness map. Saturated yarns are
  // smoothest just inside the leading edge, isolated fibres stay matte.
  const wet=smoothstep(alpha,.14,.67)*(1-.32*smoothstep(alpha,.78,1));
  const weave=(row+col)%2?warp:weft;
  const pigment=.83+.061*ridge+.08*(grain-.5)+.058*weave;
  data[index]=255*pigment;
  data[index+1]=255*(.96-.38*wet+.035*weave);
  data[index+2]=255*(pigment+.03);
  // The absorbed layer covers a much larger garment area. Its centre
  // must wet first, without instant saturation of the entire chest.
  const front=collar?1-.74*smoothstep(r,.043,reach+.1):1-.52*smoothstep(r,.15,reach+.12);
  let coverage=alpha*(dye?front:1);
  if(dye&&!collar){
   // The saturated centre is hidden by the protruding folds. Let
   // liquid spread past them on the belt and into the lower hem.
   const arc=Math.atan2(y,x);
   const branch=Math.sin(11*arc+5*r)*Math.cos(6*arc-2*r);
   const wash=.66+.098*branch+.061*ridge+.042*thread;
   coverage=Math.max(coverage,(1-smoothstep(r,wash-.14,wash+.09))*(.96-.19*r));
   if(y<.08)for(let j=0;j<7;j++){
    const t=(.08-y)/(.78+.18*Math.cos(17*j));
    if(t>=1)continue;
    const d=x+.543-.181*j-.028*Math.cos(t*11+3*j)-.014*Math.sin(t*23+j);
    const width=(.052+.022*warp+.012*ridge)*(1-.83*t)+.014*smoothstep(t,.91,.97);
    const stream=1-smoothstep(Math.abs(d),width*.52,width+.021);
    coverage=Math.max(coverage,stream*(.95-.4*t)*(1-smoothstep(t,.968,1)));
   }
   coverage*=1-smoothstep(r,.96,1);
  }
  if(collar&&y<0){
   // Four rivulets fed by the collar. Vary their course, timing and
   // width, with slight feathering along individual fibres.
   for(let j=0;j<4;j++){
    const t=-y/(.5+.152*j);
    if(t>=1)continue;
    const center=[.305,-.278,.16,-.091][j]+.046*Math.sin(6*t+j)+.016*Math.cos(17*t-j);
    const width=(.063+.022*warp+.014*ridge)*(1-.68*t)+.014*smoothstep(t,.87,.96);
    const edge=1-smoothstep(Math.abs(x-center),width*.56,width+.036);
    coverage=Math.max(coverage,(.96-.72*t)*edge*(1-smoothstep(t,.955,.997)));
   }
  }
  data[index+3]=255*coverage;
 }
 const texture=new T.DataTexture(data,size,size);
 texture.name=collar?'mill-collar':dye?'mill-capillary':'mill-wicking';
 texture.colorSpace=T.SRGBColorSpace;
 texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;
 texture.generateMipmaps=true;texture.needsUpdate=true;
 return texture;
}

function impression(kind:Kind,variant:number){
 const [rx,ry]=radii[kind];
 const positions:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[];
 let state=913+variant*68323;
 const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 const slash=kind==='slash',tear=kind==='tear';
 const segments=kind==='scatter'?16:28;
 // Radius, height above the fabric (mm), reflected pigment. The first
 // three bands form a dark recess and the turned-up, uneven lip.
 const profile=[
  [.048,.04,.055],[.087,.85,.16],[.125,3.8,.51],[.176,1.3,.7],
  [.25,.38,.84],[.45,.14,.98],[.69,.06,1],[1,0,.96]
 ];
 function patch(cx:number,cy:number,sx:number,sy:number,layer=0){
  const start=positions.length/3,twist=random()*2*Math.PI;
  const ridge=tear?1.38:kind==='scatter'?.66:1;
  function vertex(x:number,y:number,u:number,v:number,z:number,shade:number){
   // Follow the convex surface of a sleeve. Leave the centre proud of
   // the host fabric so its deepest part does not flicker with the cloth.
   const depth=.0024-.0046*x*x-.00285*y*y+z*.001+layer*.00013;
   positions.push(rx*x,ry*y,depth);
   uv.push(.5+.5*u,.5+.5*v);
   colors.push(shade,shade*.95,shade*.91);
  }
  vertex(cx,cy,0,0,0,.042);
  for(let i=0;i<segments;i++){
   const a=i*2*Math.PI/segments,c=Math.cos(a),s=Math.sin(a);
   const lobes=.92+.05*Math.sin(3*a+twist)+.055*Math.cos(5*a-twist);
   const torn=.54+.91*random(),lift=.52+.84*random();
   for(let j=0;j<profile.length;j++){
    const [r,h,tone]=profile[j];
    const inner=1-smoothstep(r,.11,.38);
    const reach=lobes*lerp(1,torn,inner*(tear?.96:slash?.23:.63));
    // Keep the nested contours monotone along a long narrow cut.
    const x=r*c*reach,y=slash?r**.34*s*.95:r*s*reach;
    const bend=slash?.072*y:.04*s*r;
    vertex(cx+sx*(x+bend),cy+sy*y,r*c,r*s,h*lift*ridge,tone*(.84+.25*random()));
    const here=start+1+i*profile.length+j,next=start+1+(i+1)%segments*profile.length+j;
    if(!j)indices.push(start,here,next);
    else indices.push(here-1,here,next-1,next-1,here,next);
   }
  }
 }
 if(kind==='scatter'){
  // Distinct impacts share the same index buffer and material.
  const offset=()=>.088*(random()-.5);
  patch(-.4+offset(),.16+offset(),.45,.47);
  patch(.15+offset(),.47+offset(),.36,.41,1);
  patch(.38+offset(),-.17+offset(),.49,.47,2);
  patch(-.16+offset(),-.43+offset(),.45,.45,3);
 }else patch(0,0,1,1);
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
 geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 geometry.setIndex(indices);geometry.computeVertexNormals();
 return geometry;
}

function resources(){
 const map=weave(),shapes=new Map<string,T.BufferGeometry>(),stages=new Map<number,T.MeshStandardMaterial>();
 const cloth=weave(true),collar=weave(true,true),transfer=bladeTransferMask(),seam=edgeMask();
 const absorbed=new Map<number,T.MeshBasicMaterial>();
 const fresh=new T.Color(0xbf2027),dry=new T.Color(0x4c0f13);
 function material(stage:number){
  let m=stages.get(stage);
  if(!m){
   const spread=Math.min(1,stage/12),dark=.14*spread+.86*Math.max(0,stage-12)/20;
   m=new T.MeshStandardMaterial({
    map,roughnessMap:map,vertexColors:true,roughness:.72+.28*dark,
    alphaTest:.77-.57*spread,alphaToCoverage:true,
    color:fresh.clone().lerp(dry,dark)
   });
   stages.set(stage,m);
  }
  return m;
 }
 // Wicking darkens the original jacket, including its folds, stitching,
 // shadows and texture. Only the wet material on top catches highlights.
 function saturation(stage:number,hand=false,neck=false,edge=false){
  const key=stage+(hand?33:neck?66:edge?99:0);
  let m=absorbed.get(key);
  if(!m){
   const spread=Math.min(1,stage/12),drying=Math.max(0,stage-12)/20;
   m=new T.MeshBasicMaterial({
    map:hand?transfer:neck?collar:edge?seam:cloth,vertexColors:true,transparent:true,premultipliedAlpha:true,depthWrite:false,
    polygonOffset:edge,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    blending:T.CustomBlending,blendSrc:T.DstColorFactor,blendDst:T.OneMinusSrcAlphaFactor,
    blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
    color:new T.Color(0xe76f6b).lerp(new T.Color(0x875b53),drying),
    alphaTest:.957-.89*spread,opacity:1-.06*drying,
   });
   // Blend the damp front across threads so each pooled drying stage
   // advances the edge without a hard outline or a visible jump.
   m.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',`
     if(diffuseColor.a<.004)discard;
     diffuseColor.a*=smoothstep(alphaTest-.155,alphaTest+.016,diffuseColor.a);
    `);
   };
   m.customProgramCacheKey=()=>'mill-wicking-v2';
   absorbed.set(key,m);
  }
  return m;
 }
 function dispose(){
  for(const geometry of shapes.values())geometry.dispose();
  for(const m of stages.values())m.dispose();
  for(const m of absorbed.values())m.dispose();
  map.dispose();cloth.dispose();collar.dispose();transfer.dispose();seam.dispose();
 }
 return {shapes,material,saturation,marks:[cloth,collar,transfer,seam],dispose,users:0};
}

let shared:ReturnType<typeof resources>|undefined;

export function acquireEdgeDye(){
 const pool=shared??=resources();pool.users++;
 let released=false;
 return {material:pool.saturation(12,false,false,true),release(){
  if(released)return;
  released=true;
  if(--pool.users===0){pool.dispose();shared=undefined;}
 }};
}
export function wickEdge(mesh:T.Mesh,age:number){
 if(shared)mesh.material=shared.saturation(Math.floor(12*clamp(age/.62,0,1)),false,false,true);
}

/** Place the unscaled group on the clothing, +Z out, +Y towards the head. */
export function createMillStain(seed:number,kind:Kind){
 const pool=shared??=resources();
 const hash=Math.imul(seed^(seed>>>16),0x7feb352d);
 const bits=Math.imul(hash^(hash>>>15),0x846ca68b)>>>0;
 const variant=bits>>>30,key=kind+variant;
 let geometry=pool.shapes.get(key);
 if(!geometry){geometry=impression(kind,variant);pool.shapes.set(key,geometry);}
 pool.users++;
 const group=new T.Group(),mesh=new T.Mesh(geometry,pool.material(0));
 group.name='mill-stain-'+kind;mesh.name='wet-fabric';
 mesh.receiveShadow=true;
 mesh.scale.set((bits&1?-1:1)*(.87+.13*((bits>>>3)&255)/255),.88+.12*((bits>>>11)&255)/255,1);
 group.add(mesh);
 const rate=.83+.36*((bits>>>19)&255)/255;
 let current=0,disposed=false;
 function update(age:number){
  if(disposed)return;
  const time=Math.max(0,age)*rate;
  const stage=time<1.8?Math.floor(time*12/1.8):12+Math.min(20,Math.floor((time-1.8)/1.6));
  if(stage===current)return;
  current=stage;
  mesh.material=pool.material(stage);
 }
 function dispose(){
  if(disposed)return;
  disposed=true;group.removeFromParent();group.clear();
  if(--pool.users===0){pool.dispose();shared=undefined;}
 }
 return {group,update,dispose,dye:()=>pool.saturation(0),dyeMaps:pool.marks};
}

// The tear can land anywhere in the centre of the jacket. The vertex
// positions, normals and bone data are independent of that horizontal
// offset. Recalculate the capillary front in the original coordinates.
function dyeCoordinates(p:Float32Array,uv:Float32Array,tint:Float32Array,x:number,y:number,collar:boolean){
 const rx=collar?.223:.288,ry=collar?.336:.264;
 for(let j=0,k=0;k<p.length;j+=2,k+=3){
  const u=(p[k]-x)/rx,v=(p[k+1]-y)/ry;
  const d=Math.sqrt(u*u+v*v),h=.51+.47*smoothstep(d,.18,.81);
  let bleed=0;
  if(!collar&&v<0){
   const run=.5+.5*Math.cos(44*u+2*v);
   bleed=(.105+.052*Math.sin(16*u))*(run*run*run)*smoothstep(-v,0,.81);
  }
  uv[j]=.5+.5*u;uv[j+1]=.5+.5*(v+bleed);
  tint[k]=h;tint[k+1]=.22*h;tint[k+2]=.32*h;
 }
}
function fabricPatch(source:T.Mesh,x:number,y:number,collar:boolean,padding=0){
 const geometry=source.geometry,{position,normal,skinIndex,skinWeight}=geometry.attributes;
 if(!normal||!position)return;
 const ids=geometry.index,skin=source instanceof T.SkinnedMesh;
 const start=geometry.drawRange.start,end=Math.min(ids?.count??position.count,start+geometry.drawRange.count);
 if(start>=end)return;
 const rx=collar?.223:.288,ry=collar?.336:.264;
 y=collar?1.481:y-.042;
 // Map just the visible, intersecting triangles. Reserve zero for unseen
 // vertices, then size the GPU buffers once and visit each vertex once.
 const remap=new Uint32Array(position.count),vertices=new Uint32Array(position.count);
 const index=position.count>65535?new Uint32Array(end-start):new Uint16Array(end-start);
 let used=0,corners=0;
 function add(i:number){
  if(!remap[i]){vertices[used]=i;remap[i]=++used;}
  index[corners++]=remap[i]-1;
 }
 for(let i=start;i+2<end;i+=3){
  const a=ids?ids.getX(i):i,b=ids?ids.getX(i+1):i+1,c=ids?ids.getX(i+2):i+2;
  if(Math.min(position.getZ(a),position.getZ(b),position.getZ(c))>(skin||collar?-.042:.018))continue;
  const ay=position.getY(a)-y,by=position.getY(b)-y,cy=position.getY(c)-y;
  if(Math.min(ay,by,cy)>ry||Math.max(ay,by,cy)<-ry*1.16)continue;
  const ax=position.getX(a)-x,bx=position.getX(b)-x,cx=position.getX(c)-x;
  if(Math.min(ax,bx,cx)>rx+padding||Math.max(ax,bx,cx)<-rx-padding)continue;
  add(a);add(b);add(c);
 }
 if(!used)return;
 const selected=vertices.slice(0,used);
 const p=new Float32Array(used*3),n=new Float32Array(used*3),tint=new Float32Array(used*3),uv=new Float32Array(used*2);
 const joint=skin?new Uint16Array(used*4):undefined,weight=skin?new Float32Array(used*4):undefined;
 for(let j=0;j<used;j++){
  const i=selected[j],k=j*3,px=position.getX(i),py=position.getY(i),z=position.getZ(i);
  p[k]=px;p[k+1]=py;p[k+2]=z-.0013;
  n[k]=normal.getX(i);n[k+1]=normal.getY(i);n[k+2]=normal.getZ(i);
  if(joint&&weight)for(let l=0;l<4;l++){
   joint[j*4+l]=skinIndex.getComponent(i,l);weight[j*4+l]=skinWeight.getComponent(i,l);
  }
 }
 dyeCoordinates(p,uv,tint,x,y,collar);
 const patch=new T.BufferGeometry();
 patch.setAttribute('position',new T.BufferAttribute(p,3));
 patch.setAttribute('normal',new T.BufferAttribute(n,3));
 patch.setAttribute('uv',new T.BufferAttribute(uv,2));
 patch.setAttribute('color',new T.BufferAttribute(tint,3));
 patch.setIndex(new T.BufferAttribute(index.slice(0,corners),1));
 if(joint&&weight){
  patch.setAttribute('skinIndex',new T.BufferAttribute(joint,4));
  patch.setAttribute('skinWeight',new T.BufferAttribute(weight,4));
 }
 return {patch,selected};
}

// Mill sleeves move through their bone weights. Only the eyelids share a
// dynamic position stream, well outside the hand selection. Keep the CPU
// template private and validate the cut index before mounting a copy.
type Patch=ReturnType<typeof transferPatch>;
type Pattern=ReturnType<typeof surfaceState>&{cut:Patch};
const cuffs=new WeakMap<T.SkinnedMesh,Pattern>(),collars=new WeakMap<T.BufferGeometry,Pattern>();
const fronts=new WeakMap<T.BufferGeometry,Pattern>();
function pattern(g:T.BufferGeometry,cut:Patch):Pattern{
 return {...surfaceState(g),cut};
}
function ready(g:T.BufferGeometry,p?:Pattern,staticCuff=false){
 return p&&sameSurface(g,p,staticCuff);
}
function copyPatch(cut:Patch){
 return cut&&{patch:cut.patch.clone(),selected:cut.selected};
}
// The template covers every possible offset. Reject the same triangles
// as a fresh projection, in the same order, before issuing the draw.
function offsetFront(pattern:Pattern,x:number){
 const cut=copyPatch(pattern.cut);
 if(!cut)return;
 const {patch}=cut;
 const p=patch.attributes.position.array as Float32Array,index=patch.index!.array;
 let n=0;
 for(let i=0;i<index.length;i+=3){
  const a=index[i],b=index[i+1],c=index[i+2];
  const ax=p[a*3]-x,bx=p[b*3]-x,cx=p[c*3]-x;
  if(Math.min(ax,bx,cx)>.288||Math.max(ax,bx,cx)<-.288)continue;
  index[n++]=a;index[n++]=b;index[n++]=c;
 }
 if(!n){patch.dispose();return;}
 patch.setDrawRange(0,n);
 if(x!==0)dyeCoordinates(p,patch.attributes.uv.array as Float32Array,patch.attributes.color.array as Float32Array,x,1.04-.042,false);
 return cut;
}
export function prepareMillFabric(root:T.Group,frozen=false){
 if(!frozen){
  if(!root.userData.workwear)return;
  root.traverse(o=>{
   if(o instanceof T.SkinnedMesh&&!o.userData.nonAnatomic&&o.geometry.hasAttribute('position')&&!ready(o.geometry,cuffs.get(o),true))
    cuffs.set(o,pattern(o.geometry,transferPatch(o)));
  });
 }
 const neck=attachClothMark(root,{part:'body',x:0,y:1.393,side:-1},frozen,true);
 if(neck){
  const g=neck.fabric.geometry;
  if(!ready(g,collars.get(g)))collars.set(g,pattern(g,fabricPatch(neck.fabric,0,1.393,true)));
 }
 const front=attachClothMark(root,{part:'body',x:0,y:1.04,side:-1},frozen,true);
 if(front){
  const g=front.fabric.geometry;
  if(!ready(g,fronts.get(g)))fronts.set(g,pattern(g,fabricPatch(front.fabric,0,1.04,false,.064)));
  return jacketSupport(front,0,1.04);
 }
}
export function createFabricBleed(source:T.Mesh,x:number,y:number,collar=false){
 if(!source.parent)return;
 const prepared=collar&&x===0?collars.get(source.geometry):
  !collar&&y===1.04&&Math.abs(x)<=.064?fronts.get(source.geometry):undefined;
 const cut=prepared&&ready(source.geometry,prepared)?
  (collar?copyPatch(prepared.cut):offsetFront(prepared,x)):fabricPatch(source,x,y,collar);
 if(cut)return mountDye(source,cut.patch,cut.selected,false,collar);
}

function mountDye(source:T.Mesh,patch:T.BufferGeometry,selected:Uint32Array,hand:boolean,neck=false){
 const pool=shared??=resources();pool.users++;
 const material=pool.saturation(0,hand,neck);
 let mesh:T.Mesh;
 if(source instanceof T.SkinnedMesh){
  const fabric=new T.SkinnedMesh(patch,material);
  fabric.bindMode=source.bindMode;fabric.bind(source.skeleton,source.bindMatrix);
  mesh=fabric;
 }else mesh=new T.Mesh(patch,material);
 mesh.name=hand?'soaked-cuff':'soaked-fabric';mesh.userData.nonAnatomic=true;
 mesh.frustumCulled=false;mesh.receiveShadow=true;
 mesh.position.copy(source.position);mesh.quaternion.copy(source.quaternion);mesh.scale.copy(source.scale);
 mesh.visible=!hand;
 source.parent!.add(mesh);
 // On period uniforms the cloth solver also offsets vertices before
 // skinning. Follow its CPU stream without projecting the print again.
 const original=source.geometry.attributes.position;
 const cloth=original instanceof T.BufferAttribute&&original.usage===T.DynamicDrawUsage?original:undefined;
 const dst=patch.attributes.position as T.BufferAttribute,normal=patch.attributes.normal;
 if(cloth)dst.setUsage(T.DynamicDrawUsage);
 let version=cloth?.version;
 let disposed=false;
 return {
  update(age:number){
   mesh.visible=age>=0&&source.visible;
   if(!mesh.visible)return;
   if(cloth&&version!==cloth.version){
    version=cloth.version;
    for(let i=0;i<selected.length;i++){
     const k=selected[i];
     dst.setXYZ(i,cloth.getX(k)+(hand?.00048*normal.getX(i):0),cloth.getY(k)+(hand?.00048*normal.getY(i):0),
      cloth.getZ(k)+(hand?.00048*normal.getZ(i):-.0013));
    }
    dst.needsUpdate=true;
   }
   const span=hand?.175:neck?.96:1.16;
   const stage=age<span?Math.floor(age*12/span):12+Math.min(20,Math.floor((age-span)/1.6));
   mesh.material=pool.saturation(stage,hand,neck);
  },
  dispose(){
   if(disposed)return;
   disposed=true;mesh.removeFromParent();patch.dispose();
   if(--pool.users===0){pool.dispose();shared=undefined;}
  }
 };
}

export function createBladeTransfer(root:T.Group){
 const sources:T.SkinnedMesh[]=[];
 root.traverse(o=>{
  if(o instanceof T.SkinnedMesh&&!o.userData.nonAnatomic)sources.push(o);
 });
 const layers:ReturnType<typeof mountDye>[]=[];
 for(const source of sources){
  const warm=cuffs.get(source);
  const cut=warm&&ready(source.geometry,warm,true)?copyPatch(warm.cut):transferPatch(source);
  if(cut)layers.push(mountDye(source,cut.patch,cut.selected,true));
 }
 return {
  update(age:number){for(const layer of layers)layer.update(age);},
  dispose(){for(const layer of layers)layer.dispose();layers.length=0;},
 };
}
