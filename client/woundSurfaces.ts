import * as T from 'three';
import type {BodyPart} from '../shared/injuries';

// A single packed map keeps the damp folds and the dry, fibrous edge in one
// standard-material draw. Red drives bump, green drives roughness, blue
// and alpha supply fine pigment and occlusion between the fibres.
let detail:T.DataTexture|undefined;
function woundDetail(){
 if(detail)return detail;
 const size=512,pixels=new Uint8ClampedArray(size*size*4);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const a=.5*x,b=.5*y;
  const u=a+.19*b+3.1*Math.sin(.049*b+Math.sin(.09*a))+1.68*Math.sin(.138*b+.07*a);
  const thread=Math.sin(u*.71+Math.sin(b*.13)*2)*Math.sin(b*.08);
  const grain=Math.sin(x*17.13+y*43.71)*Math.sin(x*3.71-y*9.17);
  const fold=(.5+.5*Math.cos(u*.36+Math.sin(.059*b)))**4;
  const fibre=(.5+.5*Math.sin(1.71*u+.88*thread))**5;
  const clot=.5+.5*Math.sin(a*.143+thread+.71*grain)*Math.sin(.073*b+.8*fold);
  const fabric=x>size*.74,i=(y*size+x)*4;
  // Fine cross fibres travel along larger folds. Blood gathers in the
  // valleys, with a brighter narrow meniscus on either side of the pool.
  const cross=Math.sin(u*3.8-.35*thread+Math.sin(.16*b));
  const split=Math.abs(Math.sin(.093*u+.066*b+1.6*Math.sin(.114*b+.03*a)+.14*thread));
  const valley=Math.max(0,1-split*4.6)*(1-.68*fibre);
  const ridge=Math.max(0,1-7.3*Math.abs(split-.26))*clot;
  const web=fabric?0:cross*(.42+.58*thread);
  pixels[i]=127+thread*15+grain*11+16*fibre-37*fold+(fabric?Math.sin(b*2.7)*26:12*web+19*ridge-32*valley);
  pixels[i+1]=(fabric?216:113)+grain*14+thread*(fabric?5:21)+59*clot-22*fold-19*ridge+28*valley;
  pixels[i+2]=122+62*thread+59*fibre+24*grain-55*fold+27*web+43*ridge-71*valley;
  pixels[i+3]=240-88*fold-52*clot-75*valley+18*ridge;
 }
 detail=new T.DataTexture(new Uint8Array(pixels.buffer),size,size);
 detail.wrapS=detail.wrapT=T.RepeatWrapping;
 detail.magFilter=T.LinearFilter;detail.minFilter=T.LinearMipmapLinearFilter;detail.generateMipmaps=true;
 detail.needsUpdate=true;return detail;
}
class WoundMaterial extends T.MeshStandardMaterial{
 constructor(){
  const map=woundDetail();
  super({color:'#ffffff',vertexColors:true,roughness:.93,metalness:0,
   side:T.DoubleSide,bumpMap:map,bumpScale:.00094,roughnessMap:map,envMapIntensity:.51});
 }
 override onBeforeCompile(shader:Parameters<T.Material['onBeforeCompile']>[0]){
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
    #ifdef USE_ROUGHNESSMAP
     vec3 tone=mix(vec3(.33,.12,.23),vec3(1.15,.97,1.04),texelRoughness.b);
     diffuseColor.rgb*=tone*texelRoughness.a;
    #endif`)
   .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
    #ifdef USE_ROUGHNESSMAP
     material.specularColor*=vec3(.68,.48,.51)*(.17+.85*texelRoughness.a*texelRoughness.a);
    #endif`);
 }
 override customProgramCacheKey(){return 'wound-fibres-v3';}
}
export function createWoundMaterial(){return new WoundMaterial();}

let sharedMaterial:T.MeshStandardMaterial|undefined,materialOwners=0;
let probeDepth:T.MeshDepthMaterial|undefined;
const unitSurfaces=new Map<string,T.BufferGeometry>();
const liveParts=new WeakMap<T.BufferGeometry,BodyPart>();
export function woundSurface(part:BodyPart,reduced=false):T.BufferGeometry{
 const key=reduced?part+'-lined':part;
 let geometry=unitSurfaces.get(key);
 if(!geometry){
  geometry=reduced?woundSurface(part).clone():createWoundGeometry(part,1);
  if(reduced){
   const {start,count}=geometry.userData.lining;
   geometry.setDrawRange(start,count);
  }
  liveParts.set(geometry,part);unitSurfaces.set(key,geometry);
 }
 return geometry;
}
export function acquireWoundMaterial(){
 const material=sharedMaterial??=createWoundMaterial();
 materialOwners++;
 let released=false;
 return {material,
  // Compile the actual double-sided packed depth variant with a non-empty
  // draw. Neither colour nor depth may enter the cached sunlight map.
  uploadDepth:()=>probeDepth??=new T.MeshDepthMaterial({
   depthPacking:T.RGBADepthPacking,side:T.DoubleSide,colorWrite:false,depthWrite:false,
  }),
  release(){
  if(released)return;
  released=true;
  if(--materialOwners===0){
   sharedMaterial=undefined;material.dispose();
   probeDepth?.dispose();probeDepth=undefined;
   for(const geometry of unitSurfaces.values())geometry.dispose();
   unitSurfaces.clear();
  }
 }};
}

// The underside and lining form a dark closed sleeve on their own. Retain
// those triangles in reduced mode, including on already baked or held pieces.
export function setWoundDetail(root:T.Object3D,reduced:boolean){
 root.traverse(o=>{
  if(o.name.startsWith('wicking-')){o.visible=!reduced;return;}
  if(!(o instanceof T.Mesh)||!o.name.startsWith('tissue-'))return;
  const g=o.geometry,lining=g.userData.lining,part=liveParts.get(g);
  if(part){o.geometry=woundSurface(part,reduced);return;}
  if(lining)g.setDrawRange(reduced?lining.start:0,reduced?lining.count:Infinity);
 });
}

const profiles={
 arm:{sx:.96,sz:1,depth:.19,spread:1,bundles:5,cloth:8,seed:1.8},
 leg:{sx:1,sz:1.04,depth:.24,spread:1.08,bundles:6,cloth:9,seed:3.2},
 head:{sx:1,sz:1,depth:.205,spread:.59,bundles:4,cloth:5,seed:4.7},
};

/** Closed, indexed triangle batches. All dimensions below are fractions
 * of the fitted joint radius. The local positive Y axis points out of the cut. */
export function createWoundGeometry(part:BodyPart,radius:number){
 const neck=part==='head',leg=part.startsWith('leg');
 const profile=neck?profiles.head:leg?profiles.leg:profiles.arm;
 const positions:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[];
 const {sin,cos,PI}=Math,tau=2*PI,seed=profile.seed+(part.endsWith('R')?.92:0);
 const shade=new T.Color(),height=profile.spread;
 const vertex=(x:number,y:number,z:number,hex:string,gain:number,fabric=false)=>{
  const n=positions.length/3;
  positions.push(x*radius*profile.sx,y*radius,z*radius*profile.sz);
  shade.set(hex).multiplyScalar(gain);
  colors.push(shade.r,shade.g,shade.b);
  uv.push(fabric?.87+.085*x:.365+.285*x,.5+.28*z+.18*y);
  return n;
 };
 const bridge=(a:number,b:number,count:number)=>{
  for(let i=0;i<count;i++){
   const j=(i+1)%count;
   indices.push(a+i,a+j,b+i,a+j,b+j,b+i);
  }
 };
 const fan=(center:number,start:number,count:number,reverse=false)=>{
  for(let i=0;i<count;i++){
   const j=(i+1)%count;
   indices.push(center,start+(reverse?i:j),start+(reverse?j:i));
  }
 };
 const sides=neck?40:30;
 const center=vertex(.034,-.064,-.023,'#240610',1);
 const widths=[0,.18,.38,.55,.72,.865,1];
 const palette=['#2d0810','#670e21','#811322','#4a0a18','#761323','#370913'];
 let previous=0;
 for(let r=1;r<=6;r++){
  const start=positions.length/3;
  for(let i=0;i<sides;i++){
   const a=tau*i/sides,wave=sin(a*5+seed)*.52+cos(a*9-seed)*.32+sin(a*3+seed)*.16;
   const edge=neck?.986+.064*wave+.032*sin(11*a+seed):1+.088*wave+.038*sin(11*a+seed);
   const length=widths[r]*edge*(1+.072*sin(a*3+seed+r*.74))+.044*sin(7*a+.8*r+seed)*(1-widths[r]);
   const hollow=sin(a*6+r*.78)+.57*sin(a*3+seed-r);
   const ridge=r===6?(neck?-.12:-.024)+wave*.061:r===5?.029+.051*sin(4*a+seed):r===1?-.053:.071*hollow+.022;
   vertex(cos(a)*length,ridge*height,sin(a)*length,palette[r-1],.69+.22*wave+.19*hollow);
  }
  if(r===1)fan(center,start,sides);else bridge(previous,start,sides);
  previous=start;
 }
 const lining=indices.length;
 // The neck seam is oblique and spans both sides of the fitted plane.
 // Wrap the highest and lowest vertices with a rolled, uneven margin.
 if(neck)for(let k=0;k<2;k++){
  const start=positions.length/3;
  for(let i=0;i<sides;i++){
   const a=tau*i/sides,wave=.6*cos(5*a+seed)+.4*sin(11*a);
   const r=1.006+.047*wave+.011*sin(a)**2;
   const y=k===0?-.069+.024*wave:-.122-.077*Math.max(0,cos(7*a+seed))**4;
   vertex(r*cos(a),y,r*sin(a),k===0?'#510914':'#420b17',.65+.24*wave);
  }
  bridge(previous,start,sides);previous=start;
 }
 const base=positions.length/3;
 for(let i=0;i<sides;i++){
  const a=tau*i/sides,r=(neck?.883:1.008)+.044*cos(a*7+seed);
  vertex(r*cos(a),-profile.depth,r*sin(a),'#26191b',.86+.14*sin(13*a+seed),true);
 }
 bridge(previous,base,sides);
 fan(vertex(0,-profile.depth,0,'#21191a',1,true),base,sides,true);
 const liningCount=indices.length-lining;

 // A fluted closed loft. Rotating the cross section, displacing its centre
 // and tapering each ring independently avoids parallel cylinders or cards.
 const fold=(angle:number,offset:number,width:number,thickness:number,tip:number,lean:number,
  tones:string[],count:number,cloth=false,fracture=false)=>{
  const ca=cos(angle),sa=sin(angle),h=tip*height;
  const bottom=vertex(ca*offset,-.065,sa*offset,tones[0],.64,cloth);
  let prev=0,x=0,z=0;
  for(let k=0;k<tones.length;k++){
   const t=k/(tones.length-1),start=positions.length/3;
   const d=offset+lean*t*t,curve=width*.69*sin(t*PI*.84+angle)*t;
   x=d*ca-curve*sa;z=d*sa+curve*ca;
   const twist=angle+t*(cloth?.4:.72),c=cos(twist),s=sin(twist);
   const scale=fracture?1+.15*cos(t*tau):(.78+.36*sin(t*PI))*(1-(cloth?.47:.19)*t*t);
   for(let j=0;j<count;j++){
    const a=tau*j/count,noise=sin(a*3+angle*7+k*.61);
    const u=cos(a)*thickness*scale*(1+.17*noise),v=sin(a)*width*scale;
    const ragged=(fracture?.074:cloth?.056:.026)*noise*t;
    vertex(x+u*c-v*s,T.MathUtils.lerp(-.052,h,t)+ragged*height,z+u*s+v*c,
     tones[k],.91+.18*noise,cloth);
   }
   if(k===0)fan(bottom,start,count,true);else bridge(start,prev,count);
   prev=start;
  }
  fan(vertex(x,h+(fracture?-.062:.018)*height,z,tones[tones.length-1],fracture?.63:1.12,cloth),prev,count);
 };
 const flesh=['#350a14','#751024','#991a30','#590d21'];
 const strands=['#510b18','#8b1626','#ad4048'];
 const bone=['#58131f','#873335','#bd775c','#a35149'];
 const cloth=['#2d111b','#48111c','#631527'];
 for(let i=0;i<profile.bundles;i++){
  const a=seed+tau*i/profile.bundles+.21*sin(seed+5.3*i);
  fold(a,.43+.14*sin(a*3),.234+.043*cos(4*a),.173,.14+.106*sin(a*5),.096*cos(a),flesh,7);
  fold(a+.31,.62,.055,.044,.18+.12*cos(a*3),-.24+.21*sin(a),strands,5);
 }
 const count=neck||leg?1:2;
 for(let i=0;i<count;i++)fold(seed+PI*i,neck?.08:leg?.10:i?.31:.11,leg?.21:i?.083:.155,
  leg?.168:i?.052:.132,neck?.21:leg?.41:i?.16:.39,i?-.19:.055,i?flesh:bone,9,false,!i);
 const threads=['#38131d','#791523','#912332'];
 for(let i=0;i<profile.cloth;i++){
  const a=seed+tau*i/profile.cloth+.27*cos(seed+i*5.61);
  fold(a,.89,.165+.085*cos(a*3),.057,.069+.089*sin(a*5),-.09+.12*cos(a*6),cloth,5,true);
  fold(a+.13,.82,.022,.018,.15+.135*cos(a*3),-.18+.099*sin(5*a),threads,4,true);
 }
 const surface=new T.BufferGeometry();
 surface.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 surface.setAttribute('color',new T.Float32BufferAttribute(colors,3));
 surface.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 surface.setIndex(indices);surface.computeVertexNormals();
 surface.userData.lining={start:lining,count:liningCount};
 surface.computeBoundingBox();surface.computeBoundingSphere();return surface;
}
