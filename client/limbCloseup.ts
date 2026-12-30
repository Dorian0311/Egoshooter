import * as T from 'three';
import type {LooseBodyPart} from '../shared/remains';

const {sin,cos,PI}=Math;
const tau=2*PI;

/** Macro detail for the part in the player's hand. The geometry lives in
 * the fitted socket's coordinates. Never deform the shared corpse template. */
export function closeupSurface(part:LooseBodyPart,id:string){
 let seed=2166136261;
 for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619);
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const leg=part.startsWith('leg'),neck=part==='head';
 const rotation=tau*random(),depth=neck?.52:leg?1.08:1;
 const pos:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[];
 const side:number[]=[],sag:number[]=[],wear:number[]=[];
 const color=new T.Color(),end=new T.Color(),middle=new T.Color();
 // Rings have a closed seam and two caps. Each free end bends with its
 // own compliance. The root rings stay embedded even at full extension.
 function strand(a:number,r:number,h:number,w:number,d:number,lean:number,bow:number,
   kind:'muscle'|'fascia'|'skin'|'bone'|'vein',segments:number,sides:number){
  const bone=kind==='bone',skin=kind==='skin',vein=kind==='vein';
  const start=pos.length/3,phase=random()*tau,c=cos(a),s=sin(a);
  const flex=bone?0:skin?.33:kind==='muscle'?.12:.82+random()*.38;
  const fracture=bone?.041+random()*.082:0;
  const split=random()>.53,band=bone?2:skin?3:kind==='fascia'?1:0;
  const base=vein?'#270914':bone?'#5c2016':skin?'#39171b':'#370b14';
  middle.set(vein?'#451022':bone?'#9c6448':skin?'#711d1f':kind==='fascia'?'#ab5d52':'#821e23');
  end.set(vein?'#761624':bone?'#cbad81':skin?'#b46c56':kind==='fascia'?'#d3a585':'#601122');
  for(let k=0;k<=segments;k++){
   const t=k/segments,q=t*t;
   const curve=bow*sin(t*PI)+w*.52*sin(phase+t*6)*t;
   const centre=r+lean*q+d*.22*sin(phase+t*8)*t,twist=a+t*(skin?.64:1.04)*sin(phase);
   const ct=cos(twist),st=sin(twist);
   const taper=bone?1-.38*q:vein?.86+.13*sin(t*12):(.83+.34*sin(t*PI))*(1-(skin?.59:.54)*q);
   for(let j=0;j<sides;j++){
    const theta=tau*j/sides;
    const ridge=sin(3*theta+phase+t*2)*.15+sin(theta*5-phase)*.085+.059*sin(t*17+2*theta);
    const x=cos(theta)*d*taper*(1+ridge),z=sin(theta)*w*taper*(1+ridge);
    const lip=bone?fracture*sin(2*theta+phase):skin?.075*sin(theta*4+phase):.018*ridge;
    const curl=kind==='fascia'||vein?.27:skin?.11:0;
    const y=(-.04+(h+.04)*t+lip*q-curl*t*q*h)*depth;
    pos.push(c*centre-s*curve+x*ct-z*st,y,s*centre+c*curve+z*ct+x*st);
    color.set(base).lerp(middle,Math.min(1,1.9*t)).lerp(end,Math.max(0,2*t-1));
    color.multiplyScalar((.57+.43*Math.min(1,t*3))*(1+ridge+.09*sin(phase+theta*6)));
    colors.push(color.r,color.g,color.b);
    uv.push((band+.5+.42*cos(theta+phase))/4,.05+.88*t+.022*sin(theta));
    const weight=flex*q*depth;
    side.push(weight,0,0);sag.push(0,0,weight);
    wear.push(c*weight*.33,-q*h*depth*(split?.47:.09),s*weight*.33);
    if(k){
     const i=start+k*sides+j,next=start+k*sides+(j+1)%sides;
     indices.push(i,next,i-sides,next,next-sides,i-sides);
    }
   }
  }
  const top=start+segments*sides;
  for(let j=1;j<sides-1;j++)indices.push(start,start+j,start+j+1,top,top+j+1,top+j);
 }
 const lobes=neck?4:leg?8:6;
 for(let i=0;i<lobes;i++){
  const angle=rotation+tau*(i+random()*.23)/lobes,r=.38+.21*random(),h=.18+.17*random();
  strand(angle,r,h,.19,.156,.06,.03,'muscle',9,14);
  for(let j=0;j<7;j++){
   const a=angle+(j-3)*.07;
   strand(a,r+.153,h*(.88+random()*.52),.013+.018*random(),.019,-.016,.031,
    j===1?'vein':j===4?'fascia':'muscle',9,6);
  }
  strand(angle+.32,.72,.4+random()*.45,.017+random()*.023,.016,.09+random()*.28,.14,'fascia',13,7);
  strand(angle-.27,.82,.16+random()*.36,.16+random()*.1,.058,.17,.07,'skin',9,12);
  strand(angle-.19,.84,.29+random()*.2,.018,.009,.15,.06,'vein',10,6);
 }
 for(let j=0;j<(neck?3:6);j++){
  strand(rotation+j*2.4,.04+.15*random(),.24+.24*random(),.034+random()*.046,
   .025+random()*.044,.09*random(),.018,'bone',6,9);
 }
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
 g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
 g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 g.setIndex(indices);g.computeVertexNormals();
 g.morphTargetsRelative=true;
 g.morphAttributes.position=[side,sag,wear].map(data=>new T.Float32BufferAttribute(data,3));
 g.computeBoundingSphere();
 return g;
}

// Four strips of microstructure share one linear texture. Red = height,
// green = roughness. The directional grain runs along each individual fibre.
export function closeupMaterial(){
 const width=1024,height=512,bytes=new Uint8Array(width*height*4);
 let state=12341;
 for(let y=0;y<height;y++){
  const shift=2.2*sin(y*.031)+1.4*cos(y*.074);
  for(let x=0;x<width;x++){
   const strip=x>>8,i=(y*width+x)*4;
   const grain=((state=Math.imul(state,1664525)+1013904223>>>0)>>>24)/255-.5;
   const thread=sin((x+shift)*.89)*.62+sin((x+shift*.7)*.36)*.38;
   const relief=strip===2?grain*1.6:strip===3?grain*.89+thread*.2:thread*.78+grain*.42;
   bytes[i]=128+relief*75;
   bytes[i+1]=(strip===2?158:strip===3?111:strip===1?98:78)+relief*45;
   bytes[i+2]=155+relief*68+grain*35+sin(x*.093+shift)*14;
   bytes[i+3]=255;
  }
 }
 const map=new T.DataTexture(bytes,width,height);
 map.generateMipmaps=true;map.anisotropy=4;
 map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter;map.needsUpdate=true;
 const material=new T.MeshStandardMaterial({name:'held-socket',vertexColors:true,
  bumpMap:map,bumpScale:.0026,roughnessMap:map,roughness:.95,side:T.DoubleSide});
 material.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',
   `#include <roughnessmap_fragment>
    #ifdef USE_ROUGHNESSMAP
     diffuseColor.rgb*=.49+.78*texelRoughness.b;
    #endif`);
 };
 material.addEventListener('dispose',()=>map.dispose());
 return material;
}
