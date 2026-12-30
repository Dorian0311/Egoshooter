import * as T from 'three';
import {acquireWoundMaterial} from './woundSurfaces';
import {createMesentery,membraneVertices} from './mesentery';

const {clamp,lerp,smoothstep}=T.MathUtils;
const tau=2*Math.PI;
const clothColors=new Map<number,T.Color>();

// The wound follows the real jacket profile. Rolled plies and frayed
// ends share one indexed draw with the dark recess under the folds.
function tornCloth(random:()=>number,hand:number){
 const count=84,sections=6,threads=3,segments=3,minimum=4;
 const palette=[0x1b030a,0x36050c,0x470615,0x5b0d1e,0x35060c,0x7d1422,
  0x4c0a18,0x240511,0x60111a,0x560d19,0x410a12,0x440813,0x430b16];
 const rows=palette.length;
 // Bound the varying flap count, including one shared edge per flap.
 // No array growth or conversion of the skin's colours at impact.
 const flaps=Math.ceil(count/minimum);
 const capacity=1+count*rows+(count+flaps)*sections+flaps*threads*2*(segments+1);
 const positions=new Float64Array(3*capacity),colors=new Float32Array(3*capacity),uv=new Float32Array(2*capacity);
 const indices=new Uint16Array(count*(3+6*(rows-1)+6*(sections-1))+6*segments*threads*flaps);
 let vertices=0,corners=0;
 function strip(a:number,b:number,c:number,d:number){
  indices[corners++]=a;indices[corners++]=b;indices[corners++]=c;
  indices[corners++]=c;indices[corners++]=b;indices[corners++]=d;
 }
 function vertex(x:number,y:number,z:number,color:number,light:number,cloth=false){
  const i=vertices++,v=3*i;
  positions[v]=x;positions[v+1]=y+.13*x*hand;positions[v+2]=z;
  let tint=clothColors.get(color);
  if(!tint){tint=new T.Color(color);clothColors.set(color,tint);}
  colors[v]=tint.r*light;colors[v+1]=tint.g*light;colors[v+2]=tint.b*light;
  uv[2*i]=cloth?.87+.61*x:.365+2.7*x;uv[2*i+1]=.5+3.3*y+2.8*z;
  return i;
 }
 const center=vertex(0,0,.005,0x130309,1);
 const radii=[.14,.295,.45,.585,.691,.77,.824,.877,.937,1.02,1.103,1.167,1.205];
 const heights=[.005,.006,.009,.014,.009,.02,.014,.008,.018,.012,.007,.002,-.004];
 const phase=tau*random(),outline:{x:number;y:number;angle:number;ridge:number}[]=[];
 for(let i=0;i<count;i++){
  const angle=tau*(i+.22*random())/count;
  const shape=1+.09*Math.sin(angle*5+phase)+.107*Math.cos(angle*3)+.033*Math.sin(13*angle)+.032*(random()-.5);
  const x=.091*shape*Math.cos(angle),y=.061*shape*Math.sin(angle);
  const ridge=.004*Math.sin(7*angle)+.0032*Math.cos(16*angle+phase)+.004*(random()-.5);
  outline.push({x,y,angle,ridge});
  for(let j=0;j<rows;j++){
   const ripple=Math.sin(8*angle+phase+j*.78)+.64*Math.cos(17*angle-.4*j);
   const r=radii[j]*(1+.018*ripple+(j===rows-1?.049*random():0));
   const z=heights[j]+(.0036*ripple+ridge)*smoothstep(j,1,6);
   const tone=(.89+.19*ripple)*(.66+.39*random());
   vertex(r*x,r*y,z,palette[j],tone,j>=9);
  }
  const a=1+i*rows,b=1+(i+1)%count*rows;
  indices[corners++]=center;indices[corners++]=a;indices[corners++]=b;
  for(let j=1;j<rows;j++)strip(a+j-1,a+j,b+j-1,b+j);
 }
 // Each flap has a broad base, a curling cross-section and an uneven
 // free edge. A pair of narrow, sagging strands stays sewn to its tip.
 for(let start=0;start<count;){
  const n=Math.min(count-start,minimum+Math.floor(random()*4));
  const reach=.17+.24*random(),lift=.014+.013*random(),lean=.005*(random()-.5);
  const curl=.27+random()*.85,first=vertices;
  for(let j=0;j<=n;j++){
   const i=(start+j)%count,{x,y,ridge}=outline[i],base=3*(1+i*rows+8);
   const u=j/n,bow=Math.sin(u*Math.PI),length=reach*(.73+.21*bow+.18*random());
   for(let k=0;k<sections;k++){
    const t=k/(sections-1),arc=Math.sin(t*Math.PI);
    const r=t*(length-.044*curl*arc);
    const px=positions[base]+x*r+lean*t,py=positions[base+1]-.13*positions[base]*hand+y*r;
    const end=.009+lift*(.38+.53*bow)-.014*curl;
    const z=lerp(positions[base+2],end,t)+arc*(lift*.52+ridge-.007*bow);
    const tone=lerp(.48,.83,t)*(.83+.32*random());
    const b=vertex(px,py,z,k===5?0x865047:k===4?0x592326:k===2?0x761221:0x430b14,tone,true);
    if(k&&j)strip(b-sections-1,b-sections,b-1,b);
   }
  }
  for(let thread=0;thread<threads;thread++){
   const slot=Math.floor(random()*(n+1)),id=first+slot*sections+sections-1;
   const {angle}=outline[(start+slot)%count],a=angle+(random()-.5)*1.6;
   const l=.003+.011*random(),dx=Math.cos(a),dy=Math.sin(a);
   for(let k=0;k<=segments;k++){
    const t=k/segments,w=.00048*(1-.82*t),d=t*l;
    const px=positions[3*id]+dx*d,py=positions[3*id+1]-.13*positions[3*id]*hand+dy*d;
    const z=positions[3*id+2]+l*t*(1.11-1.42*t);
    const b=vertex(px-dy*w,py+dx*w,z,0x9e6756,.68,true);
    vertex(px+dy*w,py-dx*w,z,0x623029,.6,true);
    if(k)strip(b-2,b-1,b,b+1);
   }
  }
  start+=n;
 }
 const geometry=new T.BufferGeometry(),owner=acquireWoundMaterial();
 const points=new T.Float32BufferAttribute(positions.subarray(0,3*vertices),3);
 geometry.setAttribute('position',points);
 geometry.setAttribute('color',new T.BufferAttribute(colors.subarray(0,3*vertices),3));
 geometry.setAttribute('uv',new T.BufferAttribute(uv.subarray(0,2*vertices),2));
 geometry.setIndex(new T.BufferAttribute(indices.subarray(0,corners),1));geometry.computeVertexNormals();
 geometry.boundingSphere=new T.Sphere(new T.Vector3(),.32);
 const mesh=new T.Mesh(geometry,owner.material);
 mesh.name='jacket-tear';
 let centerDepth=0;
 function fit(support:(x:number,y:number)=>number){
  centerDepth=support(0,0);
  // A pouch can sit several centimetres above the coat. It can cover
  // the edge of a tear, but must not pull the lining up its front wall.
  const layer=(x:number,y:number,d:number)=>Math.min(support(x-d,y),support(x+d,y),
   support(x,y+d),support(x,y-d))+.36*d;
  for(let i=0;i<points.count;i++){
   const x=points.getX(i),y=points.getY(i),z=support(x,y);
   // Surfaces already behind the deepest permitted fold are unaffected
   // by either neighbour ring. The same holds once the inner one binds.
   const low=centerDepth-.015,inner=z>low?layer(x,y,.019):low;
   const depth=inner>low?Math.min(z,Math.max(low,Math.min(inner,layer(x,y,.038)))):Math.min(z,low);
   points.setZ(i,positions[i*3+2]+depth);
  }
  points.needsUpdate=true;
  geometry.computeVertexNormals();
 }
 function open(scale:number){
  mesh.scale.setScalar(scale);
  mesh.position.z=centerDepth*(1-scale);
 }
 return {mesh,fit,open,dispose(){geometry.dispose();owner.release();}};
}

// The colour, relief and roughness share a periodic coordinate system.
// Wet streaks fill the creases and brighter mottling follows the bulges.
let surface:ReturnType<typeof tissueMaps>|undefined;
// The same branching pattern crosses the UV seam on both axes. Paint
// several scales into the packed maps once, before the first encounter.
function capillaries(width:number,height:number){
 const vessels=new Float32Array(width*height);
 let seed=339;
 const next=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 function branch(x:number,y:number,angle:number,length:number,r:number,level:number){
  const turn=next()-.5,phase=next()*tau;
  let nextFork=length*(.23+.14*next()),side=next()>.5?1:-1;
  for(let i=0;i<length;i++){
   const h=i/length,d=angle+turn*h+.23*Math.sin(.126*i+phase)+.09*Math.sin(.47*i);
   const w=.41+r*(1-.64*h);
   for(let b=-2;b<=2;b++)for(let a=-2;a<=2;a++){
    const u=Math.floor(x)+a,v=Math.floor(y)+b;
    const k=((v%height+height)%height)*width+(u%width+width)%width;
    const line=1-smoothstep((u-x)**2+(v-y)**2,0,w*w*1.93);
    vessels[k]=Math.max(vessels[k],line*(1-.56*h)*(.31+.63*r));
   }
   if(level&&i>=nextFork){
    branch(x,y,d+side*(.33+.68*next()),length*(.21+.19*next()),r*.59,level-1);
    nextFork+=length*(.31+.12*next());side=-side;
   }
   x+=Math.sin(d);y+=Math.cos(d);
  }
 }
 for(let i=0;i<12;i++)branch(next()*width,next()*height,(next()-.5)*1.25,79+107*next(),.74+.46*next(),2);
 return vessels;
}
function tissueMaps(){
 const width=192,height=384,pixels=new Uint8Array(width*height*4),relief=new Uint8Array(pixels.length);
 const vessels=capillaries(width,height);
 for(let y=0;y<height;y++){
  const t=tau*y/height;
  const sway=.23*Math.sin(3*t)+.06*Math.sin(9*t);
  for(let x=0;x<width;x++){
   const s=tau*x/width,path=s+sway+.055*Math.cos(4*s+6*t);
   const branch=path*3+.97*Math.sin(t*4+s);
   const vein=Math.max(vessels[y*width+x],(1-smoothstep(Math.abs(Math.sin(path*2)),.016,.098))*.32+
    (1-smoothstep(Math.abs(Math.sin(branch)),.013,.11))*.22*smoothstep(Math.sin(t*3),-.4,.7));
   const pleat=.5+.5*Math.sin(8*t+.8*Math.sin(t*5)+1.4*Math.cos(path*2));
   const ridge=pleat**5;
   const glaze=6*Math.sin(7*s+3*t)+3*Math.cos(t*22+s*5)+2*Math.sin(s*29+t*17);
   const grain=.56*Math.sin(41*s+t*67)+.44*Math.cos(62*s+37*t);
   const blush=12*Math.sin(path+2*t)+7*pleat+glaze;
   const i=(y*width+x)*4;
   const film=smoothstep(Math.sin(path-t*2)+.55*Math.cos(5*path+11*t),-.3,.86);
   const pale=smoothstep(Math.cos(3*s-2*t)+Math.sin(7*t+2*path),.45,1.9)*(1-film);
   pixels[i]=Math.max(18,148+blush-80*vein-48*film-22*ridge+28*pale+8*grain);
   pixels[i+1]=Math.max(4,61+blush-57*vein-52*film-19*ridge+43*pale+6*grain);
   pixels[i+2]=Math.max(7,59+blush-32*vein-44*film-16*ridge+34*pale+6*grain);
   pixels[i+3]=255;
   relief[i]=143-83*ridge+42*vein+18*grain+1.6*glaze;
   relief[i+1]=clamp(215-73*film+10*grain-13*ridge,98,245);
   relief[i+2]=255;relief[i+3]=255;
  }
 }
 function texture(name:string,bytes:Uint8Array<ArrayBuffer>){
  const map=new T.DataTexture(bytes,width,height);
  map.name=name;map.wrapS=map.wrapT=T.RepeatWrapping;
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
 }
 const map=texture('fold-pigment',pixels),detail=texture('fold-relief',relief);
 map.colorSpace=T.SRGBColorSpace;
 const material=new T.MeshPhysicalMaterial({
  map,vertexColors:true,roughness:.79,roughnessMap:detail,
  bumpMap:detail,bumpScale:.00158,clearcoat:.68,clearcoatRoughness:.39,
  clearcoatRoughnessMap:detail,envMapIntensity:.49,
 });
 return {map,detail,material,users:0};
}

// One continuous path in centimetres, from one buried attachment to the
// other. Successive turns pass in front of and behind one another.
const path=[
 [-4.3,1.1,-1.2],[-5,1.6,1.9],[-6.9,1.5,4.6],[-8,-.4,6.1],
 [-8.4,-3.6,6.9],[-7.6,-7.3,7.8],[-6,-9.6,7.5],[-3.9,-8.7,6.5],
 [-3.1,-5.5,6.2],[-3.8,-2.3,7.4],[-3.3,.3,8.8],[-1.2,.9,9.3],
 [1,-1.1,10.2],[1.3,-4.4,10.9],[-.4,-7.7,10.4],[-1.7,-11,9.3],
 [-.8,-14.1,8.4],[1.3,-15.8,7.7],[3.6,-15.1,7.2],[5,-12.1,6.9],
 [4.6,-8.9,7.1],[3.7,-5.3,6.8],[3.1,-2.2,5.6],[4.4,.4,5.4],
 [7.2,.3,5.1],[8.8,-1.8,4.5],[8.9,-4.6,3.8],[7.3,-6.9,3.1],
 [4.5,-7.3,2.7],[1.9,-5.8,2.8],[1,-3.1,3.1],[1.7,-.5,2.3],[2.5,.9,-1.2],
];
const divisions=4,sides=16,stride=sides+1,last=path.length-1,rings=last*divisions+1;

// Only the changing phase and the handedness depend on the hit. Cache
// the cross-section, fixed wave offsets and both windings, never a pose.
const topology=new Map<number,Uint16Array>();
const sin=Float64Array.from({length:stride},(_,j)=>Math.sin(j*tau/sides));
const cos=Float64Array.from({length:stride},(_,j)=>Math.cos(j*tau/sides));
function creases(){
 const bend=new Float64Array(rings*stride),across=bend.slice(),along=bend.slice();
 for(let i=0;i<rings;i++)for(let j=0;j<=sides;j++){
  const t=i/divisions,v=i*stride+j,angle=tau*j/sides;
  bend[v]=1.55*Math.cos(angle-.57*t);
  across[v]=.034*Math.cos(angle*3+t*2.7);
  along[v]=.031*Math.sin(angle*5-t*1.6);
 }
 return {bend,across,along};
}
let pattern:ReturnType<typeof creases>|undefined;

function softTissue(random:()=>number,hand:number){
 const phase=tau*random(),size=.91+.13*random();
 const nodes=path.map(([x,y,z],i)=>{
  const rest=new T.Vector3(hand*(x+.70*Math.sin(i*.65+phase)),size*y+.53*Math.cos(i*.92+phase),
   z+.66*Math.cos(i*.79+phase)).multiplyScalar(.01);
  return {rest,point:rest.clone(),target:rest.clone(),prior:rest.clone(),velocity:new T.Vector3(),
   radius:.0147+.0031*Math.cos(i*.64+phase)+.003*random(),length:0,open:0,support:0};
 });
 const geometry=new T.BufferGeometry(),vertices=rings*stride+membraneVertices;
 const position=new T.BufferAttribute(new Float32Array(vertices*3),3).setUsage(T.DynamicDrawUsage);
 const normal=new T.BufferAttribute(new Float32Array(vertices*3),3).setUsage(T.DynamicDrawUsage);
 const uv=new T.BufferAttribute(new Float32Array(vertices*2),2);
 const colors=new T.BufferAttribute(new Float32Array(vertices*3),3);
 const cached=topology.get(hand),indices:number[]|undefined=cached?undefined:[];
 const waves=pattern??=creases();
 const centers=Array.from({length:rings},()=>new T.Vector3());
 const radii=new Float64Array(rings),aspect=new Float64Array(rings),wrinkle=new Float64Array(vertices);
 for(let i=0;i<rings;i++){
  const t=i/divisions;
  const shade=.72+.23*Math.sin(t*1.29+phase)+.115*Math.sin(t*2.7);
  const dark=.13+.87*smoothstep(Math.min(t,last-t),0,4.6);
  aspect[i]=.92+.135*Math.sin(t*.75+phase)+.078*Math.cos(t*1.92);
  const drift=.06*Math.sin(t*.57+phase),angle=5.43*t+phase;
  for(let j=0;j<=sides;j++){
   const v=i*stride+j;
   const wave=.5+.5*Math.sin(angle+waves.bend[v]);
   const square=wave*wave,fold=square*square;
   const crease=1-.27*fold-.12*Math.max(0,cos[j]);
   wrinkle[v]=1-.089*fold+waves.across[v]+waves.along[v];
   uv.setXY(v,j/sides+drift,t*.15+.034*sin[j]);
   colors.setXYZ(v,dark*shade*crease,dark*shade*crease*crease,dark*shade*crease*.94);
   if(indices&&i&&j)indices.push(v-stride-1,v-stride,v-1,v-1,v-stride,v);
  }
 }
 const membrane=createMesentery(rings*stride,divisions,hand,phase,indices,uv,colors);
 const triangles=cached??new Uint16Array(indices!);
 if(!cached)topology.set(hand,triangles);
 geometry.setAttribute('position',position);geometry.setAttribute('normal',normal);
 geometry.setAttribute('uv',uv);geometry.setAttribute('color',colors);
 geometry.setIndex(new T.BufferAttribute(triangles.slice(),1));
 geometry.boundingSphere=new T.Sphere(new T.Vector3(),.49);
 const textures=surface??=tissueMaps();textures.users++;
 const mesh=new T.Mesh(geometry,textures.material);
 mesh.name='abdominal-folds';
 const axis=new T.Vector3(),across=new T.Vector3(),binormal=new T.Vector3(),delta=new T.Vector3();
 // Parallel transport of the cross-section prevents a texture seam from
 // rolling around a bend. Interpolate the simulated points in-place.
 function deform(up:T.Vector3,height:number,surfaceAt?:((x:number,y:number)=>number)){
  for(let i=0;i<rings;i++){
   const j=Math.min(last-1,Math.floor(i/divisions)),t=i/divisions-j,t2=t*t,t3=t2*t;
   const a=nodes[j],b=nodes[j+1];
   centers[i].copy(a.point).multiplyScalar(1-2.5*t2+1.5*t3)
    .addScaledVector(nodes[Math.max(0,j-1)].point,t2-.5*(t+t3))
    .addScaledVector(b.point,.5*t+2*t2-1.5*t3)
    .addScaledVector(nodes[Math.min(last,j+2)].point,.5*(t3-t2));
   const radius=lerp(a.radius,b.radius,t)*(.62+.38*lerp(a.open,b.open,t))*(1+.029*Math.cos(i*1.32+phase));
   radii[i]=radius;
   const depth=radius-height-up.dot(centers[i]);
   if(depth>0)centers[i].addScaledVector(up,depth);
  }
  across.set(0,1,0);
  for(let i=0;i<rings;i++){
   axis.subVectors(centers[Math.min(i+1,rings-1)],centers[Math.max(0,i-1)]).normalize();
   across.addScaledVector(axis,-axis.dot(across));
   if(across.lengthSq()<1e-8){
    if(Math.abs(axis.x)<.8)across.set(1,0,0).addScaledVector(axis,-axis.x);
    else across.set(0,1,0).addScaledVector(axis,-axis.y);
   }
   across.normalize();binormal.crossVectors(axis,across);
   const c=centers[i],radius=radii[i],width=aspect[i];
   const end=smoothstep(Math.min(i,rings-1-i),0,2.1*divisions);
   const touch=end*smoothstep(nodes[Math.round(i/divisions)].open,.44,.97);
   const taper=(radii[Math.max(0,i-1)]-radii[Math.min(rings-1,i+1)])/
    Math.max(.009,centers[Math.min(i+1,rings-1)].distanceTo(centers[Math.max(0,i-1)]));
   for(let j=0;j<=sides;j++){
    const v=i*stride+j;
    delta.copy(across).multiplyScalar(cos[j]*width).addScaledVector(binormal,sin[j]/width);
    delta.multiplyScalar(radius*wrinkle[v]).add(c);
    if(surfaceAt&&touch){
     // Compress the entire contact patch against irregular pockets,
     // including the outer edge across a change in garment slope.
     const gap=delta.z-surfaceAt(delta.x,delta.y);
     if(gap<.002)delta.z+=touch*(.002-gap)**2/(.006+Math.abs(gap));
    }
    const depth=height+up.dot(delta);
    if(depth<0)delta.addScaledVector(up,-depth);
    position.setXYZ(v,delta.x,delta.y,delta.z);
    delta.copy(across).multiplyScalar(cos[j]/width).addScaledVector(binormal,sin[j]*width)
     .addScaledVector(axis,taper).normalize();
    normal.setXYZ(v,delta.x,delta.y,delta.z);
   }
  }
  membrane(centers,nodes,position,normal,up,height,surfaceAt);
  position.needsUpdate=normal.needsUpdate=true;
 }
 function dispose(){
  geometry.dispose();
  if(--textures.users===0){
   textures.material.dispose();textures.map.dispose();textures.detail.dispose();surface=undefined;
  }
 }
 return {nodes,mesh,deform,dispose};
}

export function createAbdominalEffect(seed:number){
 let state=seed>>>0;
 const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 const hand=random()<.5?-1:1;
 const group=new T.Group(),tear=tornCloth(random,hand),tissue=softTissue(random,hand);
 const {nodes,mesh}=tissue;
 group.name='abdominal-effect';group.add(tear.mesh,mesh);
 tear.mesh.receiveShadow=mesh.receiveShadow=true;
 const previous=new T.Matrix4(),motion=new T.Matrix4(),up=new T.Vector3(),delta=new T.Vector3();
 let lastAge=-1,rest=0,floor=0,disposed=false;
 let profile:((x:number,y:number)=>number)|undefined,changed=false;
 function setSupport(next:(x:number,y:number)=>number){
  profile=next;tear.fit(next);changed=true;
 }
 function jacket(x:number,y:number){
  // The torn rim and belt support different portions of the fold.
  const rim=1-smoothstep(Math.hypot(x/.096,y/.069),.68,1.24);
  return profile!(x,y)+.014*rim;
 }
 function targets(age:number){
  const lying=smoothstep(up.z,.02,.93);
  for(let i=0;i<=last;i++){
   const n=nodes[i],p=n.rest;
   // The short upper fold emerges first. The longer, heavier loop arrives
   // later, then settles outward over the torso when the wearer falls.
   const delay=.04+.17*i/last+.055*(1-Math.cos(i*.4));
   const open=n.open=smoothstep(age-delay,0,.36);
   const outward=.029*Math.sin(open*Math.PI);
   const spread=1+(profile?.235:.61)*lying;
   const spill=lying*smoothstep(i,10,18)*(1-smoothstep(i,25,last));
   n.target.set(
    lerp(hand*(-.035+.06*i/last),p.x*spread+hand*(profile?.034:.067)*spill,open),
    lerp(.003,p.y*(1-.23*lying)+lying*.018*Math.sin(i*.39)+(profile?spill*.023*Math.cos(i*.48):0),open),
    lerp(-.036,p.z*(1-.35*lying),open)+outward
   );
   // In a supine pose the outer folds rest on the inner turns instead
   // of collapsing all the way down into the same plane as the fabric.
   const layered=.044*lying*smoothstep(p.z,.035,.108);
   // The side of the jacket curves away from the crown of the torso.
   // Keep the outside bend on the flank instead of on a flat plane.
   if(profile){
    const surface=jacket(n.target.x,n.target.y);
    n.target.z+=open*surface;
    n.support=surface;
   }else{
    const sag=lying*smoothstep(Math.abs(n.target.x),.108,.213)*.063;
    n.target.z-=sag;
    n.support=lerp(-.04,n.radius+.007+layered-sag,smoothstep(open,.36,.95));
   }
   if(i>0)n.length=n.target.distanceTo(nodes[i-1].target);
  }
 }
 function solve(h:number,height:number){
  const damping=Math.exp(-7.3*h);
  for(let i=1;i<last;i++){
   const n=nodes[i];
   n.prior.copy(n.point);
   delta.subVectors(n.target,n.point).multiplyScalar(370-258*n.open).addScaledVector(up,-6.1*n.open);
   n.velocity.addScaledVector(delta,h).multiplyScalar(damping);
   n.point.addScaledVector(n.velocity,h);
  }
  nodes[0].point.copy(nodes[0].target);nodes[last].point.copy(nodes[last].target);
  for(let pass=0;pass<4;pass++){
   for(let k=1;k<=last;k++){
    const i=pass%2?k:last+1-k,a=nodes[i-1],b=nodes[i];
    delta.subVectors(b.point,a.point);
    const error=(1-b.length/Math.max(1e-6,delta.length()))*(i===1||i===last?.91:.455);
    if(i>1)a.point.addScaledVector(delta,error);
    if(i<last)b.point.addScaledVector(delta,-error);
   }
   // Non-adjacent turns repel one another. Only the free portion can
   // touch the jacket, so the two ends disappear inside the opening.
   for(let i=1;i<last;i++){
    const a=nodes[i];
    if(pass<3&&a.open>.61)for(let j=i+3;j<last;j++){
     const b=nodes[j],r=(a.radius+b.radius)*Math.min(a.open,b.open);
     delta.subVectors(b.point,a.point);
     const d2=delta.lengthSq();
     if(d2>=r*r||d2<1e-10)continue;
     const push=.4*(r/Math.sqrt(d2)-1);
     a.point.addScaledVector(delta,-push);b.point.addScaledVector(delta,push);
    }
    if(a.point.lengthSq()>.27*.27)a.point.setLength(.27);
    if(profile){
     const contact=pass===0?a.support:jacket(a.point.x,a.point.y);
     a.point.z=Math.max(lerp(-.04,contact+a.radius*.98,smoothstep(a.open,.36,.95)),a.point.z);
    }else a.point.z=Math.max(a.support,a.point.z);
    const depth=a.radius-height-up.dot(a.point);
    if(depth>0)a.point.addScaledVector(up,depth);
   }
  }
  for(let i=1;i<last;i++){
   const n=nodes[i];
   n.velocity.subVectors(n.point,n.prior).multiplyScalar(1/h).clampLength(0,1.5);
  }
 }
 function update(age:number,dt:number,groundY:number){
  if(disposed)return;
  group.updateWorldMatrix(true,false);
  const world=group.matrixWorld,e=world.elements,height=e[13]-groundY;
  const scale=.18+.82*smoothstep(age,0,.14);
  tear.open(scale);
  const stationary=!changed&&previous.equals(world)&&floor===groundY;
  changed=false;
  const reset=lastAge<0||age<lastAge||age-lastAge>.25;
  if(!reset&&stationary&&age===lastAge)return;
  if(!reset&&stationary&&rest>.85&&age>2.2){lastAge=age;return;}
  floor=groundY;lastAge=age;
  const seconds=clamp(dt,0,.067);
  rest=stationary&&!reset&&age>1.3?rest+seconds:0;
  mesh.visible=age>.07;
  up.set(e[1],e[5],e[9]).normalize();
  targets(age);
  if(!stationary&&!reset)motion.copy(world).invert().multiply(previous);
  previous.copy(world);
  for(const n of nodes){
   if(reset){n.point.copy(n.target);n.velocity.setScalar(0);}
   else if(!stationary){
    // Keep inertia in world space while the anchor turns and translates.
    delta.copy(n.point).applyMatrix4(motion).sub(n.point).clampLength(0,.045);
    n.point.add(delta);
   }
  }
  // A late snapshot or a frozen replay can first reveal the body well
  // after landing. Relax the same constraints before showing that pose.
  const settle=reset&&profile&&age>.72?.21:seconds;
  const steps=Math.max(1,Math.ceil(settle*100));
  for(let i=0;i<steps;i++)solve(Math.max(settle/steps,.001),height);
  if(mesh.visible)tissue.deform(up,height,profile);
 }
 function dispose(){
  if(disposed)return;
  disposed=true;group.removeFromParent();
  tear.dispose();tissue.dispose();group.clear();
 }
 return {group,update,dispose,setSupport};
}
