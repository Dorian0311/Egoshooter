import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {World} from '../shared/world';
import {projectBoxUVs} from './materials';
import {batchStaticMeshes} from './scenery';
import {bakeMillFloor} from './foundryLighting';
import {bakeMillWear,millScuffs} from './millFinishes';
import {foundrySparks} from './foundrySparks';
import {primeHallDepth} from './foundryDepth';
import {fieldSearchlight} from './fieldSearchlight';

// All enamel panels, paint stencils and warning tape share one mipmapped sheet.
// Leave a gutter around each cell so text stays clear on the far wall.
function millMarkings(){
 const canvas=document.createElement('canvas');canvas.width=1536;canvas.height=2304;
 const c=canvas.getContext('2d')!;
 const labels=['GIESSEREI  13','SCHMELZE  02','KRAN  04','TRAGLAST  12 t',
  'R  /  08','S  /  21','R  /  37','S  /  16','OFEN   I','OFEN   II','OFEN   III',
  '','HITZE','FORMGUT','GUSSSTAHL','GLÜHEND'];
 let seed=3411;
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 for(const [index,text] of labels.entries()){
  c.save();
  c.translate(index%2*768,Math.floor(index/2)*192);
  c.beginPath();c.rect(8,8,752,176);c.clip();
  const stencil=index>=4&&index<=7;
  if(!stencil){
   c.fillStyle=index===11?'#daa046':index===12?'#902d17':'#1f2729';c.fillRect(0,0,768,192);
   c.strokeStyle='#d5bc8e';c.lineWidth=5;c.strokeRect(17,17,734,158);
   for(const x of [32,736])for(const y of [32,160]){
    c.fillStyle='#130f0a';c.beginPath();c.arc(x,y,8,0,Math.PI*2);c.fill();
    c.fillStyle='#a79675';c.fillRect(x-4,y-5,8,5);
   }
  }
  if(index===11){
   c.fillStyle='#191d1b';c.transform(1,0,-.67,1,0,0);
   for(let x=0;x<920;x+=178)c.fillRect(x,0,87,192);
  }else{
   c.fillStyle=stencil?'#ccbb96':'#eeddb7';
   c.font='900 '+(stencil?164:118)+'px Arial';c.textAlign='center';c.textBaseline='middle';
   c.fillText(text,384,100,662);
  }
  c.globalCompositeOperation='destination-out';
  for(let i=0;i<1300;i++){
   c.fillStyle=i%6?'#0000006a':'#000000ea';
   c.fillRect(random()*768,random()*192,i%7+1,i%4+1);
  }
  for(let i=0;i<39;i++)c.fillRect(random()*768,random()*192,1+random()*2,random()*72);
  c.restore();
 }
 // Three vertical sheets below the enamel atlas. Stains and torn edges
 // are fixed in the print and remain in register with each fold.
 for(let sheet=0;sheet<3;sheet++){
  c.save();
  c.translate(512*sheet,1536);
  c.beginPath();c.rect(8,8,496,752);c.clip();
  const ink='#282824',paper='#c1ac84',red='#813327';
  c.fillStyle=sheet===1?red:paper;c.fillRect(0,0,512,768);
  if(sheet===1){
   c.fillStyle=paper;c.beginPath();c.arc(256,364,182,0,Math.PI*2);c.fill();
   c.save();c.translate(256,364);c.rotate(Math.PI/4);c.fillStyle=ink;
   for(let i=0;i<4;i++){
    c.fillRect(-21,-119,42,140);c.fillRect(0,-119,117,42);c.rotate(Math.PI/2);
   }
   c.restore();
  }else{
   const dark=sheet===2;
   c.strokeStyle=ink;c.lineWidth=7;c.strokeRect(29,30,454,705);
   c.fillStyle=dark?ink:red;c.fillRect(42,43,428,369);
   c.fillStyle=paper;
   for(const x of [113,258]){
    c.beginPath();c.moveTo(x+95,90);c.lineTo(x+160,90);c.lineTo(x+70,213);
    c.lineTo(x+138,184);c.lineTo(x+8,371);c.lineTo(x+52,248);
    c.lineTo(x-7,275);c.closePath();c.fill();
   }
   c.textAlign='center';c.fillStyle=ink;c.font='900 57px Georgia';
   c.fillText(dark?'WERKSCHUTZ':'SPERRBEZIRK',256,493,406);
   c.fillRect(51,517,410,6);
   c.font='bold 34px Georgia';c.fillText('Zutritt nur mit Ausweis',256,578,395);
   c.font='bold 23px monospace';c.fillText('GIESSEREI 13  /  TOR '+(dark?'IV':'II'),256,681);
  }
  const grime=c.createLinearGradient(0,0,77,768);
  grime.addColorStop(0,'#1d130d9a');grime.addColorStop(.15,'#25150916');
  grime.addColorStop(.72,'#30251522');grime.addColorStop(1,'#29170c86');
  c.fillStyle=grime;c.fillRect(0,0,512,768);
  for(let n=0;n<4100;n++){
   c.fillStyle=n%3?'#1a120f2c':'#d6bd8b35';
   c.fillRect(random()*512,random()*768,random()*4,random()*7);
  }
  c.globalCompositeOperation='destination-out';c.fillStyle='black';
  for(let i=0;i<510;i++)c.fillRect(random()*512,746-random()**4*42,random()*11,58);
  for(let i=0;i<260;i++)c.fillRect(random()*512,random()*768,1+random()*5,random()*11);
  c.restore();
 }
 const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
 return new T.MeshBasicMaterial({map,alphaTest:.5});
}

function furnaceSurface(){
 const elapsed={value:0};
 const material=new T.ShaderMaterial({uniforms:{elapsed},vertexShader:`
  varying vec2 coord;
  void main(){coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
 `,fragmentShader:`
  varying vec2 coord;
  uniform float elapsed;
  float hash(vec2 p){return fract(sin(dot(mod(p,100.),vec2(12.9898,78.233)))*43758.54);}
  float noise(vec2 p){
   vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
   return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),u.x),u.y);
  }
  void main(){
   // Each opening occupies a separate strip in noise space. Flames travel
   // upward faster than the darker eddies under the refractory arch.
   float chamber=floor(coord.x*.5);
   float u=coord.x-2.*chamber;
   vec2 st=coord*vec2(7.,3.)-vec2(0.,elapsed*(1.22+.12*chamber));
   float eddy=noise(st*.81);
   st.x+=eddy*.95;
   float flame=noise(st*vec2(1.7,.74))*.73+noise(st*3.86)*.27;
   float edge=1.-smoothstep(.26,.51,abs(u-.5));
   float hot=clamp(.91+(flame-.45)*.87+.22*eddy-coord.y*.97+.11*edge,0.,1.);
   float skirt=1.-smoothstep(.0,.06,coord.y);
   hot*=.6+.4*edge;
   gl_FragColor=vec4(vec3(.08+hot*hot*5.8,pow(hot,4.)*1.67,pow(hot,8.)*.35)+skirt*vec3(3.,.84,.12),1.);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
  }`});
 return {material,elapsed};
}

// Break up paving repeats at metre scale, with soot along the track and
// irregular patches of damp stone. Use the existing PBR roughness and normal maps.
export function shadeMillPaving(floor:T.MeshStandardMaterial,paint:T.MeshStandardMaterial,lighting:T.Texture){
 floor.customProgramCacheKey=()=>'mill-floor-v3';
 const paving:T.MeshStandardMaterial['onBeforeCompile']=shader=>{
  shader.uniforms.millLighting={value:lighting};
  shader.fragmentShader='uniform sampler2D millLighting;\n'+shader.fragmentShader
   .replace('#include <color_fragment>',`#include <color_fragment>
     vec4 field = texture2D(millLighting,vMapUv*(3./75.)+.5);
     float wear = (field.a*255.-128.)/127.;
     float soot = max(-wear,0.);
     float polished = max(wear,0.);
     float damp = smoothstep(.25,.91,field.b + .55*(diffuseColor.g-.06));
     diffuseColor.rgb *= mix(vec3(.91,.87,.82),vec3(.39,.4,.43),damp) * field.r;
     diffuseColor.rgb *= vec3(1.) - vec3(.70,.81,.87)*soot + vec3(.47,.52,.57)*polished;`)
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
     roughnessFactor = clamp(roughnessFactor*mix(1.29,.48,damp)+.32*soot-.34*polished,.12,.9);`)
   .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
     reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.08,.14,.21)*field.g;
     reflectedLight.indirectSpecular *= field.r;`);
 };
 // Both materials receive their own shadow hooks after the hall is built.
 // Share only the unwrapped paving code.
 floor.onBeforeCompile=paving;
 paint.customProgramCacheKey=()=>'mill-painted-paving-v2';
 paint.onBeforeCompile=(shader,renderer)=>{
  paving(shader,renderer);
  shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
     // Pigment wears through to the same stone in joints and low spots.
     float coverage=smoothstep(.003,.043,diffuseColor.g);
     vec3 yellow=vec3(.39,.177,.03)*(.51+5.4*diffuseColor.g);
     diffuseColor.rgb=mix(diffuseColor.rgb,yellow,coverage*.87);`);
 };
}

function glowTexture(){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
 const c=canvas.getContext('2d')!,gradient=c.createRadialGradient(64,64,0,64,64,64);
 gradient.addColorStop(0,'#ffb13b8c');gradient.addColorStop(.28,'#ff721d50');
 gradient.addColorStop(.6,'#fa4a181f');gradient.addColorStop(1,'#ff430800');
 c.fillStyle=gradient;c.fillRect(0,0,128,128);
 const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;return texture;
}

export function createFoundry(scene:T.Scene,world:World,get:(color:string)=>T.MeshStandardMaterial){
 const root=new T.Group();root.name='Gießerei 13';scene.add(root);
 const steel=get('#42594d'),wall=get('#c1b59a').clone(),floor=get('#77766b').clone();
 floor.color.set('#818c94');floor.roughness=.61;
 const paint=floor.clone();
 paint.name='mill-painted-paving';paint.polygonOffset=true;paint.polygonOffsetUnits=-1;
 const floorLighting=bakeMillFloor(world);
 bakeMillWear(floorLighting);
 shadeMillPaving(floor,paint,floorLighting);
 wall.color.set('#817b74');
 const shadow=new T.MeshStandardMaterial({color:'#293336',metalness:.53,roughness:.59});
 const brass=shadow.clone();brass.color.set('#cc8732');
 const oxide=steel.clone();oxide.color.set('#c25e39');
 const enamel=steel.clone();enamel.color.set('#557980');
 const char=shadow.clone();char.color.set('#292321');
 const rust=shadow.clone();rust.color.set('#6c3720');
 const bright=shadow.clone();bright.color.set('#a9a59a');
 const lamp=new T.MeshBasicMaterial({color:new T.Color(3.2,1.8,.73)});
 const red=new T.MeshBasicMaterial({color:new T.Color(3,.16,.017)});
 const glass=new T.MeshBasicMaterial({color:'#9db3b8'});
 const plates=millMarkings();
 const fire=furnaceSurface(),lights:T.PointLight[]=[];
 const glow=new T.MeshBasicMaterial({map:glowTexture(),blending:T.AdditiveBlending,transparent:true,depthWrite:false,side:T.DoubleSide});
 function place(geometry:T.BufferGeometry,x:number,y:number,z:number,mat:T.Material,cast=true){
  const piece=new T.Mesh(geometry,mat);
  piece.position.set(x,y,z);piece.castShadow=cast;piece.receiveShadow=mat instanceof T.MeshStandardMaterial;
  root.add(piece);return piece;
 }
 function box(x:number,y:number,z:number,w:number,h:number,d:number,mat:T.Material,cast=true){
  const geometry=new T.BoxGeometry(w,h,d);
  if(mat instanceof T.MeshStandardMaterial&&mat.map)projectBoxUVs(geometry,new T.Vector3(x,y,z));
  return place(geometry,x,y,z,mat,cast);
 }
 function stripe(x:number,z:number,w:number,d:number,yaw=0){
  // Rotate before projecting so the grooves line up through each stripe.
  const geometry=new T.BoxGeometry(w,.0016,d).rotateY(yaw);
  projectBoxUVs(geometry,new T.Vector3(x,.0008,z));
  return place(geometry,x,.0008,z,paint,false);
 }
 function label(index:number,x:number,y:number,z:number,width:number,yaw:number){
  const face=new T.PlaneGeometry(width,width*.25);
  const uv=face.getAttribute('uv');
  for(let i=0;i<uv.count;i++){
   uv.setXY(i,(index%2+.012+uv.getX(i)*.976)*.5,1-(Math.floor(index/2)+.048+(1-uv.getY(i))*.904)/12);
  }
  const plate=place(face,x,y,z,plates,false);plate.rotation.y=yaw;
  return plate;
 }
 function notice(sheet:number,x:number,top:number,z:number,width:number,hanging=false){
  const face=new T.PlaneGeometry(width,width*1.5,hanging?24:1,hanging?6:1);
  const {uv,position}=face.attributes;
  for(let i=0;i<uv.count;i++){
   const u=uv.getX(i),v=uv.getY(i);
   uv.setXY(i,(sheet+.018+.964*u)/3,(.012+.976*v)/3);
   if(hanging){
    const fold=Math.sin(19*u+v*.54)+.44*Math.sin(32*u-v);
    position.setZ(i,fold*(1-v)*.067);
    position.setY(i,position.getY(i)+.026*(1-v)*fold);
   }
  }
  if(hanging){
   // The reverse of the cloth shows the mirrored print in the same batch.
   const front=face.index!.array;
   face.setIndex([...front,...front.slice().reverse()]);
  }
  const print=place(face,x,top-width*.75,z,plates,false);
  if(hanging){
   print.rotation.y=-Math.PI/2;
   pipe(x,top,z,.033,width+.14,shadow,'z',false);
  }
 }
 function pipe(x:number,y:number,z:number,r:number,length:number,mat:T.Material,axis:'x'|'y'|'z'='y',cast=r>.13){
  const geometry=new T.CylinderGeometry(r,r,length,r<.08?6:r<.19?10:r<.8?16:36);
  if(mat instanceof T.MeshStandardMaterial&&mat.map){
   const uv=geometry.getAttribute('uv');
   for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*Math.PI*r+x,uv.getY(i)*length*.5+z);
  }
  const tube=place(geometry,x,y,z,mat,cast);
  if(axis==='x')tube.rotation.z=Math.PI/2;
  if(axis==='z')tube.rotation.x=Math.PI/2;
  return tube;
 }
 function heat(x:number,y:number,z:number,intensity:number,range:number){
  const light=new T.PointLight('#ff651d',intensity,range,2);light.position.set(x,y,z);
  light.userData.powerScale=intensity;scene.add(light);lights.push(light);
 }
 // Shallow industrial fittings follow the solid spans in shared/world.ts.
 // Front doors swing inward at x−1.9. The side walls have opening glass
 // and a central passage, so only the end piers carry service cabinets.
 function switchgear(x:number,z:number,side:number,colour:T.MeshStandardMaterial){
  box(x,1.66,z,.116,1.84,1.58,colour,false);
  const front=x+side*.072;
  box(front,1.66,z,.038,1.72,.04,shadow,false);
  for(const s of [-1,1]){
   const panel=z+s*.39;
   box(front,2,panel,.04,.46,.54,shadow,false);
   box(front+side*.027,2.075,panel,.018,.155,.38,glass,false);
   box(front+side*.028,1.895,panel,.012,.048,.29,s>0?red:brass,false);
   box(front,1.48,z+s*.154,.08,.28,.046,steel,false);
   for(let j=0;j<3;j++)box(front,1.02+j*.084,panel,.05,.031,.45,shadow,false);
   pipe(x,.4,panel,.065,.8,shadow);
  }
  box(front,2.63,z,.14,.08,1.74,shadow,false);
  pipe(x,2.94,z,.057,.64,oxide);
 }
 function serviceBay(b:World['buildings'][number],index:number){
  const {x,z,w,d}=b,side=Math.sign(z),front=z-side*d/2;
  const accent=index%2?oxide:enamel;
  const entry=(depth:number)=>front-side*depth;
  // Entrance lintel and sloping canopy stay above the room nameplates.
  box(x,3.8,entry(.54),7.18,1.02,.15,shadow,false);
  box(x,4.51,entry(.75),8.35,.116,1.54,accent,true).rotation.x=-side*.116;
  box(x,4.42,entry(1.51),8.42,.177,.104,steel,false);
  box(x,3.219,entry(.369),4.3,.193,.18,steel,false);
  box(x,3.125,entry(.374),1.85,.042,.105,lamp,false);
  for(const s of [-1,1]){
   const post=x+s*2.114;
   box(post,1.58,entry(.316),.202,3.16,.144,shadow,false);
   box(post,.433,entry(.368),.219,.866,.095,accent,false);
   for(let j=0;j<3;j++)box(post,1+j*.182,entry(.395),.18,.084,.025,brass,false);
   box(x+s*3.79,4.002,entry(.79),.103,1.28,.092,shadow,false).rotation.x=-side*.844;
   const wallX=x+s*(w/2+.24);
   for(const a of [-1,1]){
    const face=z+a*d/2;
    box(x+s*5.5,.201,face+a*.253,6.99,.402,.074,steel,false);
    box(x+s*5.5,.414,face+a*.264,7.02,.05,.125,shadow,false);
    box(x+s*8.985,2.024,face+a*.184,.224,4.048,.21,accent,false);
    pipe(x+s*8.72,2.047,face+a*.314,.079,4.094,shadow);
    for(const y of [.57,3.52])pipe(x+s*8.72,y,face+a*.314,.097,.097,steel);
    // Continue the plinth along each flank. Do not bridge the open doorway.
    box(wallX,.207,z+a*4.74,.073,.414,6.47,steel,false);
    const pane=z+a*3.25;
    for(const edge of [-1,1])box(wallX,1.979,pane+edge*1.684,.148,1.65,.128,shadow,false);
    box(wallX,1.154,pane,.29,.115,3.46,accent,false);
    box(wallX,2.841,pane,.27,.15,3.46,steel,false);
   }
   box(wallX,3.825,z,.16,.29,d+.22,shadow,false);
   pipe(wallX,3.24,z,.095,d,accent,'z');
   for(const dz of [-5.47,0,5.47])box(wallX,3.21,z+dz,.236,.32,.096,shadow,false);
   if(s===(index%2?1:-1))switchgear(wallX+s*.027,z-side*6.37,s,enamel);
   else{
    const panel=z-side*6.47;
    box(wallX,2.15,panel,.114,1.28,1.94,shadow,false);
    for(let k=0;k<6;k++)box(wallX+s*.09,1.668+k*.19,panel,.152,.093,1.78,steel,false).rotation.z=s*.48;
   }
   // Cable trays and vertical feeds above the furniture inside the workshops.
   pipe(x+s*5.41,3.43,z,.088,d-.67,accent,'z');
   for(const dz of [-5.8,0,5.8])box(x+s*5.41,3.682,z+dz,.302,.61,.082,shadow,false);
   const inner=z+side*(d/2-.271);
   box(x+s*5.53,.237,inner,6.86,.394,.12,accent,false);
   box(x+s*5.53,2.907,inner,6.84,.179,.119,shadow,false);
   for(let j=0;j<3;j++){
    const feed=x+s*(6.4+j*.27);
    pipe(feed,1.695,inner,.074,2.41,j===0?oxide:steel);
    pipe(feed,1.15,inner,.098,.147,shadow);
   }
  }
  // Soffits over the side rooms. Their footprint stays on the existing roof.
  box(x,4.282,entry(.477),w+1,.298,.117,shadow,false);
  box(x,4.29,z+side*(d/2+.477),w+1,.279,.117,steel,false);
 }
 // Different working silhouettes above the factory modules. The elevated
 // rooms and ducts sit behind the parapet and never close the cross aisles.
 function roofPlant(b:World['buildings'][number]){
  const side=Math.sign(b.z),x=b.x,front=b.z-side*b.d/2;
  const depth=(m:number)=>front+side*m;
  const grille=(cx:number,y:number,z:number)=>{
   pipe(cx,y,z,.817,.35,shadow,'z',false);
   for(let j=0;j<4;j++)box(cx,y,z-side*.181,.115,1.42,.051,steel,false).rotation.z=j*Math.PI/4;
   pipe(cx,y,z-side*.231,.21,.122,oxide,'z',false);
  };
  if(b.name==='LEITSTAND'){
   // An elevated control booth with projecting observation glass.
   box(x,5.056,depth(3.21),12.07,1.516,4.95,enamel,true);
   box(x,7.045,depth(3.319),11.684,2.51,4.792,shadow,false);
   box(x,8.326,depth(3.19),12.49,.262,5.89,steel,true);
   box(x,8.271,depth(.207),12.49,.255,.085,brass,false);
   box(x,6.044,depth(.718),12.133,.171,.544,steel,false);
   for(let k=-4;k<=4;k++){
    const cx=x+1.276*k;
    box(cx,7.06,depth(.84),1.219,1.794,.142,k===-2||k===4?enamel:glass,false).rotation.x=-side*.084;
    box(cx,7.408,depth(.697),1.269,.058,.068,shadow,false);
    if(k%3===0)box(cx,7.831,depth(.67),1.023,.053,.046,lamp,false);
   }
   for(const s of [-1,1]){
    box(x+s*5.96,6.2,depth(3.225),.196,3.8,4.77,oxide,false);
    for(let i=0;i<3;i++)box(x+s*6.084,7,depth(1.829+i*1.398),.095,1.738,1.279,glass,false);
    pipe(x+s*5.48,9.126,depth(2.93),.056,1.553,shadow);
    pipe(x+s*5.48,9.886,depth(2.93),.091,.192,red,'y',false);
   }
  }else if(b.name==='KOKEREI'){
   // A bank of dust cyclones. The tapered hoppers feed the room below.
   for(let j=-1;j<=1;j++){
    const cx=x+j*3.897,r=j===0?1.64:1.319,top=j===0?10.35:8.68,mid=6.112;
    place(new T.CylinderGeometry(r,.421,1.808,18),cx,5.208,depth(3.2),oxide);
    pipe(cx,(mid+top)*.5,depth(3.2),r,top-mid,steel,'y',false);
    for(const y of [mid,mid+.535,top-.432,top])pipe(cx,y,depth(3.2),r+.052,.116,shadow,'y',false);
    pipe(cx,top+.446,depth(3.2),.601,.819,oxide,'y',false);
    pipe(cx,top+.88,depth(3.2),.73,.14,shadow,'y',false);
    for(const s of [-1,1])box(cx+s*(r-.151),5.226,depth(3.2),.169,1.864,.217,shadow,false);
   }
   pipe(x,7.305,depth(1.82),.344,13.32,oxide,'x',false);
   for(const dx of [-6.31,-2.36,2.36,6.31])pipe(x+dx,7.305,depth(1.82),.411,.146,shadow,'x',false);
  }else if(b.name==='WALZWERK'){
   // Parallel recuperators with crowns, trunnions and external intake fans.
   for(const s of [-1,1]){
    const cx=x+s*3.39;
    pipe(cx,5.938,depth(4.41),1.49,6.033,steel,'z');
    for(const m of [1.476,2.875,5.735,7.326])pipe(cx,5.938,depth(m),1.546,.184,oxide,'z',false);
    grille(cx,5.938,depth(1.294));
    pipe(cx,8.069,depth(5.194),.551,1.658,shadow,'y',false);
    pipe(cx,8.933,depth(5.194),.723,.21,oxide,'y',false);
   }
  }else{
   // Stagger the roof monitors rather than repeating the same pitched roof.
   const count=b.name==='SCHROTTLAGER'?2:3;
   const height=b.name==='FORMEREI'?2.677:b.name==='WERKZEUGBAU'?1.85:1.43;
   for(let k=0;k<count;k++){
    const cx=x+(k-(count-1)/2)*5.11;
    const housing=box(cx,4.298+height*.5,depth(4.21),4.595,height,5.912,b.name==='WERKZEUGBAU'?enamel:steel,false);
    const p=housing.geometry.getAttribute('position');
    for(let i=0;i<p.count;i++)if(p.getY(i)>0)p.setY(i,p.getY(i)-.05-side*.144*p.getZ(i));
    housing.geometry.computeVertexNormals();
    box(cx,4.25+height,depth(4.164),5.01,.172,6.702,shadow,true).rotation.x=side*.144;
    if(b.name==='FORMEREI'){
     grille(cx,5.763,depth(1.189));
    }else{
     for(let j=-1;j<=1;j++)box(cx+1.387*j,4.325+height*.614,depth(1.193),1.292,height*.593,.165,glass,false);
    }
    for(const s of [-1,1])box(cx+2.151*s,4.471+height*.5,depth(1.196),.089,height+.348,.18,oxide,false);
   }
  }
 }
 // Rear retaining walls and the two end galleries. Recessed clerestories
 // align with the cross passages and leave the thresholds visually clear.
 function perimeter(s:number){
  const z=s*36.345;
  for(let i=-2;i<=2;i++){
   const x=i*12;
   box(x,7.383,z,10.87,3.225,.435,shadow,false);
   for(let j=-3;j<=3;j++){
    box(x+j*1.485,7.45,z-s*.248,1.392,2.77,.112,(i+j+s)%4===0?enamel:glass,false);
   }
   for(const y of [5.894,7.742,8.906])box(x,y,z-s*.345,10.74,.117,.225,steel,false);
   box(x,3.942,z,6.324,2.016,.366,shadow,false);
   if(i%2===0){
    for(let n=0;n<6;n++)box(x,3.161+n*.305,z-s*.19,5.864,.158,.15,steel,false).rotation.x=.47*s;
   }else{
    label(11,x,4.729,z-s*.21,1.55,s>0?Math.PI:0);
    for(const dir of [-1,1])box(x+dir*1.88,3.967,z-s*.194,.151,1.773,.073,oxide,false).rotation.z=dir*.69;
   }
   box(x,2.761,z-s*.046,3.15,.202,.193,shadow,false);
   box(x,2.703,z-s*.156,2.959,.095,.051,lamp,false);
  }
  for(const x of [-30,-18,-6,6,18,30]){
   box(x,5,z,.561,10,.342,steel,false);
   box(x,5,z-s*.21,.708,10,.092,shadow,false);
   pipe(x-.537,4.725,z,.122,9.451,oxide);
   for(const y of [.53,3.14,6.41,9.207])pipe(x-.537,y,z,.163,.098,shadow,'y',false);
  }
  for(const dir of [-1,1]){
   const x=s*36.328;
   for(const m of [14,22,30]){
    box(x,5,dir*m,.31,10,.552,steel,false);
    box(x-s*.191,5,dir*m,.096,10,.701,shadow,false);
    box(x,7.159,dir*(m+4),.37,3.306,6.66,shadow,false);
    for(const j of [1.73,3.24,4.75,6.26]){
     box(x-s*.216,7.159,dir*(m+j),.102,2.97,1.394,glass,false);
    }
    box(x-s*.299,7.643,dir*(m+4),.139,.11,6.626,steel,false);
   }
   for(const y of [3.692,4.344])pipe(x-s*.06,y,dir*23.862,.211,24.694,y<4?oxide:steel,'z',false);
  }
 }
 box(0,-.16,0,75,.32,75,floor,false);
 // Fix the paper notices to the inside of the north pillars. Hang the
 // two larger sheets under the crane, above the walkable space.
 for(const [x,sheet] of [[6,0],[18,1]]){
  box(x,2.973,-11.376,.78,1.18,.047,shadow,false);
  notice(sheet,x,3.53,-11.346,.74);
 }
 notice(1,-2.085,7.36,-6.98,1.78,true);
 notice(2,-2.085,7.36,6.81,1.63,true);
 const finishes={char,rust,bright,paint:brass};
 for(const [key,geometry] of millScuffs(world))place(geometry,0,0,0,finishes[key],false);
 for(const [index,b] of world.buildings.entries()){
  serviceBay(b,index);
  roofPlant(b);
 }
 for(const b of world.boxes){
  const {x,y,z,w,h,d}=b;
  if(b.kind==='millWall'){
   box(x,y,z,w,h,d,wall);
   box(x,1.17,z,w+.08,2.34,d+.08,steel);
   box(x,2.4,z,w+.09,.12,d+.09,brass);
  }else if(b.kind==='girder'){
   box(x,y,z,.51,h,d,steel);
   for(const side of [-1,1])box(x+side*.35,y,z,.1,h,d,shadow);
   box(x,.49,z,w,.98,d,shadow);
   for(let j=0;j<4;j++)box(x,1.1+j*.29,z,w+.004,.132,d+.004,brass,false);
   box(x,5.75,z,1.16,.52,1.24,oxide);
   for(const dy of [.22,.74,5.75])for(const side of [-1,1])pipe(x+side*.27,dy,z,.057,.86,steel,'z');
  }else if(b.kind==='cover'){
   // Strapped steel bins use the same dimensions as their collision boxes.
   const number=(x>0?2:0)+(z>0?1:0);
   const tall=h>1.5;
   const shell=new RoundedBoxGeometry(w-.08,h-.06,d-.08,1,.065);
   projectBoxUVs(shell,new T.Vector3(x,y,z),1.85);
   place(shell,x,y,z,Math.abs(x)===21?oxide:steel);
   for(const sign of [-1,1]){
    box(x,y+sign*(y-.075),z,w,.15,d,shadow);
    const side=x+sign*w/2,end=z+sign*d/2;
    for(const dir of [-1,1]){
     box(x+sign*(w/2-.16),y,z+dir*(d/2-.05),.13,h,.1,brass);
     // Fork pockets, corner shoes and the recessed locking pins on the lid.
     box(side-sign*.028,.083,z+dir*d*.24,.06,.114,.36,steel,false);
     box(side-sign*.006,.08,z+dir*d*.24,.02,.081,.29,shadow,false);
     box(side-sign*.111,h-.097,z+dir*(d/2-.13),.228,.178,.239,steel,false);
     pipe(side,h-.091,z+dir*(d/2-.13),.045,.013,shadow,'x');
    }
    for(const n of [-2,-1,1,2]){
     const rib=z+n*d*.164;
     box(side-sign*.04,y,rib,.08,h-.25,.09,shadow,false);
     for(const dy of [.21,h-.21])pipe(side-sign*.008,dy,rib,.026,.026,steel,'x');
    }
    // Narrow ID panels leave the welded ribs and the hazard band visible.
    const panelWidth=d*.53;
    box(side-sign*.022,h*.62,z,.056,panelWidth*.29,panelWidth,shadow,false);
    label(4+number,side+sign*.012,h*.62,z,panelWidth*.92,sign*Math.PI/2);
    box(side-sign*.023,h*.36,z,.052,.09,d-.16,tall?oxide:brass,false);
    // Patches fit between the two outer ribs, below the warning tape.
    if((tall||x===0)&&sign===Math.sign(z)){
     const repair=z+Math.sign(x||z)*d*.404;
     box(side-sign*.023,h*.568,repair,.038,h*.267,d*.116,enamel,false);
     for(const edge of [-1,1]){
      box(side-sign*.003,h*(.568+edge*.132),repair,.008,.016,d*.108,bright,false);
      for(const bolt of [-1,1])pipe(side+sign*.003,h*(.568+edge*.096),repair+bolt*d*.038,.017,.024,shadow,'x',false);
     }
    }
    if(tall){
     for(const dir of [-1,1])label(11,side-sign*.03,h-.33,z+dir*d*.374,.46,sign*Math.PI/2);
    }
    for(const dir of [-1,1]){
     const latch=x+dir*w*.23;
     box(latch,h-.19,z+sign*d/2,.132,.304,.046,shadow,false);
     box(latch,h-.24,z+sign*(d/2+.03),.078,.12,.038,steel,false);
     pipe(latch,h-.105,z+sign*(d/2+.03),.027,.175,steel,'x');
    }
    box(x,h-.22,end-sign*.035,w-.24,.08,.07,brass,false);
    label(tall?14:13,x,h*.52,end-sign*.034,w*.48,sign<0?Math.PI:0);
   }
  }
 }
 for(const s of [-1,1]){
  perimeter(s);
  // Crane rails, walkways and service mains above both flanks.
  const z=11.8*s;
  box(0,8.48,z,74,.86,.48,steel);
  box(0,8.08,z,74,.14,.82,shadow);
  box(0,5.54,z+1.23*s,74,.18,2.2,shadow);
  for(const height of [6.18,6.65])box(0,height,z+.25*s,74,.056,.055,brass,false);
  for(let x=-36;x<=36;x+=3)box(x,6.09,z+.25*s,.07,1.1,.07,brass,false);
  for(const [index,height] of [5.1,4.55].entries()){
   pipe(0,height,z+.88*s,.235,73,index?oxide:steel,'x');
   for(let x=-35;x<36;x+=5)pipe(x,height,z+.88*s,.298,.16,shadow,'x');
  }
  for(const x of [-30,-18,-6,6,18,30]){
   if(s>0)box(x,9.12,0,.32,.44,25,steel);
   box(x,10.48,s*6,.36,.33,12.32,steel).rotation.x=.204*s;
   for(let i=0;i<5;i++){
    box(x,9.92,(i*2.33+1.15)*s,.16,.16,2.79,shadow).rotation.x=(i%2?.56:-.56)*s;
   }
   box(x,8.7,6*s,2.22,.19,.68,shadow);
   box(x,8.57,6*s,2,.08,.52,lamp,false);
  }
  // Alternating roof panes let daylight through the sawtooth canopy.
  for(let n=0;n<12;n++){
   const x=-33+n*6;
   box(x,10.71,6.15*s,5.95,.16,12.5,n%3===1?glass:steel,n%3!==1).rotation.x=.204*s;
   if(n%3===1)for(let k=-2;k<=2;k++)box(x+k,10.58,6.15*s,.062,.1,12.5,shadow,false).rotation.x=.204*s;
  }
  for(const x of [-26,-11,11,26]){
   box(x,5.18,8.15*s,2.5,.18,.4,shadow);
   box(x,5.07,8.15*s,2.32,.08,.32,lamp,false);
   for(const dx of [-1,1])pipe(x+dx,7.12,8.15*s,.024,3.8,shadow);
  }
  // Refractory arches and counterweighted doors. Only the centre hearth is
  // fully open. The opposite bank has a different firing sequence.
  const face=36.39*s,back=(offset:number)=>face-s*offset;
  const toward=-s*Math.PI/2;
  box(face,4.85,0,.21,9.7,15,shadow);
  for(let i=-1;i<=1;i++){
   const chamber=i+1+(s>0?0:3),bay=i*4.6;
   const opening=new T.Shape();
   opening.moveTo(-1.78,.28);opening.lineTo(1.78,.28);opening.lineTo(1.78,2.88);
   opening.absellipse(0,2.88,1.78,1.37,0,Math.PI,false,0);opening.closePath();
   const window=new T.ShapeGeometry(opening,8),uv=window.getAttribute('uv');
   for(let j=0;j<uv.count;j++)uv.setXY(j,2*chamber+.5+uv.getX(j)/3.56,(uv.getY(j)-.28)/3.97);
   place(window,back(.125),0,bay,fire.material,false).rotation.y=toward;
   const rim=place(new T.RingGeometry(1.77,2.1,18,1,0,Math.PI),back(.14),2.88,bay,oxide,false);
   rim.rotation.y=toward;rim.scale.y=.77;
   for(let k=0;k<=14;k++){
    const a=k*Math.PI/14;
    box(back(.162),2.88+1.49*Math.sin(a),bay+1.93*Math.cos(a),.045,.33,.041,shadow,false).rotation.x=Math.PI/2-a;
   }
   for(const dir of [-1,1]){
    const pillar=bay+dir*1.95;
    box(back(.19),1.44,pillar,.18,2.88,.34,oxide,false);
    box(back(.33),2.52,bay+dir*2.15,.22,5.04,.16,steel,false);
    for(let k=0;k<4;k++)box(back(.28),.19+k*.7,pillar,.046,.054,.33,shadow,false);
    pipe(back(.38),5.24,bay+dir*1.73,.064,.84,brass);
   }
   const lift=i===0?4.37:i*s===1?2.45:1.04;
   const height=4.95-lift;
   box(back(.29),lift+height/2,bay,.23,height,4.03,steel,false);
   box(back(.43),lift+.04,bay,.14,.13,4.11,oxide,false);
   if(i!==0){
    for(let j=lift+.27;j<4.8;j+=.55)box(back(.43),j,bay,.16,.09,4,shadow,false);
    for(const dir of [-1,1])box(back(.51),lift+height/2,bay+dir*1.08,.12,height,.13,oxide,false);
    label(11,back(.54),lift+.19,bay,1.67,toward);
   }
   label(8+i+1,back(.55),4.66,bay,1.92,toward);
   box(back(.34),.135,bay,.52,.27,4.07,steel,false);
   box(back(.425),.282,bay,.16,.035,3.55,lamp,false);
  }
  box(back(.26),6.95,0,.24,2.98,11.38,steel,false);
  label(s>0?0:1,back(.39),6.95,0,10.64,toward);
  place(new T.PlaneGeometry(19,11),back(.64),2.19,0,glow,false).rotation.y=toward;
  for(const dz of [-9,9]){
   pipe(face-.15*s,5.1,dz,.37,10.2,oxide);
   for(let j=0;j<7;j++)pipe(face-.15*s,j*1.45+.4,dz,.435,.16,shadow);
   box(face-.4*s,5.3,dz,.2,.29,.88,red,false);
  }
  heat(33*s,2.4,0,84,17);
  for(const x of [-33,-17,17,33]){
   pipe(x,12.8,s*30,1.15,19,steel);
   for(let j=0;j<6;j++)pipe(x,13+j*1.8,s*30,1.23,.26,oxide);
  }
  // Flush embedded rail bed, painted walk lines and hazard bars.
  box(0,.009,s*1.42,72,.018,.29,shadow,false);
  box(0,.028,s*1.42,72,.023,.09,steel,false);
  for(let x=-35;x<=35;x+=1.25){
   box(x,.018,s*1.42,.09,.015,.39,steel,false);
   if(Math.abs(x)<4||Math.abs(x)>28)stripe(x,s*2.98,.32,.87,-.57*s);
  }
  for(let x=-35;x<=35;x+=3)stripe(x,9.75*s,1.6,.09);
 }
 // Riveted ladle with trunnions, twin hoist blocks, stiffening rings and
 // a worn pouring lip. Keep the entire hanging assembly above player space.
 for(const side of [-1,1]){
  const x=side*1.76;
  box(x,7.84,0,.58,.94,23.2,oxide);
  box(x,7.36,0,.79,.12,23.2,brass);
  box(x,8.35,0,.79,.12,23.2,shadow,false);
  for(let n=-5;n<=5;n++)box(x+side*.31,7.85,2*n,.095,.95,.092,shadow,false);
  // Mount the signs in front of the ribs. Leave a gap for the hazard strips.
  for(const z of [-5,5])label(z*side>0?2:3,x+side*.367,7.82,z,3.3,side*Math.PI/2);
  for(const z of [-9,-2.4,2.4,9])label(11,x+side*.367,7.82,z,1.63,side*Math.PI/2);
 }
 box(0,7.31,0,4,.58,5.5,shadow);
 for(const side of [-1,1]){
  const z=1.84*side;
  pipe(0,6.83,z,.39,1.75,steel,'x');
  pipe(0,6.83,z,.43,.32,brass,'x',false);
  box(0,6.13,z,.44,1.8,.22,oxide);
  box(0,5.94,z,.21,1.57,.26,brass,false);
  for(const dir of [-1,1]){
   const pin=dir*.91;
   pipe(pin,6.83,z,.377,.135,shadow,'x',false);
   pipe(pin+dir*.077,6.83,z,.175,.1,brass,'x',false);
   box(dir*.38,5.89,z,.128,1.66,.136,steel,false).rotation.z=-dir*.36;
  }
  pipe(0,5.13,side*1.68,.383,.72,shadow,'z');
  pipe(0,5.13,side*2.06,.31,.16,brass,'z',false);
  pipe(0,5.13,side*2.15,.18,.065,steel,'z',false);
 }
 const shell=new T.CylinderGeometry(1.62,1.21,2.24,40);
 const uv=shell.getAttribute('uv');
 for(let i=0;i<uv.count;i++)uv.setX(i,4*uv.getX(i));
 place(shell,0,5.22,0,steel);
 for(const [y,r,d] of [[4.13,1.28,.19],[4.53,1.35,.098],[5.61,1.55,.14],[6.21,1.71,.19]]){
  pipe(0,y,0,r,d,shadow,'y',false);
  pipe(0,y+.024,0,r+.01,.033,oxide,'y',false);
 }
 for(let i=0;i<16;i++){
  const a=(i+.5)*Math.PI/8,dx=Math.cos(a),dz=Math.sin(a);
  box(1.456*dx,5.18,1.456*dz,.106,2.01,.108,i%2?steel:oxide,false).rotation.set(0,-a,-.18,'YXZ');
  for(const [y,r] of [[4.24,1.342],[5.63,1.601],[6.18,1.706]]){
   pipe(dx*r,y,dz*r,.047,.067,brass,'x',false).rotation.set(0,-a,Math.PI/2,'YXZ');
  }
 }
 pipe(0,4.031,0,1.168,.059,oxide,'y',false);
 pipe(0,3.982,0,.918,.047,shadow,'y',false);
 for(let i=0;i<6;i++)box(0,3.944,0,2.18,.06,.067,steel,false).rotation.y=i*Math.PI/6;
 pipe(0,3.92,0,.355,.092,oxide,'y',false);
 pipe(0,6.358,0,1.671,.095,red,'y',false);
 // Encrusted slag follows the taper of the pot. Narrow bright ribbons run
 // through the darker oxide along one side instead of lighting the whole base.
 for(const side of [-1,1]){
  box(1.75*side,6.265,.08,.54,.11,.58,steel,false).rotation.z=-side*.23;
  box(1.75*side,6.34,.08,.52,.06,.45,lamp,false).rotation.z=-side*.23;
  for(let j=0;j<4;j++){
   const height=[.46,1.86,1.19,.64][j],z=.154*j-.16;
   const path=new T.CatmullRomCurve3([
    new T.Vector3(1.99*side,6.28,z),
    new T.Vector3(1.82*side,6.16,z+.035),
    new T.Vector3(1.71*side,5.99,z),
    new T.Vector3((1.695-.135*height)*side,6.29-height,z+.047*Math.sin(j*3.1))]);
   place(new T.TubeGeometry(path,9,j===1?.066:.032,5,false),0,0,0,red,false);
   if(j===1)place(new T.TubeGeometry(path,9,.022,5,false),side*.054,.008,0,lamp,false);
  }
  place(new T.PlaneGeometry(3.2,3.2),2.06*side,5.83,.08,glow,false).rotation.y=Math.PI/2;
 }
 heat(0,3.46,0,46,12);
 batchStaticMeshes(root,new Set(),Infinity,new Set([steel,oxide,enamel,shadow,brass,char,rust,bright]));
 const releaseDepth=primeHallDepth(root);
 const sparks=foundrySparks();root.add(sparks.mesh);
 const searchlight=fieldSearchlight(root,world);
 return {
  update(seconds:number){
   fire.elapsed.value=seconds;
   searchlight?.update(seconds);
   for(const light of lights)light.intensity=light.userData.powerScale*(1+.05*Math.sin(seconds*14+light.position.x)+.036*Math.sin(seconds*9));
   sparks.seconds.value=seconds;
  },
  dispose(){releaseDepth();searchlight?.dispose();floorLighting.dispose();sparks.dispose();for(const light of lights)light.removeFromParent();},
 };
}
