import * as T from 'three';

// Measure the actual baked sleeve, rather than estimating its size from
// a soldier's height. Scan once, in the same coordinate system as the cut.
export function fitCuff(body:T.Group,grasp:T.Vector3,align:T.Quaternion,leg:boolean){
 const samples=new T.Box3(),point=new T.Vector3(),transform=new T.Matrix4();
 let count=0;
 for(const child of body.children){
  if(!(child instanceof T.Mesh)||!child.visible)continue;
  const positions=child.geometry.getAttribute('position');
  if(!positions)continue;
  child.updateMatrix();transform.multiplyMatrices(body.matrix,child.matrix);
  for(let i=0;i<positions.count;i++){
   point.fromBufferAttribute(positions,i).applyMatrix4(transform).sub(grasp).applyQuaternion(align);
   if(Math.abs(point.y)>.024||point.x*point.x+point.z*point.z>.0121)continue;
   samples.expandByPoint(point);count++;
  }
 }
 if(count<12)return leg?.055:.045;
 const size=samples.getSize(new T.Vector3());
 if(Math.min(size.x,size.z)<.035)return leg?.055:.045;
 samples.getCenter(point);point.y=0;
 grasp.add(point.clampLength(0,.026).applyQuaternion(align.clone().invert()));
 return T.MathUtils.clamp(Math.sqrt(size.x*size.z)*.5,.032,.078);
}

// The imported hand is posed around a narrow pistol handle. Open the curled
// fingers for a thick cuff while keeping the wrist and back of the hand fixed.
export const curlFingers=/* glsl */`
 uniform vec2 cuffGrip;
 vec3 closeHand(vec3 v){
  if(cuffGrip.x<=0.||v.y<.0)return v;
  float pad=smoothstep(.008,.045,v.y)*smoothstep(.004,.033,v.z);
  float spread=max(0.,cuffGrip.x-.024);
  float digit=clamp(v.x*18.,-.65,.65);
  float squeeze=smoothstep(.04+.09*digit,.87+.12*digit,cuffGrip.y);
  vec2 yz=v.yz-vec2(.058,.011+cuffGrip.x);
  yz.x+=pad*spread*(.88+.20*digit);
  yz.y+=pad*spread*.30;
  float arc=(squeeze-.53)*pad*(.15+.04*digit);
  yz=mat2(cos(arc),sin(arc),-sin(arc),cos(arc))*yz;
  float r=max(length(yz),.0001);
  float clearance=cuffGrip.x+.003*(1.-squeeze);
  yz*=1.+pad*max(0.,clearance/r-1.);
  return vec3(v.x*(1.-.025*pad*squeeze),yz+vec2(.058,.011+cuffGrip.x));
 }
 // Follow the new knuckle curvature with the normal, including the wet
 // specular lobe. Keep the authored normal for an undeformed or flat pad.
 vec3 gripNormal(vec3 p,vec3 n){
  if(cuffGrip.x<=0.||p.y<.007||p.z<.003)return n;
  vec3 u=normalize(cross(n,abs(n.x)<.8?vec3(1.,0.,0.):vec3(0.,0.,1.)));
  vec3 v=cross(n,u);
  vec3 centre=closeHand(p);
  vec3 a=(closeHand(p+.0004*u)-centre)*2500.;
  vec3 b=(closeHand(p+.0004*v)-centre)*2500.;
  vec3 normal=cross(a,b);
  return dot(normal,n)>.005?normalize(normal):n;
 }
`;

export function createCuffPose(){
 const across=new T.Vector3(),reach=new T.Vector3(),inward=new T.Vector3(),finger=new T.Vector3();
 const contact=new T.Vector3(),wrist=new T.Vector3(),basis=new T.Matrix4();
 const rest=new T.Quaternion(),pose=new T.Quaternion();
 const grip={value:new T.Vector2()};
 let hand:T.Mesh|undefined;
 function reset(){
  if(hand)hand.quaternion.copy(rest);
  hand=undefined;grip.value.set(0,0);
 }
 return {
  grip,reset,
  apply(hands:T.Object3D,pivot:T.Vector3,axis:T.Vector3,radius:number,pressure:number,roll:number){
   if(!hand){
    const mesh=hands.getObjectByName('hand-r');
    if(!(mesh instanceof T.Mesh))return false;
    hand=mesh;rest.copy(mesh.quaternion);
   }
   // The knuckle row runs parallel to the object. Orient the palm from the
   // elbow approach vector, keeping the wrist joined to the original sleeve.
   across.copy(axis).normalize();
   reach.set(-.83,.56,-.52).addScaledVector(across,-reach.dot(across));
   if(reach.lengthSq()<.0001)reach.set(0,1,0).addScaledVector(across,-across.y);
   reach.normalize().applyAxisAngle(across,.16*roll);
   const thickness=radius-.003*pressure;
   grip.value.set(thickness,pressure);
   inward.crossVectors(across,reach);
   finger.copy(reach).multiplyScalar(.058).addScaledVector(inward,-(.011+thickness)).normalize();
   inward.crossVectors(across,finger);
   pose.setFromRotationMatrix(basis.makeBasis(across,finger,inward));
   hand.quaternion.copy(hands.quaternion).invert().multiply(pose);
   contact.set(0,.058,.011+thickness).applyQuaternion(pose);
   wrist.copy(hand.position).applyQuaternion(hands.quaternion);
   hands.position.copy(pivot).sub(contact).sub(wrist);
   return true;
  },
 };
}
