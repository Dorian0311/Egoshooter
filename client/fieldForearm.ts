import * as T from 'three';

// The last forearm joint lies on the elbow-to-wrist axis. Put part of the
// hand's axial twist there so the sleeve rotates gradually, then compensate
// at the wrist. The IK grip and every fingertip keep their exact world pose.
export function forearmRoll(hand:T.Object3D){
 const bone=hand.parent;
 if(!bone?.name.startsWith('lowerarm02.')||hand.position.lengthSq()<1e-8)return;
 const axis=hand.position.clone().normalize(),rest=bone.quaternion.clone();
 const twist=new T.Quaternion(),inverseHand=hand.quaternion.clone().invert();
 return {
  reset(){bone.quaternion.copy(rest);},
  apply(){
   const q=twist.copy(hand.quaternion).multiply(inverseHand);
   const dot=axis.x*q.x+axis.y*q.y+axis.z*q.z;
   const sign=q.w<0?-1:1;
   const angle=T.MathUtils.clamp(1.16*Math.atan2(sign*dot,Math.abs(q.w)),-.92,.92);
   twist.setFromAxisAngle(axis,angle);
   bone.quaternion.copy(rest).multiply(twist);
   hand.quaternion.premultiply(twist.invert());
  }
 };
}
