import * as T from 'three';
import type {Player} from '../shared/game';
import type {GaitSample} from './strideMotion';
import {MillBone} from './millBone';

// The jacket is cut 18 cm below the belt. Drive its existing skin with two
// rows of free joints and a pinned waistband. Rendering, shadows, detached
// limbs and hit poses all use the same deformation and the same skeleton.
const panels=16,belt=.963,hem=.779,rowHeight=(belt-hem)/2;
const stepAngle=2*Math.PI/panels;
const {clamp,smoothstep}=T.MathUtils;

// A wool twill with crossing yarns below the resolution of the original
// colour/normal pair. Integrate the fibres out as the pixel footprint grows.
export function jacketMaterial(map:T.Texture,normalMap:T.Texture){
 const material=new T.MeshPhysicalMaterial({
  map,normalMap,vertexColors:true,roughness:.84,sheen:.36,
  sheenColor:new T.Color('#bdaea0'),sheenRoughness:.83,
 });
 material.customProgramCacheKey=()=>'foundry-twill';
 material.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`
   #include <normal_fragment_maps>
   #ifdef USE_NORMALMAP_TANGENTSPACE
    vec2 weave=vNormalMapUv*vec2(1600.,1856.);
    vec2 span=fwidth(weave);
    float thread=1.-smoothstep(.19,.51,max(span.x,span.y));
    if(thread>0.){
     vec2 phase=weave*6.2831853;
     float over=.5+.5*sin(.33333*(phase.x-phase.y));
     vec2 weight=vec2(over,1.-over);
     float rib=dot(weight,cos(phase));
     diffuseColor.rgb*=1.+thread*.14*rib;
     roughnessFactor=clamp(roughnessFactor-.055*thread*rib,.45,1.);
     normal=normalize(normal+tbn*vec3(sin(phase)*weight*.17*thread,0.));
    }
   #endif
  `);
 };
 return material;
}

// Split long edges below the pockets once, before cutting the hem and
// computing skin weights. Adjacent triangles share the same midpoint.
// The decision uses only rest positions so duplicated UV seams stay shut.
function refineHem(geometry:T.BufferGeometry){
 const pos=geometry.getAttribute('position'),index=geometry.index;
 if(!index)return;
 const edges=new Map<number,number>(),ends:number[]=[],triangles:number[]=[];
 function midpoint(a:number,b:number){
  if(Math.max(pos.getY(a),pos.getY(b))>.9)return -1;
  const dx=pos.getX(a)-pos.getX(b),dy=pos.getY(a)-pos.getY(b),dz=pos.getZ(a)-pos.getZ(b);
  if(dx*dx+dy*dy+dz*dz<.024**2)return -1;
  const key=Math.min(a,b)*pos.count+Math.max(a,b);
  let m=edges.get(key);
  if(m===undefined){
   m=pos.count+ends.length/2;edges.set(key,m);ends.push(a,b);
  }
  return m;
 }
 function split(a:number,b:number,c:number,ab:number,bc:number){
  triangles.push(a,ab,c);
  if(bc<0)triangles.push(ab,b,c);
  else triangles.push(ab,b,bc,ab,bc,c);
 }
 for(let i=0;i<index.count;i+=3){
  const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
  const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);
  if(ab>=0&&bc>=0&&ca>=0)triangles.push(a,ab,ca,ab,b,bc,ca,bc,c,ab,bc,ca);
  else if(ab>=0&&ca<0)split(a,b,c,ab,bc);
  else if(bc>=0&&ab<0)split(b,c,a,bc,ca);
  else if(ca>=0&&bc<0)split(c,a,b,ca,ab);
  else triangles.push(a,b,c);
 }
 if(!ends.length)return;
 const count=pos.count+ends.length/2;
 for(const name of ['position','normal','uv','skinIndex','skinWeight']){
  const source=geometry.getAttribute(name),size=source.itemSize;
  const array=name==='skinIndex'?new Uint16Array(count*size):new Float32Array(count*size);
  array.set(source.array);
  // bindHem replaces all four influences on the new hem vertices.
  if(name!=='skinIndex'&&name!=='skinWeight'){
   for(let j=0;j<ends.length;j+=2)for(let k=0;k<size;k++){
    array[(pos.count+j/2)*size+k]=.5*(array[ends[j]*size+k]+array[ends[j+1]*size+k]);
   }
  }
  geometry.setAttribute(name,new T.BufferAttribute(array,size));
 }
 geometry.setIndex(triangles);
}

// Two curved fold lines per panel, in bind-space metres. The linear part
// of the blended skin transform shortens as a joint bends. Use that
// compression to deepen the valleys on the inside of the elbow or knee.
export function tailorWorkwear(geometry:T.BufferGeometry,material:T.MeshStandardMaterial,jacket:boolean,variant:number){
 if(jacket)refineHem(geometry);
 const pos=geometry.getAttribute('position'),creases=new Float32Array(pos.count*4);
 const hemUV=jacket?new Int16Array(pos.count*2):undefined;
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),ax=Math.abs(x),y=pos.getY(i),z=pos.getZ(i);
  const offset=(variant-1)*.006+Math.sign(x)*.003;
  const panel=(a:number,b:number,weight:number,compression:number)=>{
   creases.set([a,b,weight,compression],i*4);
  };
  if(!jacket){
   const side=ax-.155;
   const back=smoothstep(z,-.103,.026);
   const knee=y-.504+offset;
   const mask=smoothstep(y,.336,.41)*(1-smoothstep(y,.61,.697));
   panel(knee+.024+.39*side-.2*z,knee-.033-.26*side+.33*z,mask*(.3+.38*back),mask*back);
  }else if(ax>.254){
   const inside=1-smoothstep(z,-.09,.025);
   const elbow=.62*(ax-.362)-.63*(y-1.23)-.46*(z+.02)+offset;
   const mask=smoothstep(ax,.26,.33)*(1-smoothstep(ax,.455,.51));
   panel(elbow-.015+.43*(z+.043),elbow-.079-.26*(z+.043),mask*(.25+.32*inside),mask*inside);
  }else if(y<.975&&hemUV){
   const edge=1-smoothstep(y,.785,.948);
   const back=smoothstep(z,.04,.16);
   // Round the corners of the fronts over the thighs and retain the
   // length at the side seams. The back has a shorter centre vent.
   const vent=1-smoothstep(ax,.002,.058);
   const flute=Math.sin(47*x+5*y+variant)*.005+Math.sin(81*x-9*y)*.002;
   const front=smoothstep(-z,.048,.161);
   const seat=1-smoothstep(ax,.059,.19);
   // The lap needs less length than the outside of the thigh. Ease the
   // difference into a curved side seam, not a sharp corner over the knee.
   const wrap=smoothstep(ax,.151,.208)*smoothstep(z,-.145,-.079)*(1-smoothstep(z,-.02,.08));
   const lift=edge*((.009*vent+.046*seat)*back+(.043+.006*vent)*front-.029*wrap);
   // Gather a little slack on the outside of the pocket. The high
   // points sit outside the thigh and follow its bend through skinning.
   const side=smoothstep(ax,.095,.193);
   const pinch=z+.086+.55*(y-.806)+offset;
   const gather=side*edge*(.008*Math.exp(-((pinch/.026)**2))-.004*Math.exp(-(((pinch-.044)/.025)**2)));
   const overlap=smoothstep(ax,.017,.068)*(1-smoothstep(ax,.096,.156));
   const pleat=back*edge*overlap*(.158-z)*.6;
   // Ease two unequal pleats out of the side pocket. Material gathers
   // across the bias, leaving a soft, uneven return at the free edge.
   const bias=z-.47*(y-.79)+offset;
   const relief=side*edge*(1-smoothstep(-z,.096,.137));
   const pinchFront=Math.exp(-(((bias+.043)/.021)**2));
   const pinchBack=Math.exp(-(((bias-.058)/.029)**2));
   const fold=relief*(.004*Math.sin(bias*83)+.012*pinchFront+.009*pinchBack);
   const fall=relief*(.019*pinchFront+.013*pinchBack-.016-.005*Math.cos(bias*59));
   // Taper the outer corners into the lap over the last 6 cm. Leave
   // the overlap at the centre and the fullness at the seat untouched.
   const rim=(1-smoothstep(y,.778,.840))*smoothstep(-z,.034,.108)*smoothstep(ax,.094,.183);
   pos.setXYZ(i,x*(1-.027*edge)+Math.sign(x)*(gather+.017*edge*wrap+fold-.004*rim),y+lift+fall,
    z+edge*back*(flute-.037)+pleat+.001*rim);
   // Keep the turned hem parallel to the original cut. Store
   // distance in 1/100 mm and stitch phase in 1/32 radians.
   hemUV[2*i]=Math.round((1-y)*1e5);
   hemUV[2*i+1]=Math.round(Math.atan2(x,-z)*285*32);
   // Follow the bias from the pocket to the side seam. In particular
   // keep the valleys on the panel as it turns onto the thigh.
   const tuck=y-.856+.27*(ax-.14)-.30*z+offset;
   const dart=y-.918-.23*(ax-.14)-.42*z-.6*offset;
   panel(T.MathUtils.lerp(ax-.087+.24*(y-.88),dart,side),T.MathUtils.lerp(ax-.146-.29*(y-.88),tuck,side),
    .53*edge+.23*side,.61*edge+.48*side);
  }else{
   const body=(1-smoothstep(ax,.196,.25))*smoothstep(y,1.08,1.15)*(1-smoothstep(y,1.29,1.38));
   panel(y-1.125-.26*ax+offset,y-1.196+.18*ax-.1*z,.5*body,.67*body);
  }
 }
 geometry.setAttribute('folds',new T.BufferAttribute(creases,4));
 if(hemUV)geometry.setAttribute('hemUV',new T.BufferAttribute(hemUV,2));
 shadeWorkwear(material,jacket);
}

// Each wearer owns a material even when the tailored vertex data is shared.
export function shadeWorkwear(material:T.MeshStandardMaterial,jacket:boolean){
 const base=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.customProgramCacheKey=()=>key+(jacket?'-jacket-hem':'-workwear-folds');
 material.onBeforeCompile=function(shader,renderer){
  base.call(this,shader,renderer);
  if(jacket){
   // Use bind coordinates so the turned edge and stitch pitch move
   // with the cloth. Fade the stitches before they become subpixel.
   shader.vertexShader='attribute vec2 hemUV; varying vec3 vHem;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    float lap=1.-smoothstep(325.,455.,abs(hemUV.y/32.));
    vHem=vec3(.211+.006*lap-hemUV.x*.00001,hemUV.y/32.,0.);
    #ifdef USE_SKINNING
     // Both the outward and forward turn compress the side panel.
     vHem.z=smoothstep(.13,.68,length(skinMatrix[1].xz))*(1.-smoothstep(.085,.17,vHem.x));
    #endif
   `);
   shader.fragmentShader='varying vec3 vHem;\n'+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
    #include <normal_fragment_maps>
    float edge=vHem.x/mix(.0011,.0018,smoothstep(325.,455.,abs(vHem.y)));
    float seam=exp2(-edge*edge)*(1.-smoothstep(.65,2.4,fwidth(edge)));
    float stitch=smoothstep(-.65,.25,cos(vHem.y))*(1.-smoothstep(1.6,3.8,fwidth(vHem.y)));
    diffuseColor.rgb*=1.-.15*(1.-smoothstep(-.01,0.,vHem.x))-.35*seam;
    diffuseColor.rgb+=vec3(.076,.058,.041)*stitch*seam;
   `);
  }
  shader.vertexShader='attribute vec4 folds; varying vec3 vFold;\n'+shader.vertexShader.replace(
   '#include <skinnormal_vertex>',`#include <skinnormal_vertex>
    vFold=folds.xyz;
    #ifdef USE_SKINNING
     vec3 axis=skinMatrix[1].xyz;
     float pressure=clamp(1.-dot(axis,axis),0.,1.);
     vFold.z+=folds.w*pressure;
    #endif`);
  shader.fragmentShader='varying vec3 vFold;\n'+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
   #include <normal_fragment_maps>
   vec2 lineWidth=vec2(.009,.013);
   vec2 d=vFold.xy/lineWidth;
   vec2 trough=exp2(-d*d)*(1.-smoothstep(vec2(.6),vec2(2.),fwidth(d)));
   float valley=dot(trough,vec2(1.,.72))*vFold.z;
   ${jacket?`
   // Follow the side panel from the lap to the vent. The cloth bunches
   // beneath the pocket as the knee rises and pulls the front forward.
   float crosswise=(abs(vHem.y)-448.)*.00068;
   vec3 drag=crosswise+vec3(.78,.32,-.49)*vHem.x+vec3(.08,-.006,-.104);
   drag+=.009*sin(vHem.x*43.+sign(vHem.y)+vec3(0.,2.,.8));
   vec3 ridge=drag/vec3(.014,.019,.012);
   vec3 contact=exp2(-ridge*ridge)*(1.-smoothstep(vec3(.6),vec3(2.),fwidth(ridge)));
   valley+=vHem.z*dot(contact,vec3(1.7,1.42,1.28));
   // A diagonal tuck runs from the pocket to the thin turned edge.
   // Let the crease open out before it reaches the stitches.
   float lap=1.-smoothstep(.043,.092,abs(crosswise+.099));
   float tuck=(vHem.x-.036-.32*(crosswise+.102)-.006*sin(crosswise*60.))/.009;
   valley+=1.38*lap*vHem.z*exp2(-tuck*tuck)*(1.-smoothstep(.6,2.,fwidth(tuck)));
   // The blended bone normals alone stay upright along the tight
   // turn below the belt. Bring them towards the deformed cloth.
   vec3 clothNormal=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
   normal=normalize(mix(normal,clothNormal,.16*vHem.z));
   `:''}
   // Surface gradient in metres. Avoid a change in relief at UV seams.
   vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
   vec3 u=cross(dy,normal),v=cross(normal,dx);
   float det=dot(dx,u);
   vec3 grad=dFdx(valley)*u+dFdy(valley)*v;
   normal=normalize(normal+grad*(.0032*sign(det)/max(abs(det),1.e-10)));
   diffuseColor.rgb*=1.-.205*valley;
   roughnessFactor=min(1.,roughnessFactor+.065*valley);
  `);
 };
}

function particle(row:number,index:number,origin:T.Vector3){
 const a=stepAngle*index;
 // Surplus depth in the front panels turns upwards as the hem folds
 // over a thigh. Ease it into the side seam, leaving the lap supported.
 const side=smoothstep(Math.abs(Math.sin(a)),.59,.995)*(row===2?1:.6);
 const lateral=smoothstep(Math.abs(Math.sin(a)),.32,.98)*smoothstep(Math.cos(a),0,.35);
 const tuck=(row===2?.26:.61)*lateral+.62*Math.max(0,-Math.cos(a));
 const home=new T.Vector3((.183+row*.012)*Math.sin(a),belt-row*rowHeight,
  -(.141+.011*row)*Math.cos(a)-.013+row*.008).sub(origin);
 const bone=new MillBone();
 bone.name='jacket-'+row+'-'+index;
 bone.position.copy(home);
 return {home,bone,tuck,side,pinned:row===0,point:home.clone(),start:home.clone(),velocity:new T.Vector3(),
  outward:new T.Vector3(Math.sin(a),0,-Math.cos(a)),allowance:.025+.045*Math.max(0,-Math.cos(a)),
  seamLimit:0,widthLimit:0,widthLimitSq:0,correction:new T.Vector3(),
  axis:new T.Vector3(),world:new T.Vector3(),speed:new T.Vector3(),inertia:new T.Vector3()};
}
type Particle=ReturnType<typeof particle>;

function bindHem(geometry:T.BufferGeometry,offset:number,anchor:number){
 const pos=geometry.getAttribute('position'),indices=geometry.getAttribute('skinIndex'),weights=geometry.getAttribute('skinWeight');
 for(let i=0;i<pos.count;i++){
  const y=pos.getY(i);
  if(y>=belt+.023)continue;
  if(y>belt){
   // The seam fades into the original three dominant belt influences.
   const t=smoothstep(y,belt,belt+.023);
   const scale=t/(weights.getX(i)+weights.getY(i)+weights.getZ(i));
   indices.setW(i,anchor);
   weights.setXYZW(i,weights.getX(i)*scale,weights.getY(i)*scale,weights.getZ(i)*scale,1-t);
   continue;
  }
  const v=clamp((belt-y)/rowHeight,0,2);
  const x=pos.getX(i)/(.183+.012*v),z=(pos.getZ(i)+.013-.008*v)/(.141+.011*v);
  const u=(Math.atan2(x,-z)/stepAngle+panels)%panels;
  const j=Math.floor(u),next=(j+1)%panels,f=u-j;
  if(v<1){
   indices.setXYZW(i,anchor,offset+j,offset+next,0);
   weights.setXYZW(i,1-v,v*(1-f),v*f,0);
  }else{
   indices.setXYZW(i,offset+j,offset+next,offset+panels+j,offset+panels+next);
   weights.setXYZW(i,(2-v)*(1-f),(2-v)*f,(v-1)*(1-f),(v-1)*f);
  }
 }
}

function constrainSeam(panel:Particle,above:T.Vector3){
 const {point,seamLimit}=panel;
 const x=point.x-above.x,y=point.y-above.y,z=point.z-above.z,d2=x*x+y*y+z*z;
 if(d2>seamLimit*seamLimit){
  const scale=seamLimit/Math.sqrt(d2);
  point.set(above.x+x*scale,above.y+y*scale,above.z+z*scale);
 }
}

// All distances and velocities below are in metres and seconds in the waist
// frame. Transform the thigh segments into that frame once per pose.
function thigh(hip:T.Bone,knee:T.Bone){
 const top=new T.Vector3(),axis=new T.Vector3();
 const before=new T.Vector3(),after=new T.Vector3(),front=new T.Vector3();
 let inverseLength=0,minX=0,maxX=0;
 return {
  update(inverse:T.Matrix4,reset:boolean){
   knee.updateWorldMatrix(true,false);
   top.setFromMatrixPosition(hip.matrixWorld).applyMatrix4(inverse);
   before.copy(after);
   after.setFromMatrixPosition(knee.matrixWorld).applyMatrix4(inverse).sub(top);
   if(reset)before.copy(after);
  },
  lower(){before.set(after.x,-Math.hypot(after.y,after.z),0);},
  move(t:number,gravity:T.Vector3){
   axis.lerpVectors(before,after,t);
   if(t<1)axis.setLength(after.length());
   front.set(0,-axis.z,axis.y).normalize();
   inverseLength=1/Math.max(.0001,axis.lengthSq());
   // The capsule query clamps t to [0,.68]. Reject only cloth strictly
   // outside the swept segment plus the largest radius (.11456 m).
   minX=top.x+Math.min(0,axis.x*.68)-.115;
   maxX=top.x+Math.max(0,axis.x*.68)+.115;
   // Measure the rise against gravity, independently of the pelvis
   // turning and leaning into the aiming pose in the first few frames.
   const elevation=-axis.dot(gravity)*Math.sqrt(inverseLength)/9.81;
   return smoothstep(elevation,-.361,-.053);
  },
  project(panel:Particle){
   const point=panel.point;
   if(point.x<minX||point.x>maxX)return;
   let x=point.x-top.x,y=point.y-top.y,z=point.z-top.z;
   const t=clamp((x*axis.x+y*axis.y+z*axis.z)*inverseLength,0,.68);
   x-=axis.x*t;y-=axis.y*t;z-=axis.z*t;
   const r=.103+.017*t,d2=x*x+y*y+z*z;
   if(d2>=r*r)return;
   // A knee can rise through the old panel within one frame. On the front
   // of the jacket resolve towards the top of the thigh in that case,
   // otherwise a nearest-surface projection can trap the hem underneath it.
   const signed=front.y*y+front.z*z;
   if(panel.outward.z<-.35&&front.y>.45&&signed<.052){
    const height=Math.sqrt(Math.max(0,r*r-d2+signed*signed));
    point.addScaledVector(front,height-signed);
   }else if(d2>1e-10){
    const scale=r/Math.sqrt(d2)-1;
    point.x+=x*scale;point.y+=y*scale;point.z+=z*scale;
   }
  },
 };
}

export function foundryDrape(rig:T.Bone[]){
 const waist=rig.find(b=>b.name==='spine05')!;
 const origin=waist.getWorldPosition(new T.Vector3());
 const legs=['L','R'].map(side=>thigh(rig.find(b=>b.name==='upperleg01.'+side)!,rig.find(b=>b.name==='lowerleg01.'+side)!));
 const points=Array.from({length:3*panels},(_,i)=>particle(Math.floor(i/panels),i%panels,origin));
 const free=points.slice(panels);
 const constraints:{a:T.Vector3;b:T.Vector3;pinned:boolean;length:number;strength:number;ease:number}[]=[];
 const link=(a:Particle,b:Particle,strength:number,ease=0)=>{
  constraints.push({a:a.point,b:b.point,pinned:a.pinned,length:a.home.distanceTo(b.home),strength:a.pinned?strength:strength*.5,ease});
 };
 const edges:{p:Particle;next:Particle}[]=[];
 for(let i=panels;i<points.length;i++){
  const above=points[i-panels],here=points[i],next=i%panels===panels-1?i-panels+1:i+1;
  waist.add(here.bone);
  here.seamLimit=here.home.distanceTo(above.home)*1.049;
  const width=here.home.distanceTo(points[next].home);
  here.widthLimit=width*1.03;
  here.widthLimitSq=width*width*1.08;
  edges.push({p:here,next:points[next]});
  here.axis.subVectors(here.home,above.home).normalize();
  link(above,here,.93);                 // warp
  link(here,points[next],.68);         // weft
  const bias=i>=2*panels?.39*here.side:0;
  link(above,points[next],.19,bias);   // diagonal shear
  link(points[next-panels],here,.19,bias);
  if(i>=2*panels)link(points[i-2*panels],here,.16,.49);
 }
 waist.updateWorldMatrix(true,true);
 const bones=free.map(p=>p.bone);
 const inverse=new T.Matrix4(),rotation=new T.Matrix3(),delta=new T.Vector3(),speed=new T.Vector3();
 const gravity=new T.Vector3(),waistWorld=new T.Vector3(),last=new T.Vector3();
 let life=-1,lastTime=-Infinity,active=false,haveVelocity=false;
 function reset(){
  for(const p of free){
   p.point.copy(p.home);p.velocity.setScalar(0);p.speed.setScalar(0);
   p.world.copy(p.home).applyMatrix4(waist.matrixWorld);
   p.bone.position.copy(p.home);p.bone.quaternion.identity();p.bone.scale.z=1;
  }
  haveVelocity=false;
 }
 function constrainStitches(squat:number){
  // Keep the 144 sequential constraints in stitch order. Work directly
  // on their endpoints rather than copying each difference via a Vector3.
  for(let i=0;i<constraints.length;i++){
   const {a,b,pinned,length,strength,ease}=constraints[i];
   const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z;
   // A diagonal can buckle under compression. Keep the seam taut when
   // stretched, but let the two rows bend independently over a thigh.
   const strain=1-length/Math.max(1e-6,Math.sqrt(x*x+y*y+z*z));
   const correction=strain*strength;
   // Only the flexible diagonals and long ties change on compression.
   // Avoid the changing sign test for all other stitches.
   const error=squat&&ease&&strain<0?correction*(1-squat*ease):correction;
   const dx=x*error,dy=y*error,dz=z*error;
   if(!pinned){a.x+=dx;a.y+=dy;a.z+=dz;}
   b.x-=dx;b.y-=dy;b.z-=dz;
  }
 }
 function fitBody(checkLegs:boolean,squat:number,left:number,right:number){
  for(let i=0;i<free.length;i++){
   const p=free[i],above=points[i].point;
   if(checkLegs){legs[0].project(p);legs[1].project(p);}
   // Keep the outside of the coat around the pelvis and prevent a raised
   // knee forcing a panel inside out or stretching its vertical seam.
   const {home,point,outward,allowance}=p;
   const inset=(home.x-point.x)*outward.x+(home.z-point.z)*outward.z;
   const room=allowance-.012*squat*Math.max(0,outward.z);
   if(inset>room)point.addScaledVector(outward,inset-room);
   // Limit in the gravity frame. The belt frame can tilt by more than
   // twenty degrees when the thigh rises at take-off.
   const climb=-delta.subVectors(point,above).dot(gravity)/9.81;
   // A folded thigh can rise above the belt. Let the front panels ride
   // onto the lap instead of clamping them below the trouser surface.
   const support=squat?T.MathUtils.lerp(left,right,smoothstep(home.x,-.094,.094)):0;
   const limit=.006+.043*squat*support*smoothstep(-outward.z,0,.49);
   if(climb>limit)point.addScaledVector(gravity,(climb-limit)/9.81);
   constrainSeam(p,above);
  }
 }
 function relaxEdges(){
  // Relax both edges of each panel simultaneously, including the wrap
  // from the last panel to the first, especially on a deep crouch.
  let stretched=false;
  for(let i=0;i<edges.length;i++){
   const {p,next}=edges[i];
   const x=next.point.x-p.point.x,y=next.point.y-p.point.y,z=next.point.z-p.point.z;
   const lengthSq=x*x+y*y+z*z;
   if(lengthSq>p.widthLimitSq){
    stretched=true;
    const correction=(1-p.widthLimit/Math.sqrt(lengthSq))*.44;
    delta.set(x,y,z);
    p.correction.addScaledVector(delta,correction);
    next.correction.addScaledVector(delta,-correction);
   }
  }
  // All corrections are zero. Further Jacobi passes have the same input.
  if(!stretched)return false;
  for(let i=0;i<free.length;i++){
   const {point,correction}=free[i];
   point.add(correction);correction.setScalar(0);
  }
  return true;
 }
 const neutral=new T.Quaternion();
 function animate(player:Player,time:number,elapsed:number,distance:number,gait?:GaitSample,release=1){
  if(active&&release<1){
   for(const p of free){
    p.bone.position.lerp(p.home,release);
    p.bone.quaternion.slerp(neutral,release);
    p.bone.scale.z+=(1-p.bone.scale.z)*release;
   }
   return;
  }
  if(distance>=22||!player.hp&&!player.downedUntil){
   if(active)reset();
   active=false;return;
  }
  waist.updateWorldMatrix(true,false);
  waistWorld.setFromMatrixPosition(waist.matrixWorld);
  const dt=clamp(elapsed,.001,.1);
  const squat=smoothstep(gait?.bend??Number(player.crouching),.35,.96);
  if(!active||life!==player.life||time<=lastTime||time-lastTime>150||last.distanceTo(waistWorld)>dt*13+.1){
   reset();active=true;
  }
  life=player.life;lastTime=time;last.copy(waistWorld);
  inverse.copy(waist.matrixWorld).invert();rotation.setFromMatrix4(inverse);
  const settle=!haveVelocity&&squat>.5;
  for(const leg of legs)leg.update(inverse,!haveVelocity);
  // Even just below hip height a knee can be above the loose hem.
  // Preserve the stance width as both thighs lift the cloth.
  if(settle)for(const leg of legs)leg.lower();
  gravity.set(0,-9.81,0).applyMatrix3(rotation);
  // Finite differences of each rest point include the tangential acceleration
  // on a turn. Inertia opposes the change of velocity, not the velocity itself.
  for(const p of free){
   delta.copy(p.home).applyMatrix4(waist.matrixWorld);
   speed.subVectors(delta,p.world).multiplyScalar(1/dt);
   if(haveVelocity)p.inertia.subVectors(p.speed,speed).multiplyScalar(1/dt).applyMatrix3(rotation).clampLength(0,32);
   else p.inertia.setScalar(0);
   p.world.copy(delta);p.speed.copy(speed);
  }
  // A character can first enter view already crouched. Settle the
  // hanging panels against the bent legs before showing that pose.
  // No elapsed gameplay time or full-body animation is advanced here.
  haveVelocity=true;
  const duration=settle?26/90:dt;
  const steps=Math.ceil(duration*90),h=duration/steps,drag=Math.exp(-10*h);
  let left=0,right=0;
  for(let n=0;n<steps;n++){
   const phase=settle?Math.min(1,(n+1)/12):(n+1)/steps;
   left=legs[0].move(phase,gravity);right=legs[1].move(phase,gravity);
   for(const p of free){
    p.start.copy(p.point);
    const loose=squat*p.side;
    delta.subVectors(p.home,p.point).multiplyScalar(185-86*loose).add(gravity).addScaledVector(p.inertia,.47+.29*loose);
    // Let the raised thigh carry the outer seam forwards. Apply the
    // force before solving the stitches so the adjacent panels follow.
    delta.z-=loose*8;
    delta.y+=loose*2;
    delta.x+=loose*5*p.outward.x;
    p.velocity.addScaledVector(delta,h).multiplyScalar(drag);
    p.point.addScaledVector(p.velocity,h);
   }
   for(let iteration=0;iteration<5;iteration++){
    constrainStitches(squat);
    fitBody(iteration<3,squat,left,right);
   }
   // Weight transfers across both raised thighs need extra shear passes
   // at the side seams. The solver exits once the panels stop stretching.
   const passes=squat>0?6:4;
   for(let iteration=0;iteration<passes;iteration++)if(!relaxEdges())break;
   for(let i=0;i<free.length;i++)constrainSeam(free[i],points[i].point);
   for(const p of free){
    if(settle&&n===steps-1)p.velocity.setScalar(0);
    else p.velocity.subVectors(p.point,p.start).multiplyScalar(1/h).clampLength(0,2.4);
   }
  }
  const blend=1-smoothstep(distance,14,22);
  for(let i=0;i<free.length;i++){
   const p=free[i];
   p.bone.position.lerpVectors(p.home,p.point,blend);
   p.bone.scale.z=1-squat*blend*p.tuck;
   // The front plackets overlap and extend beyond the simulated ring.
   // Let that surplus hang toward the lower knee instead of bridging
   // the two legs. Do not feed the visual offset back into seam velocity.
   if(squat&&p.outward.z<0){
    const side=smoothstep(Math.abs(p.home.x),.018,.107);
    const slack=Math.max(0,p.home.x>0?left-right:right-left);
    const drop=(i>=panels?.012:.004)*side*slack*squat*blend;
    p.bone.position.addScaledVector(gravity,drop*(-p.outward.z)/9.81);
   }
   delta.subVectors(p.bone.position,points[i].bone.position).normalize();
   p.bone.quaternion.setFromUnitVectors(p.axis,delta);
  }
 }
 return {bones,bind:(geometry:T.BufferGeometry)=>bindHem(geometry,rig.length,rig.indexOf(waist)),animate};
}
