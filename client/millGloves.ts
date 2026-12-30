import * as T from 'three';

type Joint={name:string;head:number[];tail:number[]};
const {smoothstep,clamp}=T.MathUtils;
const bump=(x:number,width:number)=>Math.exp(-((x/width)**2));

// Separate UV islands share the same skin, but indexed normal generation
// only sees triangles on one side of each island. Join their shading in
// the bind pose, keeping the original UVs and articulated weights.
export function joinGloveNormals(geometry:T.BufferGeometry){
 const {position,normal,portrait,roots}=geometry.attributes;
 const first=new Map<string,number>(),seams=new Map<number,number[]>();
 for(let i=0;i<position.count;i++){
  if(portrait.getX(i)>-.5||roots.getZ(i)<-15)continue;
  const key=position.getX(i)+','+position.getY(i)+','+position.getZ(i);
  const base=first.get(key);
  if(base===undefined){first.set(key,i);continue;}
  const ids=seams.get(base);
  if(ids)ids.push(i);else seams.set(base,[base,i]);
 }
 const sum=new T.Vector3(),v=new T.Vector3();
 for(const ids of seams.values()){
  sum.setScalar(0);
  for(const i of ids)sum.add(v.fromBufferAttribute(normal,i));
  if(sum.lengthSq()<1e-8)continue;
  sum.normalize();
  for(const i of ids)normal.setXYZ(i,sum.x,sum.y,sum.z);
 }
}

// The imported arm has three-way twist weights painted across both the
// glove and its knuckles. Under pronation some adjacent triangles turn
// inside out. Blend only neighbouring joints, measured along the forearm.
// The digit weights and the UV seam duplicates must stay in agreement.
function wristWeights(geometry:T.BufferGeometry,bones:Joint[],side:string,workwear:boolean){
 const proximal=bones.findIndex(b=>b.name==='lowerarm01.'+side);
 const distal=bones.findIndex(b=>b.name==='lowerarm02.'+side);
 const wrist=bones.findIndex(b=>b.name==='wrist.'+side);
 if(proximal<0||distal<0||wrist<0)return;
 const origin=new T.Vector3().fromArray(bones[wrist].head);
 const axis=origin.clone().sub(new T.Vector3().fromArray(bones[proximal].head)).normalize();
 const index=geometry.getAttribute('skinIndex'),weights=geometry.getAttribute('skinWeight');
 const lateral=new T.Vector3(0,1,0).cross(axis).normalize();
 const radial=new T.Vector3(),centre=axis.clone().cross(lateral).multiplyScalar(.023)
  .addScaledVector(lateral,side==='R'?-.016:.016);
 return (i:number,p:T.Vector3,lining:boolean)=>{
  let d=p.dot(axis)-origin.dot(axis);
  if(d<(lining&&workwear?-.255:-.15)||d>.113)return;
  // The last cuff ring runs up to 57 mm beyond the first palm ring.
  // Recenter the entire cuff and bring the lip back just inside the
  // wrist. A monotonic axial map keeps the seam closed under pronation.
  if(lining){
   const mix=smoothstep(d,-.139,-.043);
   radial.copy(p).sub(origin).addScaledVector(axis,-d).sub(centre);
   const inset=.34*Math.max(0,d+.10);
   const roll=.082*bump(d-.013,.012)-.08*smoothstep(d,.019,.048);
   p.addScaledVector(centre,-mix).addScaledVector(radial,roll).addScaledVector(axis,-inset);
   d-=inset;
   // Keep the undersleeve inside the jacket even when the lower arm
   // rolls under a two-handed grip. Leave the actual hand untouched.
   if(workwear){
    const tuck=.20*smoothstep(d,-.255,-.214)*(1-smoothstep(d,-.077,-.029));
    radial.copy(p).sub(origin).addScaledVector(axis,-d);
    p.addScaledVector(radial,-tuck);
   }
   geometry.getAttribute('position').setXYZ(i,p.x,p.y,p.z);
  }
  if(d<-.15)return;
  let total=0,first=-1,second=-1;
  for(let k=0;k<4;k++){
   const j=index.getComponent(i,k),w=weights.getComponent(i,k);
   if(w>0&&j!==proximal&&j!==distal&&j!==wrist)continue;
   if(first<0)first=k;
   else if(second<0)second=k;
   else weights.setComponent(i,k,0);
   total+=w;
  }
  if(!total||second<0)return;
  const joint=workwear?-.081:-.066,hand=d>=joint;
  const mix=hand?smoothstep(d,joint,workwear?.045:.036):smoothstep(d,workwear?-.147:-.144,joint);
  const a=hand?distal:proximal,b=hand?wrist:distal;
  index.setComponent(i,first,mix>.5?b:a);
  index.setComponent(i,second,mix>.5?a:b);
  weights.setComponent(i,first,total*Math.max(mix,1-mix));
  weights.setComponent(i,second,total*Math.min(mix,1-mix));
 };
}

// The outer coat had a bell-shaped opening as wide as the palm. Bring
// its double lip back to the wrist. Retain the thickness, lining and
// original UVs, then bind both layers with the glove's twist profile.
export function fitWorkCuffs(geometry:T.BufferGeometry,bones:Joint[]){
 const {position,normal,color,hemUV,folds}=geometry.attributes;
 const v=new T.Vector3(),radial=new T.Vector3(),n=new T.Vector3();
 for(const side of ['L','R']){
  const fit=wristWeights(geometry,bones,side,true);
  if(!fit)continue;
  const wrist=new T.Vector3().fromArray(bones.find(b=>b.name==='wrist.'+side)!.head);
  const axis=wrist.clone().sub(new T.Vector3().fromArray(bones.find(b=>b.name==='lowerarm01.'+side)!.head)).normalize();
  const across=new T.Vector3(0,1,0).cross(axis).normalize(),up=axis.clone().cross(across);
  for(let i=0;i<position.count;i++){
   if(Math.abs(position.getX(i)-wrist.x)>.17)continue;
   v.fromBufferAttribute(position,i);
   radial.subVectors(v,wrist);
   const d=radial.dot(axis);
   if(d<-.136||d>.06||radial.addScaledVector(axis,-d).lengthSq()>.009)continue;
   const t=clamp((d+.136)/.157,0,1),blend=t*t*(3-2*t),slope=6*t*(1-t)/.157;
   const scale=1-.31*blend,offset=.042*blend;
   v.addScaledVector(axis,-offset).addScaledVector(radial,scale-1);
   position.setXYZ(i,v.x,v.y,v.z);
   // Inverse transpose of the local axial compression and taper.
   n.fromBufferAttribute(normal,i);
   const axial=n.dot(axis),component=n.dot(radial);
   n.addScaledVector(axis,-axial).divideScalar(scale)
    .addScaledVector(axis,(axial+.31*slope*component/scale)/(1-.042*slope)).normalize();
   normal.setXYZ(i,n.x,n.y,n.z);
   fit(i,v,false);
   const phase=Math.atan2(radial.dot(across),radial.dot(up));
   const along=d-offset;
   const shadow=1-blend*(.06+.69*(1-smoothstep(component,-.028,.012)));
   color.setXYZ(i,color.getX(i)*shadow,color.getY(i)*shadow,color.getZ(i)*shadow);
   // Reuse the hem stitch shader and its existing signed-short UVs.
   hemUV.setXY(i,Math.round((.217+.039+along)*1e5),Math.round(63*phase*32));
   if(d>-.10)folds.setXYZW(i,along+.048+.003*Math.sin(phase),along+.074+.009*Math.cos(phase),.34*blend,.48);
  }
 }
}

// Use the palm as the pattern block, in millimetres. This is measured in
// the bind pose so seams stay on the same vertices after a change of grip.
function palmFrame(bones:Joint[],side:string){
 const joint=(key:string)=>bones.find(b=>b.name===key+'.'+side)?.head;
 const a=joint('wrist'),b=joint('finger3-1'),c=joint('finger2-1'),d=joint('finger5-1');
 if(!a||!b||!c||!d)return;
 const origin=new T.Vector3().fromArray(a);
 const axis=new T.Vector3().fromArray(b).sub(origin).normalize();
 const across=new T.Vector3().fromArray(c).sub(new T.Vector3().fromArray(d));
 const top=axis.clone().cross(across).normalize();
 across.crossVectors(top,axis).normalize();
 if(side==='L')top.negate();
 const delta=new T.Vector3();
 return (point:T.Vector3,layout:Float32Array,i:number)=>{
  delta.copy(point).sub(origin);
  // Hands can reuse the hair attribute. Keep the third component of
  // vRoots below the hairline branch, including at the cuff.
  layout[i*3]=32000*delta.dot(across);
  layout[i*3+1]=32000*(delta.dot(top)-.11);
  layout[i*3+2]=1000*delta.dot(axis);
 };
}

// Sculpt once per body template. Bone weights blend the adjacent finger
// frames through the webbing and knuckles, including duplicated UV edges.
export function glovePattern(geometry:T.BufferGeometry,bones:Joint[],workwear=false){
 const leftPalm=palmFrame(bones,'L'),rightPalm=palmFrame(bones,'R');
 const pos=geometry.getAttribute('position'),index=geometry.getAttribute('skinIndex'),weights=geometry.getAttribute('skinWeight');
 const left=wristWeights(geometry,bones,'L',workwear),right=wristWeights(geometry,bones,'R',workwear);
 const segments=bones.map(b=>{
  const match=/^finger([1-5])-([1-3])\.([LR])$/.exec(b.name);
  if(!match)return;
  const digit=Number(match[1]),joint=Number(match[2]),sign=match[3]==='R'?1:-1;
  const origin=new T.Vector3().fromArray(b.head),axis=new T.Vector3().fromArray(b.tail).sub(origin);
  const length=axis.length();
  if(length<.001)return;
  axis.normalize();
  // The thumb nail faces outward, approximately perpendicular to the
  // four fingers. Construct the back and pad in each segment's own plane.
  const back=digit===1?new T.Vector3(-sign,.45,.25):new T.Vector3(.84*sign,.56,-.11);
  back.addScaledVector(axis,-axis.dot(back)).normalize();
  return {digit,joint,origin,axis,length,back};
 });
 const point=new T.Vector3(),radial=new T.Vector3(),shift=new T.Vector3();
 return (i:number,tint:Float32Array,portrait:Float32Array,layout:Float32Array,lining=false)=>{
  point.fromBufferAttribute(pos,i);shift.setScalar(0);
  (point.x<0?left:right)?.(i,point,lining);
  (point.x<0?leftPalm:rightPalm)?.(point,layout,i);
  let total=0,light=0,dorsal=0,along=0;
  for(let k=0;k<4;k++){
   const w=weights.getComponent(i,k),bone=segments[index.getComponent(i,k)];
   if(w<.001||!bone)continue;
   const {origin,axis,length,back,joint,digit}=bone;
   radial.subVectors(point,origin);
   const distance=radial.dot(axis);
   radial.addScaledVector(axis,-distance);
   const radius=radial.length(),out=radial.dot(back);
   const t=clamp(distance/length,-.2,1.18),scale=digit===5?.78:digit===1?1.12:1;
   const ridge=bump(distance,.0065)+(joint<3?bump(distance-length,.0065):0);
   const pad=joint===3?bump(t-.52,.32):0;
   const upper=smoothstep(out,-.002,.007),lower=1-upper;
   // Preserve the webs and the rounded tip. Slim the shafts, add a
   // dorsal knuckle and give the soft fingertip a wider contact pad.
   const shaft=bump(t-.52,.35)*smoothstep(radius,.006,.013)*(1-smoothstep(radius,.017,.024));
   const shape=scale*(.00125*ridge*upper+.00115*pad*lower-.00118*shaft);
   shift.addScaledVector(radial,w*shape/Math.max(.003,radius));
   shift.addScaledVector(back,w*scale*(.00068*ridge-.00072*pad));
   light+=w*(.30*upper*ridge+.19*pad-.21*lower*ridge-.09*shaft);
   dorsal+=out*w;along+=w*(joint+t);total+=w;
  }
  if(!total)return;
  point.add(shift);pos.setXYZ(i,point.x,point.y,point.z);
  for(let k=0;k<3;k++)tint[3*i+k]*=1+light;
  // Negative X is reserved for leather in the shared skin shader. Store
  // distance from the side seam and a continuous coordinate per finger.
  const amount=smoothstep(total,.38,.9);
  portrait[3*i]=T.MathUtils.lerp(portrait[3*i],-1.25-dorsal/total,amount);
  portrait[3*i+1]=T.MathUtils.lerp(portrait[3*i+1],along/total,amount);
 };
}
