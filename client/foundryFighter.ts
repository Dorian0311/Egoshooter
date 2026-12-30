import * as T from 'three';
import {SPRINT_DURATION_MS,weapons,type Player} from '../shared/game';
import type {GaitSample} from './strideMotion';
import type {Bearing} from './millStance';
import {glovePattern} from './millGloves';
import {eyeData} from './millEyes';

// Three stable variants also let the remains renderer reuse the corresponding pose.
export function foundryVariant(id=''){
 let variant=0;
 for(let i=0;i<id.length;i++)variant=(variant*31+id.charCodeAt(i))%3;
 return variant;
}
const smooth=T.MathUtils.smoothstep;
const bell=(distance:number,width:number)=>Math.exp(-((distance/width)**2));

// Unwrap the hairline as arc length around the skull and height, in metres.
// The helix spans roughly 1.47–1.71 radians at its widest point. Trace its
// curve instead of cutting a rectangular gap into the hair above the ear.
const contours=[0,1,2].map(variant=>{
 const front=[1.735,1.728,1.743][variant],recess=[.007,.004,.017][variant];
 const sideburn=variant===1?1.674:1.668,nape=variant===1?1.626:1.604;
 const points=[
  [0,front],[.28,front],[.52,front+recess*.58],[.72,front+recess],[.83,front+recess*.86],
  [.96,1.724+recess*.34],[1.09,1.708],[1.21,1.693],[1.26,sideburn+.008],
  [1.29,sideburn+.002],[1.33,sideburn],[1.37,sideburn+.002],
  [1.43,1.68],[1.5,1.685],[1.6,1.688],[1.68,1.685],[1.74,1.677],
  [1.79,1.662],[1.85,1.641],[1.98,nape+.012],[2.18,nape+.003],[2.52,nape],[Math.PI,nape],
 ];
 return points.slice(1).map(([angle,height],i)=>{
  const u=points[i][0]*.083,y=points[i][1],du=angle*.083-u,dy=height-y;
  return {u,y,du,dy,inv:1/(du*du+dy*dy)};
 });
});

// Signed distance keeps the width of the sparse margin consistent even on
// the near-vertical run down the temples. Positive values are inside the cut.
function rootDepth(x:number,y:number,z:number,variant:number){
 const u=.083*Math.atan2(Math.abs(x)*1.32,-z-.051);
 if(u<.065)y+=(variant===0?.003*bell(x-.019,.015):variant===2?.004*bell(x,.014):.0021*bell(x+.008,.026))*(1-smooth(u,.04,.065));
 let nearest=Infinity,inside=false;
 for(const edge of contours[variant]){
  const a=u-edge.u,b=y-edge.y;
  if(a>=0&&a<=edge.du+1e-8)inside=b*edge.du>=a*edge.dy;
  const t=T.MathUtils.clamp((a*edge.du+b*edge.dy)*edge.inv,0,1);
  nearest=Math.min(nearest,(a-t*edge.du)**2+(b-t*edge.dy)**2);
 }
 return (inside?1:-1)*Math.sqrt(nearest)+.0013*Math.sin(x*273+z*85)+.0008*Math.sin(x*427-z*303);
}

// Coordinates across the part, before the hair is lifted off the head.
// The scalp and the undercoat share the same direction at the roots.
function acrossPart(x:number,y:number,z:number,variant:number){
 // A section through the skull, tilted from the brow to the nape.
 // Its angular coordinate stays monotone around the temples even where
 // a Cartesian projection of the swept crown would fold over itself.
 const rise=y-1.651+.32*(z+.089)+.037*smooth(z,-.016,.057);
 const part=variant===0?.73:variant===1?-.16:-.51;
 const sweep=part*((y-1.745)*.79+.28*(z+.109))+.0021*Math.sin(52*z+23*x+variant);
 return .094*Math.atan2(1.13*x-sweep,rise);
}

const strandPattern=`
 vec2 strandSeed(float i){
  vec3 n=fract(vec3(i,i+7.,i+19.)*vec3(.1031,.1030,.0973));
  n+=dot(n,n.yzx+33.33);
  return fract((n.xx+n.yz)*n.zy);
 }
 vec2 strandNoise(float u){
  float cell=floor(u);
  float fade=smoothstep(.04,.96,fract(u));
  return mix(strandSeed(cell),strandSeed(cell+1.),fade)-.5;
 }
 float hairFlow(vec2 uv){
  return uv.x+.58*sin(uv.y*.121+uv.x*.19)+.18*sin(.247*uv.y-.16*uv.x);
 }
`;

// Pixel landmarks on the 2172 x 724 atlas. Project once from the rest pose so
// the print stays attached to the skin through speech, blinks and ragdoll poses.
const scans=[
 {cx:369,eye:270,span:208,nose:398,mouth:500},
 {cx:1088,eye:265,span:219,nose:405,mouth:505},
 {cx:1817,eye:263,span:214,nose:395,mouth:502},
];
function projectFace(uv:Float32Array,i:number,x:number,y:number,z:number,variant:number){
 const scan=scans[variant],ax=Math.abs(x);
 const row=y>1.667?scan.eye+(1.667-y)*2820:
  y>1.623?T.MathUtils.lerp(scan.eye,scan.nose,(1.667-y)/.044):
  y>1.5975?T.MathUtils.lerp(scan.nose,scan.mouth,(1.623-y)/.0255):
  scan.mouth+(1.5975-y)*3380;
 // Fade out at the temples and lips' inner surface. Keep painted pupils
 // entirely off the lids, including when those lids close over the eyeball.
 const socket=Math.hypot((ax-.031)/.017,(y-1.667)/.006);
 const edge=1-smooth(ax,.039,.074);
 // The jaw curves away from a frontal projection. Spend the last strip
 // of the portrait along the flank, keeping hair clear of the ear.
 const flank=smooth(ax,.029,.054)*(1-smooth(y,1.617,1.656));
 const side=flank*smooth(-z,.068,.115)*(1-smooth(ax,.059,.071));
 const arc=ax+flank*((z+.129)*.25-.006);
 const alpha=Math.max(smooth(-z,.059,.128)*edge,.83*side)*smooth(y,1.548,1.57)
  *(1-smooth(y,1.70-ax*.12,1.728-ax*.12))*smooth(socket,.97,1.48);
 uv[3*i]=(scan.cx-Math.sign(x)*Math.min(arc,.063)*scan.span/.062)/2172;
 uv[3*i+1]=1-row/724;
 uv[3*i+2]=alpha;
}

// Sculpt in bind space. Retain the source UV seams and all weights for the face and fingers.
export function sculptFoundryBody(geometry:T.BufferGeometry,categories:number[],variant:number,bones:Parameters<typeof glovePattern>[1],fieldUniform=false){
 const position=geometry.getAttribute('position'),tint=new Float32Array(3*position.count);
 const glove=glovePattern(geometry,bones,!fieldUniform);
 const portrait=new Float32Array(tint.length);
 // Bind-space flow, hairline depth and height. Posed pieces no longer
 // have the original vertex position once they are detached or frozen.
 const scalpUV=new Float32Array(3*position.count);
 const complexion=[[.87,.76,.73],[.54,.46,.39],[.84,.71,.67]][variant];
 for(let i=0;i<position.count;i++){
  const x=position.getX(i),y=position.getY(i),z=position.getZ(i),ax=Math.abs(x);
  // Keep the fitted uniform volume outside the neck and leather gloves.
  if(fieldUniform&&!(y>1.41&&ax<.115||y<1.32&&ax>.37)){
   tint.fill(1,3*i,3*i+3);continue;
  }
  if(categories[i]===1&&y>1.539){
   projectFace(portrait,i,x,y,z,variant);
   const face=smooth(-z,.048,.123),jaw=bell(y-1.583,.042)*face;
   const cheek=bell(y-1.635,.024)*bell(ax-.049,.026)*face;
   const orbit=bell(y-1.665,.012)*bell(ax-.033,.024)*face;
   const archY=1.681+.005*bell(ax-.039,.016)+x*(variant-1)*.025;
   const arch=bell(y-archY,.0036)*bell(ax-.031,.024)*face;
   const lash=bell(y-1.671+.002*bell(ax-.048,.01),.0014)*bell(ax-.032,.013)*face;
   // Pigment follows the actual lid vertices through a blink. The lash
   // roots sit on the upper arc, with a warmer, narrow lower waterline.
   const lidX=(ax-.031)/.016;
   const lid=face*(1-smooth(Math.abs(lidX),.63,1.05));
   const rim=y-1.6715+.0045*lidX*lidX;
   const roots=bell(rim,.00115)*lid;
   const crease=bell(rim-.0046,.0012)*lid;
   const waterline=bell(y-1.6634-.0023*lidX*lidX,.00105)*lid;
   const eyeBag=bell(y-1.656-ax*.012,.002)*bell(ax-.032,.014)*face;
   const lip=bell(y-1.598+ax*.09,.007)*bell(x,.021)*smooth(-z,.141,.156);
   const seam=bell(y-1.5976+ax*.067,.0014)*bell(x,.025)*smooth(-z,.138,.152);
   const fold=bell(ax-.022+(y-1.61)*.51,.0027)*bell(y-1.612,.021)*face;
   const nose=bell(y-1.637,.024)*bell(ax,.013)*face;
   // Keep the eye sockets and lip seams fixed in the portrait projection.
   // Change the underlying volume at the cheekbone, jaw angle and nose tip.
   const mandible=jaw*smooth(ax,.022,.051);
   const tip=bell(y-1.628,.012)*bell(x,.014)*smooth(-z,.151,.173);
   const bridge=nose*smooth(-z,.145,.164);
   const width=variant===0?.025*mandible:variant===1?.079*mandible+.025*cheek+.16*bridge:
    .047*mandible-.032*cheek-.066*bridge;
   position.setXYZ(i,x*(1+(.09-.055*variant)*jaw+.052*cheek+width),
    y-.004*jaw-.0008*lash+(variant===2?-.0031:variant===1?.001:0)*tip,
    z-.007*jaw-.005*cheek-.005*arch+(variant===1?.002:variant===2?-.004:0)*bridge);
   const depth=y>1.59?rootDepth(position.getX(i),y,position.getZ(i),variant):-.1;
   const hair=smooth(depth,.001,.012);
   scalpUV[i*3]=Math.round(acrossPart(position.getX(i),y,position.getZ(i),variant)*32000);
   scalpUV[i*3+1]=Math.round((depth+.1)*32000);
   const beard=face*(1-smooth(y,1.585+ax*.68,1.604+ax*.68))*(1-bell(y-1.603,.018)*bell(x,.031));
   const moustache=bell(y-1.617+ax*.19,.006)*bell(x,.029)*face;
   const soot=face*bell(y-1.65-x*.32,.017)*bell(x+.04,.035);
   const stubble=[.85,.32,.62][variant];
   const shade=(1-.59*hair)*(1-.81*arch)*(1-.38*orbit)*(1-.42*soot)
    *(1-.53*lash)*(1-.5*roots-.23*crease)*(1-.24*eyeBag)*(1-.83*seam)*(1-.2*fold)
    *(1-stubble*Math.max(beard,moustache))*(1-.35*bell(y-1.544,.029));
   tint.set([shade*complexion[0]*(1+.09*waterline),
    shade*complexion[1]*(1-.17*cheek-.28*lip-.26*waterline),
    shade*complexion[2]*(1-.21*cheek-.16*lip-.19*waterline)],3*i);
  }else if(y>1.41&&ax<.115){
   // Follow the clavicles into the collar. Leave room for the tendons that
   // run from below the ear to either side of the sternum as the head turns.
   const base=1-smooth(y,1.445,1.526),front=smooth(-z,.025,.08);
   const inset=1-smooth(y,1.423,1.483);
   const ridge=ax-(.017+.52*(y-1.465));
   const tendon=bell(ridge,.010)*bell(y-1.509,.031)*smooth(-z,.014,.066);
   const throat=bell(x,.013)*bell(y-1.507-.002*variant,.011)*front;
   const channel=bell(ridge+.013,.009)*bell(y-1.503,.028)*front;
   const hollow=bell(x,.032)*bell(y-1.47,.032)*front;
   const nape=smooth(ax,.03,.075)*smooth(z,-.024,.012)*(1-smooth(y,1.52,1.539));
   const taper=bell(y-1.509,.023)*(.082-.012*variant);
   position.setXYZ(i,x*(1-.17*base-.36*inset-.27*nape-taper+.042*tendon),y,
    z*(1-.14*base-.45*inset)-.006*tendon-(.008+.001*variant)*throat+.0035*channel-.014*nape);
   const shade=(.40+.58*smooth(y,1.473,1.509))*(1-.37*hollow+.15*tendon+.11*throat
    -.27*channel-.40*bell(y-1.541,.023));
   tint.set([shade*complexion[0],shade*complexion[1],shade*complexion[2]],3*i);
   // Reuse the bare strip above this actor's brows for fine creases and
   // pigment on the throat. A negative blend selects the shaded skin tint.
   portrait[i*3]=(scans[variant].cx-T.MathUtils.clamp(x*1860+z*185,-126,126))/2172;
   portrait[i*3+1]=1-T.MathUtils.clamp(133+(y-1.51)*1430-ax*174,89,174)/724;
   portrait[i*3+2]=-smooth(y,1.46,1.483)*(1-smooth(y,1.519,1.537))*shade;
  }else if(y<1.32&&ax>.37){
   // Greased hide gloves, including the individually articulated fingers.
   const tuck=1-smooth(-z,.123,.216);
   position.setXYZ(i,x*(1-.03*tuck),y-.014*tuck,z-.004*tuck);
   // The knuckles become polished, the wrist and finger webs retain
   // their dark finish. Keep the grain attached to the unposed glove.
   const across=(ax-.497)*.49+(1.101-y)*.57+(-z-.211)*.66;
   const ridge=bell(across-.114,.014)+.62*bell(across-.148,.01);
   const back=smooth(ax,.484,.559),web=bell(across-.08,.018);
   const leather=(.94+.08*variant)*(.91+.32*back+.54*ridge-.23*web);
   tint.set([.167*leather,.141*leather,.119*leather],3*i);
   portrait[i*3]=-1-across;
   portrait[i*3+1]=(ax-.497)*.68+(y-1.101)*.72;
   glove(i,tint,portrait,scalpUV,categories[i]===0&&!fieldUniform);
  }else{
   const tuck=1-smooth(y,1.412,1.507);
   position.setXYZ(i,x*(1-.47*tuck),y,z*(1-.55*tuck)+.009*tuck);
   tint.set([.34,.32,.3],3*i);
  }
  if(y>1.41){
   const py=position.getY(i),pz=position.getZ(i);
   if(py<1.57){
    scalpUV[i*3]=32000*Math.hypot(position.getX(i),pz+.086);
    scalpUV[i*3+2]=1000*(py-1.5);
   }else scalpUV[i*3+2]=1000*(pz+.65*py);
  }
 }
 geometry.setAttribute('color',new T.BufferAttribute(tint,3));
 geometry.setAttribute('portrait',new T.BufferAttribute(portrait,3));
 geometry.setAttribute('roots',new T.BufferAttribute(scalpUV,3));
}

// Pigment sits over the original diffuse and tangent-space normal maps. Preserve
// the boots, seams and belt. Worn sleeve edges are lighter than the undersides.
export function tintWorkwear(geometry:T.BufferGeometry,jacket:boolean,blue:boolean,variant:number){
 const p=geometry.getAttribute('position'),colors=new Float32Array(3*p.count);
 for(let i=0;i<p.count;i++){
  const x=p.getX(i),y=p.getY(i),z=p.getZ(i),arm=smooth(Math.abs(x),.205,.273);
  const wear=.064*Math.sin(y*31+z*28+variant)+.062*Math.sin(z*45-x*24);
  const polished=jacket?arm*bell(y-1.22,.056)*smooth(z,-.12,.025):bell(y-.51,.07)*smooth(-z,.04,.12);
  const shadow=jacket?.31*bell(y-1.01,.058)*(1-arm):.28*bell(y-.87,.08);
  const light=(1+wear+.23*bell(y-1.42,.09)+.3*polished-shadow)*(.91+variant*.085);
  const fabric=jacket?.85+.15*arm:smooth(y,.29,.45)*.34;
  const tint=blue?[.73,1.41,2.1]:[2.12,1.11,.86];
  const band=arm*bell(y-1.329,.039);
  for(let k=0;k<3;k++)colors[3*i+k]=light*((1-fabric)*.85+fabric*tint[k]+band*(blue?[.08,1.35,2.3]:[2.53,.39,.09])[k]);
 }
 geometry.setAttribute('color',new T.BufferAttribute(colors,3));
}

let detail:{map:T.DataTexture;users:number}|undefined;
function makeSkinDetail(){
 const size=1024,pixels=new Uint8Array(size*size*4);
 let seed=31513;
 for(let i=0;i<pixels.length;i+=4){
  const grain=(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const value=grain<.085?48:138+grain*35;
  pixels.set([value,175+grain*74,value,255],i);
 }
 const map=new T.DataTexture(pixels,size,size);
 map.name='foundry-skin';map.wrapS=map.wrapT=T.RepeatWrapping;
 map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipMapLinearFilter;map.generateMipmaps=true;
 map.repeat.setScalar(6);map.anisotropy=4;map.needsUpdate=true;
 return map;
}

export function dressFoundryFighter(cloth:T.MeshStandardMaterial,skin:T.MeshStandardMaterial,atlas?:T.Texture){
 const textures=detail??={map:makeSkinDetail(),users:0};
 textures.users++;
 cloth.vertexColors=skin.vertexColors=true;
 skin.roughnessMap=skin.bumpMap=textures.map;skin.bumpScale=.00032;
 if(atlas){
  skin.customProgramCacheKey=()=>'foundry-portrait-v14';
  skin.onBeforeCompile=shader=>{
   shader.uniforms.faceAtlas={value:atlas};
   shader.vertexShader='attribute vec3 portrait; attribute vec3 roots; varying vec3 vPortrait; varying vec4 vRoots;\n'+shader.vertexShader
    .replace('#include <begin_vertex>',`#include <begin_vertex>
     vPortrait=portrait;
     // Select the socket per vertex. Otherwise the transition between
     // the jaw and neck UV islands crosses the painted eyelid row.
     float orbit=float(roots.z>900.&&roots.z<980.&&portrait.y>.49&&portrait.y<.75);
     vRoots=vec4(roots.x/32.,roots.z,roots.y/32.-100.,orbit);`);
   shader.fragmentShader=`
    uniform sampler2D faceAtlas;
    varying vec3 vPortrait;
    varying vec4 vRoots;
    // One slightly off-centre pore per cell. Keep a softer raised rim
    // around the depression and let the pattern vanish before minification.
    float skinGrain(vec2 p){
     vec3 hash=fract(floor(p).xyx*vec3(.1031,.1030,.0973));
     hash+=dot(hash,hash.yzx+33.33);
     vec3 seed=fract((hash.xxy+hash.yzz)*hash.zyx);
     vec2 q=fract(p)-.5+.55*(seed.xy-.5);
     float rr=dot(q,q);
     return (.26*exp2(-rr*47.)-exp2(-rr*155.))*seed.z;
    }
   `+strandPattern+shader.fragmentShader
    .replace('#include <color_fragment>',`#include <color_fragment>
     float neck=max(-vPortrait.z,0.);
     vec2 surfaceUv=vPortrait.xy;
     if(neck>0.)surfaceUv.y=clamp(surfaceUv.y,1.-174./724.,1.-89./724.);
     vec3 faceTone=texture2D(faceAtlas,surfaceUv).rgb*vec3(1.13,0.91,0.66);
     float weight=0.85*max(0.,vPortrait.z)+0.43*neck;
     diffuseColor.rgb=mix(diffuseColor.rgb,faceTone*(1.-0.2*neck),weight);
     float neckDetail=neck*(1.-smoothstep(.65,2.1,fwidth(vRoots.y)));
     if(neckDetail>0.){
      float arc=vRoots.x;
      float fold=vRoots.y-.075*arc-.95*sin(.103*arc);
      float lines=1.-smoothstep(.12,1.05,min(abs(fold+4.3),abs(fold-10.7+.036*arc)));
      float tendon=1.-smoothstep(2.,11.,abs(arc-39.-vRoots.y*.62));
      float fine=(faceTone.g-.16)*.42;
      diffuseColor.rgb*=1.+neckDetail*(fine+.046*tendon-.14*lines);
     }
     // Pigment at the follicle stays on the skin even at grazing angles.
     // Fade down to average coverage once single hairs are sub-pixel.
     float pixelWidth=fwidth(vRoots.x);
     if(vRoots.z> -5.){
      float along=hairFlow(vRoots.xy);
      float detail=1.-smoothstep(.22,.82,pixelWidth);
      vec2 rootsNoise=strandNoise(along*2.85+.17*vRoots.y);
      float offset=2.4*strandNoise(along*.41+vRoots.y*.056).y+detail*5.*rootsNoise.y;
      float coverage=smoothstep(-.8,12.,vRoots.z-offset);
      float fibre=detail*(.5-abs(coverage-.5))*rootsNoise.x;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.082,.059,.044),clamp(.63*coverage+.9*fibre,0.,.79));
     }
     float glove=step(vPortrait.x,-.5);
     vec3 palm=vRoots.xyz+vec3(0.,0.,210.);
     vec2 hideUv=palm.xy+vec2(.41,-.26)*palm.z;
     vec2 hideSpan=fwidth(hideUv);
     float aa=max(.12,max(hideSpan.x,hideSpan.y));
     float edge=0.,grainHide=0.,pad=0.,thread=0.;
     if(glove>.5){
      // Fitted wrist strap and a rounded reinforcing patch on the back.
      // Filter the narrow piping and thread separately from the panel.
      float cuff=abs(palm.y-6.-.095*palm.x+.46*sin(.16*palm.x));
      vec2 panel=abs(palm.xy-vec2(2.,56.+.07*palm.x))-vec2(21.,20.);
      float hem=length(max(panel,vec2(0.)))+min(max(panel.x,panel.y),0.)-8.;
      float back=smoothstep(-12.,4.,palm.z);
      pad=back*(1.-smoothstep(-aa,aa,hem));
      float strap=1.-smoothstep(5.-aa,5.+aa,cuff);
      float lip=min(abs(cuff-5.),mix(500.,abs(hem),back));
      edge=(1.-smoothstep(.38,.68+aa,lip))*(1.-smoothstep(1.,3.2,aa));
      float seam=min(abs(cuff-3.1),mix(500.,abs(hem+2.1),back));
      float path=cuff<14.?atan(palm.z,palm.x)*34.:1.26*(palm.x+palm.y);
      thread=(1.-smoothstep(.23,.35+aa,seam))*smoothstep(-.35,.2,cos(path))*(1.-smoothstep(.45,1.42,aa));
      // The reinforcements below the fingers flex separately from the
      // thumb. Follow the arch of the knuckles in the palm's bind frame.
      float inside=(1.-back)*smoothstep(15.,29.,palm.y)*(1.-smoothstep(106.,121.,palm.y));
      float arch=palm.y-87.-.12*palm.x+.006*palm.x*palm.x;
      vec2 bridge=abs(vec2(palm.x+2.5,arch))-vec2(29.,5.);
      float grip=length(max(bridge,vec2(0.)))+min(max(bridge.x,bridge.y),0.)-7.;
      vec2 baseThumb=vec2(palm.x-41.,palm.y-37.)*vec2(1.,.82);
      float turn=length(baseThumb)-34.;
      float thumb=turn+smoothstep(56.,84.,palm.y)*34.;
      float insertEdge=min(grip,thumb);
      float seamPath=grip<thumb?palm.x+arch:baseThumb.y-.48*baseThumb.x;
      float stitch=1.-smoothstep(.23,.38+aa,abs(insertEdge+2.9));
      float inward=inside*(1.-smoothstep(.44,1.54,aa));
      thread+=inward*stitch*smoothstep(-.61,.14,cos(seamPath*1.52));
      edge+=inside*(1.-smoothstep(.44,.8+aa,abs(insertEdge)))*(1.-smoothstep(1.,3.2,aa));
      pad+=inside*(1.-smoothstep(-aa,aa,insertEdge));
      float pebble=skinGrain(hideUv*.54)*(1.-smoothstep(.63,1.75,aa));
      float folds=sin(.91*palm.y+.034*palm.x+1.6*sin(.16*hideUv.x));
      float crease=pow(.5+.5*folds,6.)*(1.-smoothstep(1.,3.,aa))*(1.-.6*pad);
      float grasp=abs(arch+19.+2.8*sin(.13*palm.x));
      float fold=inside*(1.-smoothstep(.24,1.18+aa,grasp))*(1.-smoothstep(.86,2.1,aa));
      grainHide=(.25+.21*inside)*pebble-.11*crease-.24*edge+.08*thread-.23*fold;
      #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
       // The leather has its own albedo independent of the face scan.
       vec3 leather=vColor.rgb*vec3(.31,.288,.269);
       diffuseColor.rgb=leather*(1.+grainHide+.36*pad-.21*strap)+vec3(.097,.066,.037)*thread;
      #endif
     }
     float digit=smoothstep(1.217,1.231,-vPortrait.x);
     float sideLine=abs(vPortrait.x+1.25);
     float seamWidth=max(fwidth(sideLine),.00024);
     float piping=digit*(1.-smoothstep(.00045,.00067+seamWidth,sideLine))
       *(1.-smoothstep(.0008,.0032,seamWidth));
     float joint=abs(fract(vPortrait.y+.5)-.5);
     float creases=digit*(1.-smoothstep(.014,.069,joint))
       *(1.-smoothstep(.047,.16,fwidth(vPortrait.y)));
     diffuseColor.rgb*=1.-.24*creases+.28*piping;
     #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
      if(vPortrait.x>1.5)diffuseColor.rgb=vColor.rgb;
     #endif
    `)
    .replace('#include <opaque_fragment>',`
     // The brow screens the tiny upward-facing rim from the overhead
     // lights. Use the same socket fade that removes the painted iris.
     float socket=vRoots.w*(1.-smoothstep(.034,.063,abs(faceCoord.y-.371)))
       *(1.-smoothstep(.040,.082,abs(abs(faceCoord.x)-.14)))*(1.-clearSkin);
     float waterline=smoothstep(.361,.376,faceCoord.y);
     // Keep the soft reflected light on the lower fold. Roll off the
     // much brighter upward reflection without a black band in shade.
     vec3 bounce=outgoingLight/(1.+vec3(3.2,5.1,5.9)*outgoingLight);
     bounce+=vec3(.012,.004,.003)*waterline;
     outgoingLight=mix(outgoingLight,mix(outgoingLight*.91,bounce,waterline),socket);
     if(vPortrait.x>1.5)outgoingLight*=.52;
     #include <opaque_fragment>
    `)
    .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
     // Use the registered eye/nose rows of each tile. The forehead and
     // nasal bridge reflect a narrower highlight than cheeks or stubble.
     vec2 faceCoord=vec2(fract(surfaceUv.x*3.)-.5,1.-surfaceUv.y);
     float centre=1.-smoothstep(.046,.16,abs(faceCoord.x));
     float bridge=centre*smoothstep(.35,.46,faceCoord.y)*(1.-smoothstep(.56,.63,faceCoord.y));
     float forehead=1.-smoothstep(.22,.31,faceCoord.y);
     float clearSkin=max(0.,vPortrait.z)*(1.-smoothstep(.62,.72,faceCoord.y));
     // Keep the brows and beard matte without losing the narrow wet
     // highlight along the lower lip. Both stay registered during speech.
     float lips=(1.-smoothstep(.068,.117,abs(faceCoord.x)))*(1.-smoothstep(.014,.04,abs(faceCoord.y-.706)));
     float brows=(1.-smoothstep(.018,.049,abs(faceCoord.y-.301)))*(1.-centre);
     float gloss=clearSkin*(.11+.18*bridge+.12*forehead)*(1.-brows)+.16*lips*max(0.,vPortrait.z);
     float beard=max(0.,vPortrait.z)*smoothstep(.56,.76,faceCoord.y)*(1.-lips);
     vec2 patchUV=surfaceUv*vec2(2172.,724.);
     vec2 span=fwidth(patchUV);
     float cheek=smoothstep(.35,.47,faceCoord.y)*(1.-smoothstep(.54,.65,faceCoord.y));
     float pores=clearSkin*(1.-brows)*(1.-smoothstep(.55,1.55,max(span.x,span.y)));
     float grain=0.;
     if(pores>.001){
      grain=skinGrain(patchUV*.39)*pores*(.4+.49*cheek+.27*bridge);
      diffuseColor.rgb*=1.+grain*.24;
      roughnessFactor-=.09*grain;
     }
     // Flush over the cheekbone fades towards the temple and the nose.
     float warmth=cheek*clearSkin*smoothstep(.045,.15,abs(faceCoord.x));
     diffuseColor.rgb*=vec3(1.+warmth*.065,1.-warmth*.019,1.-warmth*.035);
     roughnessFactor=max(.36,roughnessFactor-gloss+.085*beard);
     roughnessFactor=mix(roughnessFactor,.57+.10*edge+.08*roughnessFactor+.1*creases-.11*piping-.125*pad+.09*thread,glove);
    `)
    .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
     #ifdef USE_BUMPMAP
      // Relief follows real creases in the atlas. Suppress it at grazing
      // angles, across UV seams and as soon as the source is minified.
      float luma=mix(sqrt(max(.0,dot(faceTone,vec3(.32,.55,.13))))+.077*grain,grainHide*.54,glove);
      vec2 relief=vec2(dFdx(luma),dFdy(luma));
      vec2 footprint=fwidth(surfaceUv)*vec2(2172.,724.);
      float resolve=1.-smoothstep(1.3,4.,max(footprint.x,footprint.y));
      float facing=smoothstep(.2,.65,dot(normal,normalize(vViewPosition)));
      vec3 creased=perturbNormalArb(-vViewPosition,normal,clamp(relief*1.35,-.18,.18),faceDirection);
      float resolved=mix(max(clearSkin,.72*neckDetail)*resolve,1.-smoothstep(1.3,3.,aa),glove);
      normal=normalize(mix(normal,creased,resolved*facing));
     #endif
    `);
  };
 }
 return ()=>{if(--textures.users===0){textures.map.dispose();detail=undefined;}};
}

// The return on the knitted collar is a continuous strip. Count courses
// over the rolled lip so the thread does not reverse or stretch at the top.
class CollarMaterial extends T.MeshStandardMaterial{
 constructor(){super({roughness:.94,vertexColors:true});}
 override onBeforeCompile(shader:Parameters<T.Material['onBeforeCompile']>[0]){
  const coords='varying vec2 vKnit;\n';
  shader.vertexShader=coords+shader.vertexShader.replace('#include <begin_vertex>',`
   #include <begin_vertex>
   vKnit=uv;
  `);
  shader.fragmentShader=coords+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
   #include <normal_fragment_maps>
   vec2 widthKnit=fwidth(vKnit);
   float yarn=1.-smoothstep(.19,.62,max(widthKnit.x,widthKnit.y));
   float rib=1.-smoothstep(.4,1.22,widthKnit.x);
   vec2 angle=vKnit*6.2831853;
   // The two arms of each loop converge under the next row.
   float raised=cos(.5*angle.x);
   float turn=angle.y-1.82*abs(sin(.5*angle.x));
   float loop=cos(turn)+.37*cos(angle.x);
   float relief=.61*raised*rib+.45*yarn*loop;
   diffuseColor.rgb*=1.+.32*relief;
   roughnessFactor=clamp(roughnessFactor-.073*relief,.6,1.);
   vec3 px=dFdx(-vViewPosition),py=dFdy(-vViewPosition);
   vec3 crossX=cross(py,normal),crossY=cross(normal,px);
   float area=dot(px,crossX);
   vec3 slope=crossX*dFdx(relief)+crossY*dFdy(relief);
   normal=normalize(normal-slope*(.00032*sign(area)/max(abs(area),1.e-10)));
  `);
 }
}

// Rolled knit undershirt. The return folds inward around the neck so the
// collar also has thickness when viewed from above during a crouch.
export function foundryCollar(origin:number[]){
 const pos:number[]=[],tint:number[]=[],uv:number[]=[],indices:number[]=[],segments=96;
 const profile=[
  [1.435,.068,.071,.48],[1.468,.083,.086,.74],[1.477,.084,.085,.93],
  [1.48,.082,.084,.65],[1.49,.084,.083,.88],[1.494,.084,.082,.72],
  [1.498,.085,.083,.96],[1.503,.084,.085,1.18],[1.505,.082,.083,1.36],
  [1.505,.077,.078,1.06],[1.502,.074,.073,.77],[1.499,.062,.059,.53],[1.493,.051,.041,.38],
 ];
 const thread=new T.Color('#77634b'),stride=segments+1;
 let length=0;
 for(const [row,[y,w,d,light]] of profile.entries())for(let j=0;j<=segments;j++){
  if(row&&!j){
   const [py,pw,pd]=profile[row-1];
   length+=Math.hypot(y-py,.5*(w-pw+d-pd));
  }
  uv.push(2*j,length/.00187);
  const a=j*Math.PI*2/segments,rib=j%2?.999:1.006;
  const front=Math.max(0,Math.cos(a)),back=smooth(-Math.cos(a),-.18,.53);
  const rise=.026*back*smooth(y,1.435,1.504);
  pos.push(w*Math.sin(a)*rib-origin[0],y+rise-.011*front+.002*Math.sin(a*3+row*.35)-origin[1],
   -.013-d*Math.cos(a)*rib-origin[2]);
  const value=light*(j%2?.72:1);
  tint.push(thread.r*value,thread.g*value,thread.b*value);
  if(row&&j<segments){
   const i=row*stride+j;
   indices.push(i-stride,i,i+1,i+1,i+1-stride,i-stride);
  }
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));
 geometry.setAttribute('color',new T.Float32BufferAttribute(tint,3));
 geometry.setIndex(indices);geometry.computeVertexNormals();
 geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 // A split in texture space should not leave a split in the lighting.
 const normal=geometry.getAttribute('normal'),n=new T.Vector3(),v=new T.Vector3();
 for(let i=0;i<pos.length/3;i+=stride){
  n.fromBufferAttribute(normal,i).add(v.fromBufferAttribute(normal,i+segments)).normalize();
  normal.setXYZ(i,n.x,n.y,n.z);normal.setXYZ(i+segments,n.x,n.y,n.z);
 }
 const collar=new T.Mesh(geometry,new CollarMaterial());
 collar.name='foundry-collar';collar.receiveShadow=true;
 return collar;
}

// The bind positions are shared by all actors wearing the same face. Reuse
// the immutable cut across waves, keeping draw ranges and GPU handles private.
const hairTemplates=new WeakMap<T.BufferAttribute['array'],{
 variant:number;origin:T.Vector3;cut:ReturnType<typeof cutHair>;
}>();

// Keep the same program for the individual head and for cloned materials
// in the instanced crowd. Interpolate the comb coordinates in bind space
// so the fibres follow the head and do not swim as the camera moves.
class GroomMaterial extends T.MeshStandardMaterial{
 constructor(){
  super({vertexColors:true,roughness:.72,side:T.DoubleSide});
 }
 override onBeforeCompile(shader:Parameters<T.Material['onBeforeCompile']>[0]){
  const hairVaryings='varying vec3 vGroom; varying vec3 vComb;\n';
  shader.vertexShader='attribute vec3 groom;\n'+hairVaryings+shader.vertexShader.replace(
   '#include <begin_vertex>','#include <begin_vertex>\n vGroom=groom; vComb=position*1000.;');
  shader.fragmentShader=hairVaryings+strandPattern+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
   #include <normal_fragment_maps>
   // Stagger the roots in the growth direction. The very short hairs
   // have their own geometry, so only cut away the solid scalp layer.
   vec2 comb=vGroom.xy;
   float crossHair=hairFlow(comb);
   vec2 bunch=strandNoise(crossHair*.41+vGroom.y*.056);
   // The fine filaments bend in the same broad locks, but some lift
   // away and cross their neighbours as they approach the tips.
   float flow=crossHair+.31*bunch.y+.19*sin(comb.y*.28+.64*comb.x);
   float slip=.23*sin(.34*vGroom.y+bunch.x*3.1);
   vec2 fine=strandNoise(flow*3.25+.17*vGroom.y+slip);
   vec2 wisp=strandNoise(flow*2.21-.28*vGroom.y-.75*slip);
   float footprint=fwidth(flow);
   // At the occasional pole the projected spacing opens out. Fade only
   // those oversized bands, keeping full contrast in the adjacent fibres.
   float grain=smoothstep(.12,.48,footprint/max(.025,length(fwidth(vComb))));
   float resolve=grain*(1.-smoothstep(.36,1.1,footprint));
   float tuft=grain*bunch.x*(1.-smoothstep(1.,3.,footprint));
   float fibre=(.83*fine.x+.52*wisp.x)*resolve+.46*tuft;
   // A tuft has a signed cross-section around 256 and a longitudinal
   // coordinate in [0,1]. Break its silhouette into separated fibres.
   float tuftLayer=step(240.,vGroom.z);
   float base=step(0.,vGroom.z)-tuftLayer;
   float edgeDistance=vGroom.z-6.1-3.1*bunch.y-resolve*(5.8*fine.y+4.1*wisp.y);
   float density=smoothstep(3.,21.,vGroom.z-4.8*bunch.y-3.*wisp.y);
   vec3 grad=dFdx(flow)*dFdx(-vViewPosition)+dFdy(flow)*dFdy(-vViewPosition);
   grad-=normal*dot(grad,normal);
   // Both sides of a tapered strand use its outward scalp normal.
   // Flipping that normal makes isolated tips turn black in profile.
   if(!gl_FrontFacing&&base<.5)normal=-normal;
   normal=normalize(normal+grad*((.29*(fine.y+.45*wisp.y)*resolve+.085*tuft)*base*inversesqrt(max(1.e-14,dot(grad,grad)))));
   diffuseColor.rgb*=max(.15,1.+base*(fibre*(.65+.54*density)-.38*(1.-density)));
   // Fade the tips into the scalp below instead of leaving a line
   // of equally opaque sawteeth where the undercoat starts.
   float fringe=base*(1.-smoothstep(.0,7.,edgeDistance));
   diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.104,.069,.056),fringe*(.43-.29*fibre));
   roughnessFactor=clamp(roughnessFactor+base*(.19*(1.-density)-.29*density*fibre),.48,.94);
   if(tuftLayer>.5){
    // Keep a continuous central fibre. Smaller fibres peel away and
    // finish at different lengths instead of sharing a clipped edge.
    float arc=vGroom.y;
    float lateral=vGroom.z-256.;
    vec2 filaments=strandNoise(vGroom.x+.12*sin(arc*5.+vGroom.x*.7));
    float outer=abs(lateral+.085*sin(arc*6.+vGroom.x));
    float width=.38+.21*sin(arc*3.14)-.23*arc;
    if(outer>width+max(0.,filaments.y)*.86)discard;
    diffuseColor.rgb*=.96+.30*filaments.x+.09*sin(arc*3.14);
    roughnessFactor=.72-.1*filaments.x;
   }
   if(base>.5&&edgeDistance<0.)discard;
  `).replace('#include <opaque_fragment>',`
   // Light reaching the scalp has passed through the locks above it.
   // Attenuate reflected highlights as well as pigment at the base.
   float pigment=dot(outgoingLight,vec3(.27,.58,.15));
   outgoingLight=mix(outgoingLight,vec3(pigment),.16+.09*base);
   outgoingLight*=.87-base*(1.-density)*.41;
   // Strand depths -1 to -2 encode the distance from root to tip.
   // Subpixel flyaways should not produce full-strength highlights.
   float strandTip=clamp(-vGroom.z-1.,0.,1.);
   outgoingLight=mix(outgoingLight,min(outgoingLight,vec3(.32,.28,.25)),strandTip*.68);
   #include <opaque_fragment>
  `);
 }
}
// Sample follicles on the authored head triangles. Extra cartilage and
// mouth vertices must never change the placement of scalp or beard hairs.
export function prepareFoundryHair(geometry:T.BufferGeometry,origin:number[],variant:number,index=geometry.index!){
 const key=geometry.getAttribute('position').array,base=new T.Vector3().fromArray(origin);
 let template=hairTemplates.get(key);
 if(!template||template.variant!==variant||!template.origin.equals(base)){
  template={variant,origin:base,cut:cutHair(geometry,base,variant,index)};
  hairTemplates.set(key,template);
 }
 return template;
}
export function foundryHair(geometry:T.BufferGeometry,origin:number[],variant:number){
 const template=prepareFoundryHair(geometry,origin,variant);
 const hair=new T.BufferGeometry();
 for(const [name,array] of Object.entries(template.cut.attributes))hair.setAttribute(name,new T.BufferAttribute(array,3));
 // Body-part visibility can change an actor's triangle list in place.
 hair.setIndex(new T.BufferAttribute(template.cut.index.slice(),1));
 const mesh=new T.Mesh(hair,new GroomMaterial());
 mesh.name='foundry-hair';
 return mesh;
}

// Build a fitted underlayer and tapered strands in one opaque mesh. The
// underlayer follows the actual head triangles, even across duplicated UVs.
// Subdivision is local to the cranium. There is no per-frame hair simulation.
function cutHair(geometry:T.BufferGeometry,base:T.Vector3,variant:number,indices:T.BufferAttribute){
 const positions:number[]=[],colors:number[]=[],normals:number[]=[],groom:number[]=[];
 const locks:number[]=[],fringeRoots:number[]=[];
 const points=geometry.getAttribute('position'),portrait=geometry.getAttribute('portrait');
 // Every triangle touching the same follicle has the same normal,
 // colour and comb direction. Share that vertex across the undercoat
 // and spend the remaining space on independent hairline wisps.
 const skin={positions:[] as number[],colors:[] as number[],normals:[] as number[],groom:[] as number[]};
 const hairs={positions,colors,normals,groom};
 const scalpIndex:number[]=[],follicles=new Map<string,number>();
 const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),ab=new T.Vector3(),ac=new T.Vector3();
 const p=new T.Vector3(),tip=new T.Vector3(),side=new T.Vector3(),strand=new T.Vector3(),normal=new T.Vector3();
 const tint=new T.Color(['#41372f','#242121','#453f3b'][variant]);
 const salt=new T.Color('#9c9b96'),tone=new T.Color(),direction=new T.Vector3();
 const shadow=new T.Color(['#6b5243','#533e33','#705c51'][variant]);
 const sheen=new T.Vector3();
 const midpoint1=new T.Vector3(),midpoint2=new T.Vector3(),midpoint3=new T.Vector3();
 const surface=new T.Vector3(),left=new T.Vector3(),right=new T.Vector3();
 let seed=123+variant;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 function vertex(point:T.Vector3,n:T.Vector3,brightness:number,depth=-.001,root=point){
  const layer=depth>=0?skin:hairs;
  layer.positions.push(point.x-base.x,point.y-base.y,point.z-base.z);
  layer.colors.push(tone.r*brightness,tone.g*brightness,tone.b*brightness);
  layer.normals.push(n.x,n.y,n.z);
  const {x,y,z}=root;
  layer.groom.push(acrossPart(x,y,z,variant)*1000,(z+.65*y)*1000,depth*1000);
 }
 function scalp(point:T.Vector3,depth:number,lock=false){
  const {x,y,z}=point;
  if(!lock){
   const key=x+','+y+','+z;
   const found=follicles.get(key);
   if(found!==undefined){scalpIndex.push(found);return;}
   follicles.set(key,follicles.size);scalpIndex.push(skin.positions.length/3);
  }
  const top=smooth(y,1.688,1.775),temple=smooth(Math.abs(x),.041,.071);
  const front=smooth(-z,.035,.12),root=smooth(depth,.0025,.018);
  const wave=Math.sin(380*x-132*z+Math.sin(79*z)*2);
  const clump=Math.sin(771*x+211*z+Math.sin(73*x+126*y)*1.8);
  // A high side-swept forelock, close textured crop, and receding grey
  // hair brushed back at the temples. The part is a shallow trough.
  const part=bell(x+.029+.21*(z+.11),.004)*front;
  const volume=variant===0?.003+.012*top+.011*front*bell(x-.013,.038)-.006*part:
   variant===1?.001+.0035*top:.004+.0038*top+.003*temple-.003*front;
  normal.set(x*1.78,Math.max(-.022,y-1.666),z+.051).normalize();
  const flat=1-.48*temple*(1-smooth(depth,.007,.024));
  const thin=smooth(depth,.008,.024)*(.21+.11*temple);
  const lift=(volume*(1-thin)+(.00023+.00057*top)*wave+.00028*clump)*root*flat;
  // Keep the undercoat within a fraction of a millimetre of the roots.
  // Vary its emergence with each lock so the transition has no hard rim.
  const recess=lock?0:(.00053+.00026*wave+.00018*clump)*(1-root);
  surface.copy(point).addScaledVector(normal,lift-recess);
  if(variant===0)surface.x+=.0055*top*root;
  const silver=variant===2?(.14+.42*temple+.15*top)*(lock?.28+.6*rand():.43+.08*clump)*(.25+.75*root):0;
  tone.copy(tint).lerp(salt,Math.min(1,silver));
  if(!lock){
   tone.lerp(shadow,.16*(1-root));
   vertex(surface,normal,.76+.14*wave+.07*clump-.21*part,depth,point);
   return;
  }
  // Fine, irregular short hairs grow straight out of the visible skin.
  // Longer groups lie across them and finally meet the dense crown.
  const cover=smooth(depth,-.003,.011),fine=rand()>.21+.76*cover;
  const lengthScale=(fine?.4+.19*cover:.73+.39*cover)*(.6+.65*rand());
  const sweep=Math.sin(87*x-41*z+variant)*.24*root;
  const comb=(variant===0?.68:variant===1?-.22:-.31)*top+.12*wave+.08*clump+front*sweep;
  direction.set(comb+(rand()-.5)*(.14+.36*(1-root)),
   .34*front-.79*(1-top)-.17*(1-cover),.34+.75*root+.18*top);
  strand.copy(direction).addScaledVector(normal,-normal.dot(direction)).normalize();
  const long=(variant===0?.016:variant===1?.005:.012)*(.51+.49*top);
  const length=T.MathUtils.lerp(.002+.005*cover,long,root)*lengthScale;
  // A fixed root width turns the shortest tufts into dots. Taper with
  // length even where the hair changes direction in front of the ear.
  const width=Math.min(length*(fine?.046:.062),(.000078+rand()*.00013)*(fine?.5:.7+.30*cover));
  side.crossVectors(strand,normal).normalize();
  // Longer strands bridge the slope into the crown. The short hairs
  // stay seated against the skin all the way down to the temples.
  const overlap=smooth(depth,.003,.009)*(1-root);
  surface.addScaledVector(normal,.000045+.00066*overlap+rand()*(.00014+.00091*root));
  // Follow the rising surface as a front lock grows into the crown.
  const rise=front*top*flat*volume*(smooth(depth+.78*length,.0025,.018)-root);
  tip.copy(surface).addScaledVector(strand,length).addScaledVector(normal,.00018+rise+.00066*root-length*length*5.2);
  left.copy(surface).addScaledVector(side,-width);
  right.copy(surface).addScaledVector(side,width);
  tone.lerp(shadow,(1-cover)*.49);
  const brightness=(.58+rand()*.81+.10*clump)*(.49+.51*root);
  vertex(left,sheen.copy(normal).addScaledVector(side,-.16).normalize(),brightness*.77);
  vertex(right,sheen.copy(normal).addScaledVector(side,.16).normalize(),brightness*.86);
  vertex(tip,normal,brightness*.96,-.002);
 }
 function patch(x:T.Vector3,y:T.Vector3,z:T.Vector3,solid:boolean){
  const dx=rootDepth(x.x,x.y,x.z,variant),dy=rootDepth(y.x,y.y,y.z,variant),dz=rootDepth(z.x,z.y,z.z,variant);
  const edge=Math.min(dx,dy,dz),interior=Math.max(dx,dy,dz);
  if(interior<-.005)return;
  // Keep the solid underlayer away from the contour. Only individual
  // strands cover the sideburn tips, ears and the first few millimetres.
  if(solid&&interior>.0065&&edge>.00085){
   scalp(x,dx);scalp(y,dy);scalp(z,dz);
  }
  ab.subVectors(y,x);ac.subVectors(z,x);
  const fringe=variant===1?147000:123000;
  const density=edge<.018?fringe:17500;
  const samples=Math.floor(normal.crossVectors(ab,ac).length()*density+rand());
  for(let j=0;j<samples;j++){
   const u=Math.sqrt(rand()),v=u*rand();
   p.copy(x).addScaledVector(ab,u-v).addScaledVector(ac,v);
   const depth=rootDepth(p.x,p.y,p.z,variant);
   const margin=smooth(depth,-.004,.003)*(1-smooth(depth,.012,.018));
   if(depth<-.004||density*rand()>17500+(fringe-17500)*margin)continue;
   if(p.y>1.695&&p.z<.014){
    if(depth>.010)locks.push(positions.length);
    else if(depth>.002&&p.z<-.048)fringeRoots.push(positions.length);
   }
   scalp(p,depth,true);
  }
 }
 const distances=new Float32Array(points.count);
 for(let i=0;i<points.count;i++){
  const y=points.getY(i);
  distances[i]=y<1.59?-.1:rootDepth(points.getX(i),y,points.getZ(i),variant);
 }
 for(let i=0;i<indices.count;i+=3){
  a.fromBufferAttribute(points,indices.getX(i));if(a.y<1.53)continue;
  b.fromBufferAttribute(points,indices.getX(i+1));c.fromBufferAttribute(points,indices.getX(i+2));
  if(Math.max(distances[indices.getX(i)],distances[indices.getX(i+1)],distances[indices.getX(i+2)])>-.006){
   midpoint1.lerpVectors(a,b,.5);midpoint2.lerpVectors(b,c,.5);midpoint3.lerpVectors(c,a,.5);
   // Reserve fine subdivision for the hairline. Under the crown a
   // single fitted triangle leaves room for the lifted, curved locks.
   const da=distances[indices.getX(i)],db=distances[indices.getX(i+1)],dc=distances[indices.getX(i+2)];
   const border=Math.min(da,db,dc)<.018;
   if(!border){scalp(a,da);scalp(b,db);scalp(c,dc);}
   patch(a,midpoint1,midpoint3,border);patch(midpoint1,b,midpoint2,border);
   patch(midpoint3,midpoint2,c,border);patch(midpoint1,midpoint2,midpoint3,border);
  }
  if(variant===1||a.y>1.662||a.z>-.082||portrait?.getX(indices.getX(i))>1.5)continue;
  ab.subVectors(b,a);ac.subVectors(c,a);normal.crossVectors(ab,ac);
  const n=Math.floor(normal.length()*53000+rand());normal.normalize();
  for(let j=0;j<n;j++){
   const u=Math.sqrt(rand()),v=u*rand();
   p.copy(a).addScaledVector(ab,u-v).addScaledVector(ac,v);
   const {x,y,z}=p,ax=Math.abs(x);
   const chin=y<1.589+ax*.69&&z<-.094&&y>1.54&&(y<1.588||ax>.03);
   const moustache=Math.abs(y-1.616+ax*.18)<.005&&ax<.029&&z<-.144;
   if(!chin&&!moustache)continue;
   // Shorter guard hairs follow the jaw line. Moustache fibres part
   // either side of the philtrum and run out towards the lip corners.
   const jaw=smooth(ax,.006,.056);
   const length=(variant===2?.0062:.0035)*(1-.48*smooth(y,1.574,1.617));
   const curl=.19*Math.sin(x*475+y*143)+.14*Math.sin(z*363-x*226);
   const drag=moustache?1.18*Math.tanh(x/.006):-Math.sign(x)*jaw*.59;
   strand.set(drag+curl+(rand()-.5)*.51,-1,moustache?.08:.29*jaw).addScaledVector(normal,.24).normalize();
   side.crossVectors(strand,normal).normalize().multiplyScalar(Math.min(.081*length,.000074+rand()*.000117));
   p.addScaledVector(normal,-.00035);
   tip.copy(p).addScaledVector(strand,length*(.43+rand()*.83)).addScaledVector(normal,.00054);
   left.copy(p).sub(side);right.copy(p).add(side);
   tone.copy(tint).lerp(salt,variant===2?.14+.48*rand():0);
   const value=.55+rand()*.85;
   vertex(left,normal,.66*value);vertex(right,normal,.72*value);vertex(tip,normal,.94*value,-.002);
  }
 }
 // Share the edges of four successive sections. This keeps nine vertices
 // per lock but replaces the angular single bend with a rounded profile.
 const budget=Math.floor((29997-positions.length/3-follicles.size)/9);
 const crownCount=Math.min(locks.length,variant===1?290:390,budget);
 const count=crownCount+Math.min(fringeRoots.length,variant===1?220:280,budget-crownCount);
 const start=positions.length/3,index=new Uint16Array(start+count*21+scalpIndex.length);
 for(let i=0;i<start;i++)index[i]=i;
 const root=new T.Vector3(),bend=new T.Vector3();
 for(let i=0;i<count;i++){
  const fringe=i>=crownCount,source=fringe?fringeRoots:locks;
  const slot=fringe?i-crownCount:i;
  const j=slot+Math.floor(rand()*(source.length-slot)),k=source[j];
  source[j]=source[slot];
  root.fromArray(positions,k).lerp(right.fromArray(positions,k+3),.5);
  normal.fromArray(normals,k+6);
  strand.fromArray(positions,k+6).sub(root);
  strand.addScaledVector(normal,-normal.dot(strand)).normalize();
  side.crossVectors(strand,normal).normalize();
  if(fringe){
   // Looser ends sweep across the part, with a handful bent back
   // towards the brow. Project the whole curve onto the local scalp.
   const turn=rand()<.13?2.16+rand()*.78:(rand()-.5)*1.25;
   strand.multiplyScalar(Math.cos(turn)).addScaledVector(side,Math.sin(turn));
   side.crossVectors(strand,normal).normalize();
  }
  const crown=smooth(root.y+base.y,1.707,1.771);
  const length=fringe?(.007+rand()*.009)*(variant===1?.64:1):(variant===1?.011:.025)*(.63+.52*rand())*(.63+.37*crown);
  const height=fringe?.0018+rand()*.0027:(variant===0?.0052:variant===1?.0031:.0036)*(.58+.42*rand())*(.56+.44*crown);
  const width=fringe?.00024+rand()*.00033:.00043+.00058*rand(),wave=(rand()-.5)*length*.25;
  const phase=rand()*121;
  root.addScaledVector(normal,fringe?-.00018:variant===1?-.00055:-.00112);
  const light=fringe?.87+rand()*.61:.79+rand()*.64;
  for(let n=0;n<=4;n++){
   const t=n*.25,d=length*t;
   const rise=height*t*(3.52-2.88*t)-5.4*d*d;
   surface.copy(root).addScaledVector(strand,d).addScaledVector(normal,rise).addScaledVector(side,wave*t*t);
   const radius=width*(1-t*t);
   for(let lateral=n===4?0:-1;lateral<=1;lateral+=2){
    p.copy(surface).addScaledVector(side,radius*lateral);
    bend.copy(normal).addScaledVector(side,.14*lateral).addScaledVector(strand,10.8*d-.09).normalize();
    positions.push(p.x,p.y,p.z);normals.push(bend.x,bend.y,bend.z);
    const tint=light*(.85+.15*t-.045*lateral);
    for(let c=0;c<3;c++)colors.push((.48*colors[k+c]+.52*colors[k+6+c])*tint);
    groom.push(phase+3.4*lateral,t,256+lateral);
   }
  }
  const first=start+i*9;
  for(let n=0;n<3;n++){
   const l=first+2*n;
   index.set([l,l+1,l+2,l+1,l+3,l+2],start+i*21+6*n);
  }
  index.set([first+6,first+7,first+8],start+i*21+18);
 }
 for(let i=0;i<scalpIndex.length;i++)index[start+count*21+i]=start+count*9+scalpIndex[i];
 for(const name of ['positions','normals','colors','groom'] as const)hairs[name].push(...skin[name]);
 return {index,attributes:{position:new Float32Array(positions),color:new Float32Array(colors),normal:new Float32Array(normals),groom:new Float32Array(groom)}};
}

// The gaze rotates the iris beneath the cornea. Moving the entire eyeball
// would open a seam at one lid and move the specular reflection with the pupil.
const eyeInputs=/* glsl */`
 #ifdef MILL_EYES
  flat varying vec2 sight;
  flat varying vec2 optics;
  flat varying vec3 irisTone;
 #else
  uniform vec2 sight;
  uniform vec2 optics;
  uniform vec3 irisTone;
 #endif
 varying vec2 eyeMm;
 varying float eyeSide;
`;
const irisSurface=/* glsl */`
 vec3 eyePigment(){
  float z=sqrt(max(0.,219.-dot(eyeMm,eyeMm)));
  vec2 p=eyeMm-(sight-vec2(eyeSide*optics.x,0.))*(z/14.8);
  float r=length(p),span=max(.07,fwidth(r));
  float a=atan(p.y,p.x+.00001);
  // Fine radial fibres fade before they become subpixel during a camera pan.
  float fine=1.-smoothstep(.14,.66,span);
  float arc=a+.036*sin(6.*a-1.6*r)+.021*sin(14.*a+r);
  float fibres=sin(21.*arc+sin(7.*a)+r*.42)*.17+
    sin(43.*arc+r*.16+sin(15.*a))*.24+cos(78.*a-r*.35)*.14;
  float ring=optics.y+.91+.15*sin(11.*a)+.15*sin(6.*a);
  float collarette=1.-smoothstep(.13,.74,abs(r-ring));
  vec3 iris=irisTone*(1.1+fine*fibres+.18*collarette);
  iris+=vec3(.048,.025,.008)*collarette*(.7+fine*fibres);
  iris*=1.-.72*smoothstep(4.87,5.92,r);
  vec3 centre=mix(vec3(.0026,.002,.0017),iris,smoothstep(optics.y-.06-span,optics.y+.06+span,r));
  float x=eyeMm.x*eyeSide,y=eyeMm.y;
  vec3 white=mix(vec3(.317,.265,.227),vec3(.14,.086,.073),smoothstep(5.,13.,abs(x)));
  float vessel=y+.35*sin(x*1.54+eyeSide)+.18*abs(x);
  float branch=vessel+.41*(x-9.)+.13*sin(x*2.7);
  float vein=min(abs(vessel),abs(branch)+.14*(1.-smoothstep(8.,10.,x)));
  float capillary=(1.-smoothstep(.018,.08+span,vein))*(1.-smoothstep(.15,.55,span));
  white.gb*=1.-capillary*smoothstep(6.6,11.,abs(x))*.31;
  // The actual opening ends 9 mm to the nasal side, but extends
  // 16 mm towards the temple. Keep the medial fold fixed when looking.
  float duct=-x-.29*abs(y+.95)+.13*sin(3.*y);
  float corner=smoothstep(5.5,8.85,duct);
  float fold=1.-smoothstep(.12,.56+span,abs(duct-7.91));
  float outer=smoothstep(9.4,15.2,x);
  white=mix(white,vec3(.108,.047,.041),outer);
  float lid=(1.-.79*smoothstep(-.4,4.3,eyeMm.y+.016*eyeMm.x*eyeMm.x))*(1.-.36*smoothstep(.9,5.,-eyeMm.y));
  vec3 surface=mix(centre,white,smoothstep(5.87-span,6.12+span,r));
  return mix(surface,vec3(.215,.054,.041)*(.71+.34*fold),corner)*lid;
 }
 // Narrow panes in the hall roof disappear from the low-resolution
 // environment probe. Resolve their reflections in world space so the
 // glints move over the curved cornea as either head or camera turns.
 vec3 roofReflection(vec3 n,vec3 viewDir){
  vec3 ray=reflect(-viewDir,n)*mat3(viewMatrix);
  vec2 pane=ray.zy-vec2(.31,.38);
  float px=max(.003,length(fwidth(pane)));
  float window=1.-smoothstep(-px,px,max(abs(pane.x)-.112,abs(pane.y)-.068));
  float bar=smoothstep(.006,.019+px,abs(pane.x+.016));
  float glow=exp2(-dot(pane,pane)*24.);
  float visibility=smoothstep(.46,.79,-ray.x)*(1.-smoothstep(.1,.45,px));
  float lid=1.-smoothstep(2.5,4.7,eyeMm.y+.018*eyeMm.x*eyeMm.x);
  return vec3(.79,.88,1.)*visibility*lid*(window*bar*.64+.07*glow);
 }`;

// Both eyes use one material and one draw. Keep the vertex pigmentation as
// a fallback for rigid fragments without the live character shader.
export function foundryEyes(centres:T.Vector3[],variant:number){
 const positions:number[]=[],normals:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[],segments=40;
 const iris=new T.Color(['#58473b','#492f24','#495c66'][variant]);
 const sclera=new T.Color('#887974'),pupil=new T.Color('#0d0a09'),rim=new T.Color('#261e19');
 const tint=new T.Color(),radii=[0,.00235,.00265,.0035,.0044,.00525,.0058,.0061,.0065,.0085,.011,.0135,.015];
 for(const centre of centres){
  const start=positions.length/3;
  for(let ring=0;ring<radii.length;ring++)for(let j=0;j<segments;j++){
   const r=radii[ring],a=j*2*Math.PI/segments,outer=Math.max(0,r-.006);
   const x=(r+outer*.48)*Math.cos(a),y=(r-outer*.13)*Math.sin(a);
   const depth=Math.sqrt(1-(r/.015)**2),z=-.0148*depth-.0003*bell(r,.005);
   positions.push(centre.x+x,centre.y+y-.00195,centre.z+z);
   // The centre fan repeats its pole for each triangle. A shared smooth
   // normal there avoids splitting the light probe into 40 tiny wedges.
   const nx=r*Math.cos(a)/(.015+outer*.48),ny=r*Math.sin(a)/(.015-outer*.13);
   const inv=1/Math.hypot(nx,ny,depth);
   normals.push(nx*inv,ny*inv,-depth*inv);
   uv.push(x*1000,y*1000);
   if(ring<2)tint.copy(pupil);
   else if(ring<6){
    const fibre=.88+.16*Math.sin(13*a)+.11*Math.cos(8*a+ring);
    tint.copy(iris).multiplyScalar(fibre*(ring===2?.62:1));
   }else if(ring<8)tint.copy(rim);
   else tint.copy(sclera).multiplyScalar(1-.48*smooth(r,.007,.015));
   // Upper-lid occlusion for the rigid fallback.
   tint.multiplyScalar((1-.68*smooth(y,-.002,.005))*(1-.33*smooth(-y,.001,.005)));
   colors.push(tint.r,tint.g,tint.b);
   if(!ring)continue;
   const current=start+ring*segments+j,next=start+ring*segments+(j+1)%segments;
   indices.push(current-segments,next,current);
   if(ring>1)indices.push(current-segments,next-segments,next);
  }
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
 geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
 geometry.setIndex(indices);
 const sight=new T.Vector2(),optics=new T.Vector2(0,2.32);
 const material=new T.MeshStandardMaterial({roughness:.17,vertexColors:true,envMapIntensity:.75});
 material.customProgramCacheKey=()=>'foundry-cornea-v6';
 material.onBeforeCompile=shader=>{
  shader.uniforms.sight={value:sight};
  shader.uniforms.optics={value:optics};
  shader.uniforms.irisTone={value:iris};
  shader.vertexShader=eyeInputs+`
   #ifdef MILL_EYES
    attribute vec4 eyeLook;
    attribute vec3 eyeIris;
   #endif
  `+shader.vertexShader
   .replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
    #ifdef MILL_EYES
     sight=eyeLook.xy;
     optics=eyeLook.zw;
     irisTone=eyeIris;
    #endif
    eyeMm=uv;
    eyeSide=sign(position.x);
    // The steeper corneal curvature follows the gaze beneath the lids.
    // Blend it continuously into the globe outside the limbus.
    vec2 cornea=uv-sight;
    cornea.x+=eyeSide*optics.x;
    objectNormal.xy+=cornea*(.047*(1.-smoothstep(2.,9.2,length(cornea))));
   `);
  shader.fragmentShader=eyeInputs+irisSurface+'\n'+shader.fragmentShader
   .replace('#include <color_fragment>','diffuseColor.rgb*=eyePigment();')
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
    float lowerX=eyeMm.x*eyeSide-3.;
    float tear=eyeMm.y+3.81-.012*lowerX*lowerX;
    float span=fwidth(tear);
    float meniscus=(1.-smoothstep(.11,.38+span,abs(tear)))*(1.-smoothstep(.35,1.2,span));
    roughnessFactor-=.054*meniscus;
   `)
   .replace('#include <opaque_fragment>',`
    outgoingLight+=roofReflection(normal,normalize(vViewPosition));
    outgoingLight+=vec3(.078,.074,.071)*meniscus*(1.-smoothstep(3.,10.,abs(eyeMm.x)));
    // At the canthi the lids occlude direct reflections of the furnace.
    // Retain a little of the warm tissue colour even at grazing angles.
    float cornerShade=max(smoothstep(9.8,15.1,eyeSide*eyeMm.x),smoothstep(6.7,9.,-eyeSide*eyeMm.x));
    outgoingLight=mix(outgoingLight,min(outgoingLight,vec3(.072,.037,.036)),cornerShade);
    #include <opaque_fragment>
   `);
 };
 const eyes=new T.Mesh(geometry,material);
 // Keep direct sunlight off the iris when the face is in the furnace shade.
 eyes.receiveShadow=true;
 eyeData.set(eyes,{sight,optics,iris});
 eyes.name='foundry-eyes';return eyes;
}

// The imported upper and lower lid weights fade at the actual rim. Close the
// remaining gap in bind space, uploading only the affected strips during blinks.
const lidShapes=new WeakMap<object,ReturnType<typeof lidShape>>();
function lidShape(base:T.BufferAttribute,normal:T.BufferAttribute){
 const lids:{i:number;y:number;z:number;dy:number;dz:number;ny:number;nz:number;dny:number;dnz:number}[]=[];
 const ranges:{first:number;last:number}[]=[];
 for(let i=0;i<base.count;i++){
  const x=Math.abs(base.getX(i)),y=base.getY(i),z=base.getZ(i);
  if(x<.012||x>.05||z>-.135||Math.abs(y-1.666)>.014)continue;
  // Fit the two arcs independently in the socket's bind frame. Retain
  // the width of the rolled edges and fan out the folds above the lashes.
  const t=(x-.032)/.015,t2=t*t;
  const upper=1.67088+.00086*t-.00445*t2+.00046*t2*t2;
  const lower=1.66347-.00036*t+.00236*t2;
  const centre=y-(upper+lower)*.5;
  const outside=Math.max(0,y-upper-.000085)+Math.min(0,y-lower+.000135);
  const seam=1.66472-.00002*t+.00236*t2;
  const stretch=.82+(centre>0?.82:.092)*smooth(Math.abs(outside),0,.00052);
  const target=seam+centre*.018+.000105-.00021*smooth(centre,-.0021,.0021)+outside*stretch;
  const side=smooth(t,.48,.75);
  const recess=smooth(z,-.142,-.136)*smooth(t,.42,.71);
  const weight=(1-.5*recess)*(1-smooth(Math.abs(x-.032),x<.032?.010:.0113,.01715))
   *(1-smooth(Math.abs(y-1.666),.006,.014));
  const dy=(target-y-.00027*side*Math.tanh(centre/.0012))*weight;
  // Sweep over the cornea. Rotate the lid normal with it instead of
  // leaving the open lower waterline facing the overhead lights.
  const dz=(2*(y-1.66768)+dy)*dy/.040-(.00048+.0013*side)*weight*bell(y+dy-seam,.003742);
  const ny=normal.getY(i),nz=normal.getZ(i);
  const turn=Math.atan2(dy,.017),c=Math.cos(turn)-1,s=Math.sin(turn);
  lids.push({i,y,z,dy,dz,ny,nz,dny:ny*c-nz*s,dnz:ny*s+nz*c});
  const range=ranges[ranges.length-1];
  if(!range||i-range.last>48)ranges.push({first:i,last:i});
  else range.last=i;
 }
 return {lids,ranges};
}
function makeBlink(geometry:T.BufferGeometry){
 const base=geometry.getAttribute('position') as T.BufferAttribute;
 const positions=base.clone().setUsage(T.DynamicDrawUsage);
 const normal=(geometry.getAttribute('normal') as T.BufferAttribute).clone().setUsage(T.DynamicDrawUsage);
 geometry.setAttribute('position',positions);geometry.setAttribute('normal',normal);
 const {lids,ranges}=lidShapes.get(base.array)??lidShape(base,normal);
 lidShapes.set(base.array,{lids,ranges});
 let previous=0;
 return (amount:number)=>{
  if(previous===amount)return;
  previous=amount;
  for(const {i,y,z,dy,dz,ny,nz,dny,dnz} of lids){
   positions.setXYZ(i,base.getX(i),y+dy*amount,z+dz*amount);
   normal.setY(i,ny+dny*amount);normal.setZ(i,nz+dnz*amount);
  }
  for(const attr of [positions,normal]){
   attr.clearUpdateRanges();
   for(const range of ranges)attr.addUpdateRange(range.first*3,(range.last-range.first+1)*3);
   attr.needsUpdate=true;
  }
 };
}

// Muscle motion is relative to each bone's bind pose. The mixer contains
// locomotion tracks, leaving these facial joints free for additive expression.
export function foundryGaze(geometry:T.BufferGeometry,eyes:T.Group,phase:number,bones:Map<string,T.Bone>){
 const eye=eyeData.get(eyes.getObjectByName('foundry-eyes')!);
 return facialPerformance(makeBlink(geometry),eye?.sight,phase,bones,eye?.optics);
}

// Stateless samples keep the same actor recognisable on a replay. Adjacent
// spawn IDs must not simply be the same face shifted one frame in time.
function sample(index:number){
 let n=Math.imul(index^(index>>>16),0x7feb352d);
 n=Math.imul(n^(n>>>15),0x846ca68b);
 return ((n^(n>>>16))>>>0)/4294967296;
}

function breathing(phase:number){
 let last=-Infinity,cycle=0,life=-1,rate=0,offset=0;
 const state={effort:0,inhale:0,seed:phase};
 return (p:Player,time:number,step:number)=>{
  if(life!==p.life||time<last||time-last>500){
   // The rig phase is a character sum. Keep e.g. crew-12 and crew-21
   // independent, with phase zero reserved for the unseeded preview.
   let seed=phase;
   if(phase)for(let i=0;i<p.id.length;i++)seed=Math.imul(seed,31)^p.id.charCodeAt(i);
   state.seed=seed;
   rate=1.42+.41*sample(seed+39);
   offset=sample(seed)*Math.PI*2;
   cycle=offset+time*.001*rate;
   state.effort=0;life=p.life;
  }
  last=time;
  const strain=1-T.MathUtils.clamp(p.stamina/SPRINT_DURATION_MS,0,1);
  const target=p.sprinting?.59+.41*strain:strain*.8;
  state.effort=T.MathUtils.lerp(state.effort,target,1-Math.exp(-step*(target>state.effort?3.9:1.55)));
  cycle+=step*(rate+state.effort*2.7+.13*Math.sin(time*.00085+offset));
  // Shorter intake followed by a longer release. Integrate the frequency,
  // so changing pace mid-breath never snaps the chin or chest to a new phase.
  state.inhale=.5-.5*Math.cos(cycle+.31*(1-Math.cos(cycle)));
  return state;
 };
}

export function facialPerformance(blink:(amount:number)=>void,sight:{set:(x:number,y:number)=>void}|undefined,phase:number,bones:Map<string,T.Bone>,optics?:T.Vector2){
 const offset=(name:string)=>{
  const bone=bones.get(name),rest=bone?.position.clone();
  return (x:number,y:number,z=0)=>{if(bone&&rest)bone.position.set(rest.x+x,rest.y+y,rest.z+z);};
 };
 const jaw=bones.get('jaw'),lower=offset('oris01'),upper=offset('oris05'),hips=bones.get('root');
 const muscleLids=bones.has('orbicularis03.L')&&bones.has('orbicularis04.R');
 const sides=['L','R'].map((side,i)=>({
  sign:i?1:-1,brow:offset('oculi01.'+side),top:offset('orbicularis03.'+side),
  bottom:offset('orbicularis04.'+side),cheek:offset('risorius03.'+side),
  corner:offset('levator05.'+side),lip:offset('oris03.'+side),nostril:offset('levator06.'+side),
 }));
 const breathe=breathing(phase);
 let life=-1,wasNear=false,aim=0,lastYaw=0,turn=0,lastPitch=0,nod=0,start=0,lastTime=-Infinity;
 let headYaw=0,headPitch=0,roll=0,hipY=0,hipX=0;
 return (p:Player,time:number,dt:number,now:number,distance:number,head?:T.Bone)=>{
  const near=distance<(wasNear?15:13);
  if(!near&&!wasNear)return;
  const dead=!p.hp,step=T.MathUtils.clamp(dt,.001,.1);
  if(life!==p.life||!wasNear||time<lastTime||time-lastTime>500){
   lastYaw=p.yaw;lastPitch=p.pitch;aim=turn=nod=headYaw=headPitch=roll=0;
   optics?.set(0,2.32);
   hipY=hips?.position.y??0;hipX=hips?.position.x??0;
   if(life!==p.life||!wasNear||time<lastTime)start=time;
   life=p.life;
  }
  lastTime=time;
  wasNear=near;
  const breath=breathe(p,time,step),seed=breath.seed,profile=sample(seed);
  const asymmetry=2*sample(seed+423)-1,restingBrow=sample(seed+71)-.5,restingJaw=sample(seed+392);
  const blinkPeriod=3230+profile*860,fixation=1100+profile*275;
  const live=near&&!dead,tick=time+profile*18672,settle=live?smooth(time-start,0,315):0;
  const age=now-p.injuries.lastDamageAt;
  const trauma=!!(p.injuries.lost||p.injuries.abdomen);
  const pain=live&&p.injuries.lastDamageAt>0?smooth(age,0,72)*(1-smooth(age,trauma?280:108,trauma?936:590)):0;
  // Use the server's action clock for both performers. The startle leads
  // the defensive hands, then the cheeks rise and the lids shut before
  // the pose is captured. The attacking actor tracks the moving hands.
  const take=live?p.takedown:undefined,ms=take?now-take.started:0;
  const caught=take?.target===p.id?smooth(ms,360,603):0;
  const alarm=caught*(1-smooth(ms,688,938)),strain=caught*smooth(ms,650,1140);
  const brace=take?.source===p.id?smooth(ms,170,758)*(1-smooth(ms,1380,2010)):0;
  const shotAge=now-(p.fireAt-weapons[p.weapon].interval);
  const shot=live&&p.fireAt>0&&shotAge>=0?Math.exp(-shotAge/110):0;
  const effort=live?breath.effort:0,inhale=live?breath.inhale:0;
  aim=live?T.MathUtils.lerp(aim,Number(p.fireAt>0&&shotAge<600&&!p.sprinting),1-Math.exp(-step*15)):0;
  const delta=p.yaw-lastYaw;lastYaw=p.yaw;
  const speed=Math.atan2(Math.sin(delta),Math.cos(delta))/step;
  const response=1-Math.exp(-step*14);
  turn=live?T.MathUtils.lerp(turn,T.MathUtils.clamp(speed,-3,3),response):0;
  nod=live?T.MathUtils.lerp(nod,T.MathUtils.clamp((p.pitch-lastPitch)/step,-2,2),response):0;
  lastPitch=p.pitch;

  // A deterministic but uneven sequence with a short closed phase that is
  // still visible at 30 Hz. The lids themselves handle partial reflex squints.
  const beat=Math.round(tick/blinkPeriod);
  const variance=(beat-1)*2.177+profile*5;
  const elapsed=tick-beat*blinkPeriod-485*Math.sin(variance)-276*Math.sin(variance*1.713);
  const closure=53+sample(seed+beat+820)*16;
  const startled=caught?smooth(ms,978,1220):0;
  const shutting=near?(dead?1:Math.max(startled,smooth(elapsed,0,closure)*(1-smooth(elapsed,closure+37,closure+134))*(1-alarm))):0;
  blink(muscleLids?shutting:Math.max(shutting,.58*pain,.24*shot));

  // Fixations have distinct directions and durations. Move the eyes first,
  // then carry the previous head velocity across the change of target.
  const slot=Math.floor(tick/fixation),key=seed+slot;
  const stamp=tick-fixation*(slot+.29+.43*sample(key+7));
  const shift=smooth(stamp,0,57+sample(key+61)*28);
  // The support hand travels from the fore-end to the belt and back to
  // the feed. Acquire the near target first, then let the chin follow.
  const reload=live&&optics&&p.reloadAt>now?1-(p.reloadAt-now)/Math.max(1,weapons[p.weapon].reload):0;
  const focus=Math.max(.56*brace,smooth(reload,.14,.29)*(1-smooth(reload,.69,.86))*(1-pain));
  const free=settle*(1-aim)*(1-pain)*(1-.61*effort)*(1-focus)*(1-caught);
  const glance=(T.MathUtils.lerp(sample(key-1),sample(key),shift)-.5)*1.8*free;
  const vertical=(T.MathUtils.lerp(sample(key+11),sample(key+12),shift)-.5)*.81*free;
  const glanceLag=smooth(stamp,72,233);
  const headTarget=(T.MathUtils.lerp(sample(key-1),sample(key),glanceLag)-.5)*1.8*free;
  // Actual hip travel supplies stride timing, including strafing and abrupt
  // stops. Remove sustained height changes such as crouching before damping.
  const lift=(hips?.position.y??0)-hipY,sway=(hips?.position.x??0)-hipX;
  hipY+=lift*(1-Math.exp(-step*8));hipX+=sway*(1-Math.exp(-step*6));
  const stabilise=live&&p.grounded?1-.56*aim:0;
  const heave=T.MathUtils.clamp(lift,-.034,.034)*stabilise;
  const drift=T.MathUtils.clamp(sway,-.026,.026)*stabilise;
  const rest=settle*(1-aim),pressure=rest*(.5+.5*Math.sin(tick*.00173+asymmetry));
  const yawGoal=-.069*headTarget+.021*turn+.009*rest*Math.sin(tick*.00106);
  const pitchGoal=.04*vertical+(inhale-.5)*.021*rest-.019*effort-.4*heave
   -.018*nod+.035*shot-.075*pain-.165*focus;
  const rollGoal=rest*(.021*asymmetry+.014*Math.sin(tick*.00137))+.016*turn-.54*drift+.047*pain;
  headYaw=T.MathUtils.lerp(headYaw,yawGoal,1-Math.exp(-step*7));
  headPitch=T.MathUtils.lerp(headPitch,pitchGoal,response);
  roll=T.MathUtils.lerp(roll,rollGoal,1-Math.exp(-step*9));
  // Iris offsets are millimetres on a ~15 mm cornea. As the head catches
  // up, compensate the eye rotation to keep a fixed point in view.
  const elevation=live?T.MathUtils.clamp(vertical*1.55+T.MathUtils.clamp(p.pitch,-.32,.32)*2-12*headPitch-3.68*focus-1.11*alarm,-1.45-.67*focus,1.45):0;
  sight?.set(live?T.MathUtils.clamp(glance*2.1-turn*.58+13*headYaw-.52*focus+1.67*alarm+brace*(1.12-2.04*smooth(ms,950,1380)),-2.05,2.05):0,elevation);
  if(optics){
   // Each eye turns inward independently. The pupil changes more slowly
   // than a saccade, relaxing again as attention returns to the hall.
   const radius=live?2.16+.31*profile+.09*effort-.34*focus+.046*inhale:2.32;
   optics.x=live?T.MathUtils.lerp(optics.x,.68*focus,response):0;
   optics.y=live?T.MathUtils.lerp(optics.y,radius,1-Math.exp(-step*5)):2.32;
  }
  if(head&&live){
   head.rotateY(headYaw);head.rotateX(headPitch);head.rotateZ(roll);
  }
  const breathingOpen=effort*(.54+.46*inhale)+free*inhale*(.057+.066*restingJaw);
  const open=Math.min(1.4,breathingOpen+(trauma?.99:.43)*pain+.84*alarm+1.19*strain);
  if(jaw)jaw.rotation.x=dead&&near?-.024:-.046*open-.066*strain-.038*alarm-(trauma?.05*pain:0);
  lower(0,-.0012*open+.00055*aim);
  upper(0,.0013*pain+.00085*breathingOpen-.0004*aim,-.00065*shot);
  for(const s of sides){
   const side=s.sign,winced=Math.max(pain,strain)*(1+side*.17);
   const squint=(live?.37+.16*profile:0)+.52*effort+.78*aim+1.24*shot+1.84*winced+.09*pressure-.79*alarm+.71*brace;
   const gazeY=elevation*.0005;
   s.top(0,(gazeY-.0012*squint)*(1-shutting));
   s.bottom(0,(gazeY+.001*squint)*(1-shutting));
   s.brow(-side*(.0011*aim+.002*winced+.0015*brace),.0037*alarm-.002*brace-.0017*aim-.0013*effort-.003*winced+.0013*glance*side
    +free*(.002*restingBrow+.00052*side*asymmetry)+.00065*pressure);
   s.cheek(side*.0011*breathingOpen,.0021*winced+.00065*aim+.00045*pressure);
   s.corner(side*(.0014*breathingOpen+.0017*winced),-.0021*open-.0008*aim+.0007*side*asymmetry*pressure);
   s.lip(0,.0017*winced-.0006*aim+.00024*pressure);
   s.nostril(side*(.00145*breathingOpen+.00027*inhale*free),.0011*winced);
  }
 };
}

// The imported unarmed strides draw the neck back above the hips. Pivot it
// from its base, then solve the gaze separately. Protract the support shoulder
// and lift the other one to take the stock. Both changes precede arm IK.
export function foundryPosture(bones:Map<string,T.Bone>,phase:number){
 const neck=bones.get('neck01'),left=bones.get('clavicle.L'),right=bones.get('clavicle.R');
 const habit=Math.sin(phase*1.73);
 let life=-1,previous=-Infinity,sprint=0,brace=0,duck=0;
 return (p:Player,time:number,dt:number,now:number,gait?:GaitSample)=>{
  const reset=p.life!==life||time<=previous||time-previous>300;
  life=p.life;previous=time;
  const step=reset?1:1-Math.exp(-13*dt);
  const firing=p.fireAt>0&&now-p.fireAt+weapons[p.weapon].interval<560&&!p.sprinting;
  sprint+=((gait?.run??Number(p.sprinting))-sprint)*step;
  brace+=(Number(firing)-brace)*step;
  duck+=(Number(p.crouching)-duck)*step;
  const drive=gait?.drive??0,sway=gait?.sway??0,lift=gait?.lift??0;
  const crouch=gait?.bend??duck;
  const reach=.055*drive+.082*sprint+.053*crouch;
  // The supporting shoulder reaches for the fore-end. Let the opposite
  // shoulder settle until it actually has to brace the stock.
  const rest=gait?.bend===undefined?0:(1-brace)*(1-sprint);
  const shrug=.086+.021*habit+.26*reach+.014*lift-.050*rest;
  const swing=sprint*(1-brace)*(gait?.twist??0);
  left?.rotation.set(0,-.116-.32*reach-.033*sway+.064*swing,-shrug-.026*brace+.028*swing);
  right?.rotation.set(0,.032+.23*reach-.024*sway+.047*swing,shrug+.068*brace+.023*swing);
  neck?.rotation.set(.045+.032*habit-reach-.17*brace+.019*lift+.23*p.pitch+.061*crouch*rest,
   .078+.04*brace,-.025*sway-.17*brace);
  return -.042-.33*reach-.058*brace;
 };
}

// The legs follow the motion clips. The upper body anticipates turns, breathes
// under load and recoils briefly after a confirmed hit, without changing aim.
export function foundryMotion(phase:number,bearing?:Bearing){
 let lastYaw:number|undefined,turn=0,effort=0,life=-1;
 const twist=new T.Quaternion(),vertical=new T.Vector3(0,1,0);
 const breathe=breathing(phase);
 return (p:Player,time:number,dt:number,now:number,pose:T.Quaternion,gait?:GaitSample)=>{
  if(life!==p.life){life=p.life;lastYaw=undefined;turn=effort=0;}
  const step=T.MathUtils.clamp(dt,.001,.1),delta=p.yaw-(lastYaw??p.yaw);
  lastYaw=p.yaw;
  const speed=Math.atan2(Math.sin(delta),Math.cos(delta))/step;
  turn+=(T.MathUtils.clamp(-speed*.028,-.16,.16)-turn)*(1-Math.exp(-step*11));
  effort+=((gait?.run??Number(p.sprinting))-effort)*(1-Math.exp(-step*(gait?.run===undefined?2:6)));
  if(!p.hp)return;
  const age=now-p.injuries.lastDamageAt;
  const flinch=p.injuries.lastDamageAt>0&&age>=0&&age<360?Math.sin(age/360*Math.PI)*Math.exp(-age/180):0;
  const chest=gait?breathe(p,time,step):undefined;
  const breath=chest?(chest.inhale-.5)*(.024+.04*chest.effort):Math.sin(time*.0029+phase)*(.012+.02*effort);
  if(gait&&p.uniform?.startsWith('foundry-')){
   // Solve the weight transfer before shoulder twist and arm IK. The gaze
   // uses its own world orientation and stays level throughout a cut.
   const ageSinceShot=now-p.fireAt+weapons[p.weapon].interval;
   const free=p.fireAt>0?smooth(ageSinceShot,350,600):1;
   if(bearing&&p.grounded){
    const ease=free*(1-.69*gait.drive)*(1-.4*(gait.bend??0));
    pose.multiply(twist.setFromAxisAngle(vertical,bearing.turn*ease));
    pose.multiply(twist.setFromAxisAngle(horizontal,bearing.pitch*ease));
    pose.multiply(twist.setFromAxisAngle(forward,(bearing.tilt-.05*bearing.shift)*ease));
   }
   pose.multiply(twist.setFromAxisAngle(forward,gait.bank*(.42+.58*free)));
   const run=(gait.run??0)*free;
   pose.multiply(twist.setFromAxisAngle(horizontal,gait.pitch*(.44+.56*free)+.029*run*gait.lift));
  }
  pose.multiply(twist.setFromAxisAngle(vertical,turn-.24+effort*.1));
  pose.multiply(twist.setFromAxisAngle(horizontal,breath+.17*flinch));
  if(gait){
   pose.multiply(twist.setFromAxisAngle(vertical,(.075+.044*(gait.run??0))*gait.twist));
   pose.multiply(twist.setFromAxisAngle(forward,.042*gait.sway));
  }
 };
}
const horizontal=new T.Vector3(1,0,0);
const forward=new T.Vector3(0,0,1);
