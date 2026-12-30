import * as T from 'three';
import type {GameEvent,Player} from '../shared/game';
import type {UniformId} from '../shared/uniforms';
import {shoulderGrips,type ShoulderGrip} from './shoulderGrip';
import {hasLost,isCrawling} from '../shared/injuries';
import {TAKEDOWN_CUT,TAKEDOWN_END} from '../shared/takedown';
import {SHOTGUN_ID} from '../shared/weapons';
import {solveArm,type ArmChain} from './actorEquipment';
import {forearmRoll} from './fieldForearm';
import {createMillKnife} from './millKnife';
import {createBladeTransfer} from './millStains';

const {smoothstep,clamp}=T.MathUtils;
const zAxis=new T.Vector3(0,0,1),xAxis=new T.Vector3(1,0,0),yAxis=new T.Vector3(0,1,0);
function basis(axis:T.Vector3,across:T.Vector3){
 const x=axis.clone().normalize(),z=new T.Vector3().crossVectors(x,across).normalize();
 return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,z.clone().cross(x),z));
}

// The free hand leads with the index and trails with the smaller fingers.
// Both poses share a palm frame so a late snapshot can blend into either.
function reachDirection(i:number,j:number,fold:boolean){
 const s=1.94-i;
 if(i===0)return (fold?
  [new T.Vector3(.26,.65,-.28),new T.Vector3(.81,.29,-.45),new T.Vector3(.44,-.75,-.24)]:
  [new T.Vector3(.36,.72,-.34),new T.Vector3(.64,.36,-.65),new T.Vector3(.82,.09,-.34)])[j];
 return (fold?
  [new T.Vector3(.8,s*.186+.04,-.37),new T.Vector3(.77,s*.12+.015,.38),new T.Vector3(.05,s*.11-.1,.84)]:
  [new T.Vector3(.76,.11+s*.28,-.48),new T.Vector3(.91,.17+s*.265,-.27),new T.Vector3(.83,.075+s*.25,-.062)])[j];
}

// The fist's socket is measured in palm space. Resolve its knuckle frame
// once so rotating the prop never stretches or detaches a finger.
function hold(hand:T.Object3D,left:boolean,grip?:ShoulderGrip){
 const suffix=left?'.L':'.R';
 const digits=Array.from({length:5},(_,i)=>[1,2,3].map(j=>hand.getObjectByName('finger'+(i+1)+'-'+j+suffix)));
 if(digits.some(row=>row.some(o=>!o)))return;
 function offset(finger:T.Object3D){
  const v=new T.Vector3();
  for(let o=finger;o!==hand;o=o.parent!)v.add(o.position);
  return v;
 }
 const index=offset(digits[1][0]!);
 const bind=basis(index,offset(digits[4][0]!).sub(index)).invert();
 const palm=(grip?basis(new T.Vector3(...grip.palm[0]),new T.Vector3(...grip.palm[1])):
  left?basis(new T.Vector3(.94,.37,-.43),new T.Vector3(-.25,-.81,.12)):
  basis(new T.Vector3(-.155,.525,-1.065),new T.Vector3(-.032,-.70,.045))).multiply(bind);
 const joints=digits.flatMap((row,i)=>{
  const orientation=palm.clone(),fold=left&&!grip?palm.clone():undefined;
  return row.map((current,j)=>{
   const bone=current!,axis=(j<2?row[j+1]!:bone).position.clone().normalize();
   const direction=grip?new T.Vector3(...grip.fingers[i][j]):left?reachDirection(i,j,false):i===0?
    [new T.Vector3(-.31,.74,-.6),new T.Vector3(-.65,.05,-.76),new T.Vector3(-.15,-.88,-.43)][j]:
    [new T.Vector3(-.69,.035*(i-2),-.73),new T.Vector3(-.92,0,.32),new T.Vector3(-.11,.01,.94)][j];
   function local(parent:T.Quaternion,v:T.Vector3){
    v.normalize().applyQuaternion(parent.clone().invert());
    const q=new T.Quaternion().setFromUnitVectors(axis,v);
    parent.multiply(q);
    return q;
   }
   const rotation=local(orientation,direction);
   const closed=fold?local(fold,reachDirection(i,j,true)):undefined;
   return {bone,rotation,closed,lag:i*.26+j*.2-.7};
  });
 });
 return {palm,joints,axis:offset(digits[2][0]!).normalize()};
}
type Hit={time:number;life:number;part:string;force:number;side:number;front:number;lost:boolean};
type Partner={
 grip:ShoulderGrip;
 contact:(collar:T.Vector3,shoulder:T.Vector3,facing:T.Quaternion)=>boolean;
 brace:(arm:ArmChain,start:number,t:number)=>void;
};
export function createActorReaction(root:T.Group,uniform?:UniformId){
 const costume=root.userData.fieldUniform?(uniform==='us-field'?shoulderGrips.us:shoulderGrips.de):
  root.userData.periodKit?.tunic?shoulderGrips.tunic:shoulderGrips.mill;
 const name=(key:string)=>root.getObjectByName(key);
 const spine=name('spine01'),back=name('spine03'),neck=name('neck01'),head=name('head');
 const bladeShoulder=costume===shoulderGrips.tunic?name('clavicle.R'):undefined;
 const mount=(root.userData.fieldWeaponMount??name('held-weapon')) as T.Object3D|undefined;
 const arms=root.userData.armChains as Partial<Record<'armL'|'armR',ArmChain>>|undefined;
 const refitCuffs=root.userData.refitCuffs as (()=>void)|undefined;
 const target=new T.Vector3(),pole=new T.Vector3(),scale=new T.Vector3(),temp=new T.Vector3();
 const actorQ=new T.Quaternion(),parentQ=new T.Quaternion(),turn=new T.Quaternion(),pose=new T.Quaternion();
 const before=new T.Matrix4(),change=new T.Matrix4(),neutral=new T.Quaternion(),align=new T.Quaternion();
 const saved=new Map<T.Object3D,T.Quaternion>(),mountPosition=new T.Vector3();
 const interrupted=new Map<T.Object3D,T.Quaternion>();
 let record=false,returnAt=-Infinity,returnLife=0,bladeScale=0,holstered=false;
 let active=false,gunMoved=false,gunVisible=false;
 let knife:ReturnType<typeof createMillKnife>|undefined,impact:Hit|undefined;
 let transfer:ReturnType<typeof createBladeTransfer>|undefined;
 let sleeveLife=0,wetAt=Infinity;
 const collarDelta=new T.Vector3(),shoulderDelta=new T.Vector3();
 const forearm=new T.Vector3(),defense=new T.Vector3();
 let guardingAt=-Infinity;
 let pairedAt=-Infinity;
 function save(bone:T.Object3D){
  let q=saved.get(bone);
  if(!q){q=bone.quaternion.clone();saved.set(bone,q);}
  return q;
 }
 function prepare(chain:ArmChain|undefined,left:boolean){
  if(!chain)return;
  const fingers=hold(chain.hand,left),roll=forearmRoll(chain.hand);
  for(const node of [chain.upper,chain.lower,chain.hand,chain.hand.parent!])save(node);
  if(fingers)for(const {bone} of fingers.joints)save(bone);
  return {chain,fingers,roll,left,axis:chain.hand.position.clone().normalize()};
 }
 const right=prepare(arms?.armR,false),left=prepare(arms?.armL,true);
 const shoulderPose=new T.Quaternion(),shoulderFacing=new T.Quaternion();
 let gripHand:typeof left,gripType:ShoulderGrip|undefined;
 for(const bone of [spine,back,neck,head,mount,bladeShoulder])if(bone)save(bone);
 function restore(){
  if(!active)return;
  // The partner can still move a hand after update. Sample the finished
  // pose here, immediately before restoring the underlying motion.
  for(const [bone,q] of saved){
   if(record){
    const key=interrupted.get(bone);
    if(key)key.copy(bone.quaternion);
    else interrupted.set(bone,bone.quaternion.clone());
   }
   bone.quaternion.copy(q);
  }
  if(record){
   holstered=!!mount&&!mount.visible;
   bladeScale=knife?.group.visible?knife.group.scale.x:0;
   record=false;
  }
  if(mount){mount.visible=gunVisible;if(gunMoved)mount.position.copy(mountPosition);}
  if(knife)knife.group.visible=false;
  active=gunMoved=false;
 }
 function remember(){
  for(const [bone,q] of saved)q.copy(bone.quaternion);
  if(mount){gunVisible=mount.visible;mountPosition.copy(mount.position);}
  active=true;
 }
 function hit(event:GameEvent,p:Player,now:number,direction:T.Vector3){
  if(event.life!==undefined&&event.life!==p.life)return;
  const part=event.bodyPart??'body';
  if(impact?.life===p.life&&impact.time>now)return;
  const lost=event.type==='sever';
  // Hit and separation are two notifications for the same impulse.
  if(impact?.life===p.life&&impact.time===now&&impact.part===part&&lost){
   impact.lost=true;impact.force=Math.max(.78,impact.force);return;
  }
  const power=clamp((event.healthLoss??event.damage??45)/80,.18,1);
  temp.copy(direction).applyAxisAngle(yAxis,-p.yaw);
  impact={time:now,life:p.life,part,force:Math.max(lost?.78:0,power*(event.weapon===SHOTGUN_ID?1.18:1)),
   side:part.endsWith('R')?1:part.endsWith('L')?-1:clamp(temp.x*1.6,-1,1),
   front:temp.z>=0?1:-1,lost};
 }
 function flinch(p:Player,now:number){
  if(!impact||!spine)return;
  const h=impact,t=(now-h.time)/1000;
  const leg=h.part.startsWith('leg'),arm=h.lost&&!leg,low=isCrawling(p);
  if(p.life!==h.life||t<0||t>(arm?1.28:.71)){impact=undefined;return;}
  const strike=smoothstep(t,0,.063)*(1-smoothstep(t,.07,.33));
  const recovery=smoothstep(t,.16,.36)*(1-smoothstep(t,.36,.71));
  const force=(strike-.29*recovery)*h.force*(low?.22:1);
  // Lose balance first, draw the shoulder inward, then look down toward
  // the injury. The neck lags the ribs on the return to a guarded pose.
  const fold=arm?smoothstep(t,.095,.395)*(1-smoothstep(t,.47,1.19))*h.force*(low?.2:1):0;
  const look=arm?smoothstep(t,.155,.435)*(1-smoothstep(t,.61,1.28))*h.force*(low?.35:1):0;
  remember();
  if(mount?.visible){
   mount.updateWorldMatrix(true,false);spine.updateWorldMatrix(true,false);
   before.copy(spine.matrixWorld).invert().multiply(mount.matrixWorld);
  }
  if(back&&fold){back.rotateX(-.14*fold);back.rotateZ(-.10*h.side*fold);}
  spine.rotateX(force*(h.front*.155-(leg?.18:0)-(p.injuries.abdomen?.22:0))-.128*fold);
  spine.rotateY(h.side*(-h.front*force*(h.lost?.31:.21)+.156*fold));
  spine.rotateZ(h.side*((arm?.16:leg?-.3:-.12)*force-.162*fold));
  if(neck){neck.rotateX(-force*.14*h.front-.169*look);neck.rotateY(-h.side*.213*look);}
  if(head){
   head.rotateX(-.117*look);head.rotateY(h.side*(h.front*force*.15-.36*look));
   head.rotateZ(h.side*(force*.06+.117*look));
  }
  // Carry the entire socket through the same delta as the shoulder. The
  // fingers keep their contacts even on the first frame of the recoil.
  if(mount?.visible){
   spine.updateWorldMatrix(true,false);
   change.copy(mount.parent!.matrixWorld).invert().multiply(spine.matrixWorld).multiply(before);
   change.decompose(mount.position,mount.quaternion,scale);gunMoved=true;
  }
 }
 function guide(hand:ReturnType<typeof prepare>,x:number,y:number,z:number,weight:number,twist:number,swing:number,carryY?:number,curl=0){
  if(!hand||weight<=0)return;
  const {chain,fingers,roll,left:isLeft}=hand;
  const showKnife=carryY!==undefined;
  target.set(x,y,z).applyMatrix4(root.matrixWorld);
  const lift=showKnife?(.28+.4*(y-carryY))*weight:0;
  // Keep the blocking elbow below the shoulder as the forearm crosses
  // the chest. Passing the pole through the shoulder axis flips the IK.
  if(hand===gripHand){
   // The narrow shoulder tab moves inwards with the sleeve. Lower the
   // elbow with it so the wrist can follow without forcing the fingers in.
   const rise=gripType===shoulderGrips.tunic?.385:.47;
   pole.set(-.32-.22*swing,.93+rise*swing,.1-.2*swing);
  }
  else pole.set(isLeft?-.54:showKnife?.64:.26,1.035+.17*swing+lift,isLeft?-.12:showKnife?.19:0);
  pole.applyMatrix4(root.matrixWorld);
  if(roll){
   roll.reset();
   if(weight<1){
    // The weapon pose already has twist on the lower forearm. Move it
    // back to the hand before blending in the unrolled grip.
    const parent=chain.hand.parent!;
    chain.hand.quaternion.copy(parent.quaternion).invert().multiply(saved.get(parent)!).multiply(saved.get(chain.hand)!);
   }
  }
  solveArm(chain,target,pole);
  chain.upper.quaternion.slerp(saved.get(chain.upper)!,1-weight);
  chain.lower.quaternion.slerp(saved.get(chain.lower)!,1-weight);
  // Turn the whole fist into the reach and unwind it on the return.
  // Keep the handle fixed in the fingers, even at the low carry pose.
  const lowered=showKnife?1-smoothstep(carryY,1.01,1.48):0;
  if(hand===gripHand)turn.copy(shoulderFacing);
  else{
   turn.setFromAxisAngle(xAxis,isLeft?.035:showKnife?.21+.14*swing-1.10*lowered:.18+1.23*swing);
   turn.premultiply(pose.setFromAxisAngle(yAxis,isLeft?-.3:.095-.21*swing+.46*lowered));
   turn.premultiply(pose.setFromAxisAngle(zAxis,twist));
  }
  if(fingers){
   chain.hand.parent!.getWorldQuaternion(parentQ);
   pose.copy(parentQ).invert().multiply(actorQ).multiply(turn).multiply(fingers.palm);
   if(!showKnife){
    // Share an extreme reach with the elbow. Clamping only the swing keeps
    // the palm roll and the curl of the individual fingers.
    temp.copy(fingers.axis).applyQuaternion(pose);
    const bend=temp.angleTo(hand.axis);
    if(bend>.76)pose.premultiply(align.setFromUnitVectors(temp,hand.axis).slerp(neutral,.76/bend));
   }
   chain.hand.quaternion.slerp(pose,weight);
   for(const {bone,rotation,closed,lag} of fingers.joints){
    const angle=closed?align.copy(rotation).slerp(closed,curl*(1+lag*(1-curl))):rotation;
    bone.quaternion.slerp(angle,weight);
   }
   roll?.apply();
   if(roll&&weight<1){
    const parent=chain.hand.parent!;
    align.copy(parent.quaternion).multiply(chain.hand.quaternion);
    parent.quaternion.slerp(saved.get(parent)!,1-weight);
    chain.hand.quaternion.copy(parent.quaternion).invert().multiply(align);
   }
  }
  if(isLeft||!showKnife)return;
  blade(hand,smoothstep(weight,.05,.4));
 }
 function blade({chain,fingers}:NonNullable<ReturnType<typeof prepare>>,amount:number){
  if(!knife){knife=createMillKnife();root.add(knife.group);}
  const object=knife.group;
  object.visible=amount>0;object.scale.setScalar(amount);
  chain.hand.getWorldPosition(temp);root.worldToLocal(temp);
  if(fingers){
   chain.hand.getWorldQuaternion(parentQ);
   object.quaternion.copy(actorQ).invert().multiply(parentQ).multiply(pose.copy(fingers.palm).invert());
  }else object.quaternion.copy(turn);
  object.position.set(-.043,0,-.106).applyQuaternion(object.quaternion).add(temp);
 }
 function withdraw(p:Player,now:number){
  const elapsed=now-returnAt;
  if(p.life!==returnLife||elapsed<0||elapsed>=405||!p.hp||isCrawling(p)){
   returnAt=-Infinity;return;
  }
  const struck=active,weight=1-smoothstep(elapsed,0,405);
  if(!struck)remember();
  for(const [bone,q] of interrupted){
   if(bone===mount)continue;
   if(struck&&(bone===spine||bone===back||bone===neck||bone===head)){
    // Keep the impact that broke the hold at full strength on the first frame.
    const base=saved.get(bone)!;
    turn.copy(base).invert().multiply(bone.quaternion);
    bone.quaternion.copy(base).slerp(q,weight).multiply(turn);
   }else bone.quaternion.slerp(q,weight);
  }
  if(mount&&holstered&&elapsed<359)mount.visible=false;
  if(knife&&bladeScale&&right&&elapsed<236&&!hasLost(p,'armR')){
   root.getWorldQuaternion(actorQ);turn.copy(knife.group.quaternion);
   blade(right,bladeScale*(1-smoothstep(elapsed,96,236)));
  }
  refitCuffs?.();
 }
 function contact(collar:T.Vector3,shoulder:T.Vector3,facing:T.Quaternion){
  if(!neck||!head||!arms?.armL)return false;
  neck.getWorldPosition(collar).lerp(head.getWorldPosition(shoulder),.108);
  const upper=arms.armL.upper;
  upper.getWorldPosition(shoulder);
  // Follow the same rotation blend as the cloth under the palm, in
  // the common body frame. The two characters face the same way here.
  root.getWorldQuaternion(parentQ).invert();
  upper.parent!.getWorldQuaternion(facing).premultiply(parentQ).multiply(costume.clavicle);
  upper.getWorldQuaternion(pose).premultiply(parentQ).multiply(costume.upper);
  facing.normalize().slerp(pose.normalize(),costume.sleeve);
  return true;
 }
 function raiseHand(t:number,elapsed:number,draw:number,alarm:number){
  const reach=smoothstep(t,590,964);
  const approach=smoothstep(t,620,905);
  const grasp=guardingAt===-Infinity?0:approach*(1-smoothstep(elapsed,18,238));
  defense.set(.218+.119*reach,1.08+.245*alarm+.064*reach,-.202+.216*reach).lerp(forearm,grasp);
  // Lead with the palm and approach from in front of the cuff. A straight
  // reach passes through the elbow pole just before contact.
  const arc=4*grasp*(1-approach);
  defense.x-=.019*arc;defense.y+=.036*arc;defense.z-=.05*arc;
  guide(right,defense.x,defense.y,defense.z,draw*(1-smoothstep(elapsed,46,431)),
   .19+.44*reach-.53*grasp,reach*(1-.39*grasp));
 }
 function brace(arm:ArmChain,start:number,t:number){
  if(!right||t<620||t>TAKEDOWN_CUT)return;
  // Follow the outside of the moving sleeve, allowing for the glove and
  // fabric thickness. Preserve this local position through the first fall.
  guardingAt=start;
  arm.hand.getWorldPosition(forearm).lerp(arm.lower.getWorldPosition(temp),.61);
  root.worldToLocal(forearm);
  forearm.x+=.099-.004*smoothstep(t,925,1060)-.004*smoothstep(t,1100,TAKEDOWN_CUT);
  forearm.y-=.051;forearm.z-=.038;
  raiseHand(t,0,smoothstep(t,352,623),smoothstep(t,395,746));
  refitCuffs?.();
 }
 function poseAction(p:Player,now:number,reduced:boolean,partner?:Partner){
  const action=p.takedown;
  if(!action)return;
  impact=undefined;
  const attacking=action.source===p.id;
  if(!p.hp&&(attacking||!action.cut||action.targetLife!==p.life))return;
  // Keep the defensive pose in the falling chest frame. Release each
  // hand independently, also when a late snapshot skips the exact cue.
  const elapsed=p.hp?0:Math.max(0,now-p.diedAt);
  if(elapsed>=431)return;
  const t=clamp(now-action.started,0,p.hp?TAKEDOWN_END:TAKEDOWN_CUT);
  const rise=smoothstep(t,70,480),grab=smoothstep(t,325,800);
  const slash=smoothstep(t,1050,1440),release=smoothstep(t,1320,1850);
  const draw=attacking?smoothstep(t,40,315)*(1-smoothstep(t,2160,2580)):smoothstep(t,352,623);
  const tension=smoothstep(t,432,930)*(1-smoothstep(t,1450,2110));
  remember();
  root.getWorldQuaternion(actorQ);
  if(mount)mount.visible=draw<.04&&gunVisible;
  if(attacking){
   spine?.rotateX(-.072*tension-.08*(rise-release));
   spine?.rotateY((.28-.48*slash)*tension);
   if(bladeShoulder&&action.y>p.y+.04){
    // Let the collarbone carry the uphill reach. A fixed shoulder
    // straightens the elbow too early and leaves the hand behind.
    const high=smoothstep(action.y-p.y,.04,.18)*smoothstep(t,375,810)*(1-smoothstep(t,1270,1680));
    bladeShoulder.rotateZ(.24*high);bladeShoulder.rotateY(.23*high);
   }
   head?.rotateX(-.033*tension);
   head?.rotateY((-.26+.51*slash)*tension);
   if(pairedAt!==action.started){
    pairedAt=action.started;collarDelta.set(0,0,0);shoulderDelta.set(0,0,0);shoulderPose.identity();
   }
   const fit=partner?.grip??gripType??shoulderGrips.mill;
   if(left&&gripType!==fit){
    gripType=fit;gripHand={...left,fingers:hold(left.chain.hand,true,fit)};
   }
   // Both base poses have been evaluated. The authored contact at the
   // cue is at blade y=.234. Carry the last offset into the follow-through
   // so the arms never chase the falling body.
   if(t>=490&&t<=TAKEDOWN_CUT&&partner?.contact(collarDelta,shoulderDelta,shoulderPose)){
    root.worldToLocal(collarDelta);
    collarDelta.x-=.0469;collarDelta.y-=1.5311;collarDelta.z+=.4682;
    root.worldToLocal(shoulderDelta);
    shoulderDelta.x+=.152;shoulderDelta.y-=1.415;shoulderDelta.z+=.54;
    // Include the difference in collar heights as well as the permitted
    // 18 cm step. Otherwise a downhill reach stops short on shorter rigs.
    collarDelta.clampLength(0,.257);shoulderDelta.clampLength(0,.24);
   }
   const shoulder=grab*(1-release);
   const brace=smoothstep(t,490,810)*(1-smoothstep(t,TAKEDOWN_CUT,1520));
   // Guide the left hand over the back before closing on the jacket.
   // Compensate for uneven footing while the pair is still moving.
   const over=smoothstep(t,174,490)*(1-smoothstep(t,629,862));
   const clear=smoothstep(t,TAKEDOWN_CUT,1365)*(1-smoothstep(t,1520,1840));
   // Bring in the uphill offset as the palm turns over. Raising it all
   // at once swings the wrist across its rotation limit on the way up.
   const lift=.196+Math.max(0,action.y-p.y)*(1-brace)*(.4+.6*smoothstep(t,379,606));
   const grasp=smoothstep(t,58,420)*(1-smoothstep(t,2080,2590));
   shoulderFacing.copy(neutral).slerp(shoulderPose,brace);
   const grip=temp.fromArray(fit.wrist).applyQuaternion(shoulderFacing);
   guide(gripHand,-.28+(.128+grip.x)*shoulder+shoulderDelta.x*brace-.04*(over+clear),
    1.08+(.335+grip.y)*shoulder+shoulderDelta.y*brace+lift*over+.092*clear,
    -.17+(-.37+grip.z)*shoulder+shoulderDelta.z*brace+.02*over+.09*clear,grasp,0,shoulder);
   const wind=smoothstep(t,320,900)*(1-release);
   const sweep=smoothstep(t,1040,1450)*(1-smoothstep(t,1460,2050));
   // Raise, draw across and lower the wrist on different curves. The
   // centre of the edge passes the animated collar on the server cue.
   const pull=smoothstep(t,1060,TAKEDOWN_CUT)*(1-smoothstep(t,1290,1520));
   const drop=smoothstep(t,TAKEDOWN_CUT,1520)*(1-smoothstep(t,1520,1980));
   const arc=wind*(1-smoothstep(t,1080,TAKEDOWN_CUT));
   const match=smoothstep(t,500,980)*(1-smoothstep(t,TAKEDOWN_CUT,1580));
   // Terrain shifts the arm target, never the angle of the edge in the grip.
   const carryY=.99+.502*wind+.006*pull-.109*drop+.017*arc;
   guide(right,.295-.101*wind+.196*sweep+collarDelta.x*match,
    carryY+collarDelta.y*match,
    -.18-.320*wind+.068*pull-.012*drop+collarDelta.z*match,
    draw,.09+1.01*wind+.32*sweep+.38*drop,sweep,carryY);
   if(right)partner?.brace(right.chain,action.started,t);
   knife?.stain(!reduced&&action.cut?.52+.48*smoothstep(t,TAKEDOWN_CUT,TAKEDOWN_CUT+85):0);
   if(right&&!reduced&&action.sourceLife===p.life&&t>=325&&!hasLost(p,'armR')){
    transfer??=createBladeTransfer(root);
    sleeveLife=p.life;
    if(action.cut)wetAt=action.started+TAKEDOWN_CUT;
   }
  }else{
   const alarm=smoothstep(t,395,746);
   const brace=1-smoothstep(elapsed,14,291);
   spine?.rotateX(.108*alarm*brace);spine?.rotateZ(-.09*tension*brace);
   head?.rotateY((-.51*alarm+.30*grab)*brace);
   neck?.rotateX(.29*grab*brace);neck?.rotateZ(-.205*grab*brace);
   const reach=smoothstep(t,613,987),miss=smoothstep(t,1040,1270);
   const strain=smoothstep(t,497,729)*(1-smoothstep(t,793,963));
   const curl=smoothstep(t,837,1121);
   const contact=costume===shoulderGrips.tunic?smoothstep(t,774,999)*(1-smoothstep(t,1061,1244)):0;
   guide(left,-.232+.176*reach-.047*miss-.007*contact,1.14+.251*alarm+.053*reach-.052*miss+.036*strain-.02*contact,
    -.3+.106*reach-.055*miss-.036*strain+.022*contact,draw*(1-smoothstep(elapsed,8,355)),
    -.16+.35*strain-.22*miss,alarm,undefined,curl);
   if(guardingAt!==action.started)guardingAt=-Infinity;
   raiseHand(t,elapsed,draw,alarm);
   if(knife)knife.group.visible=false;
  }
 }
 return {
  hit,restore,contact,brace,grip:costume,
  reset(){wetAt=Infinity;impact=undefined;record=false;returnAt=pairedAt=guardingAt=-Infinity;transfer?.update(-1);},
  update(p:Player,now:number,reduced:boolean,partner?:Partner){
   if(transfer&&(p.life!==sleeveLife||reduced||hasLost(p,'armR')))wetAt=Infinity;
   if(p.takedown){
    poseAction(p,now,reduced,partner);
    record=!!p.hp&&!p.takedown.cut;
    returnAt=record?now:-Infinity;returnLife=p.life;
    // Both wrists were posed after the weapon and cloth update.
    refitCuffs?.();
   }
   else{
    if(!p.hp)impact=undefined;
    else flinch(p,now);
    if(returnAt!==-Infinity)withdraw(p,now);
   }
   transfer?.update((now-wetAt)*.001);
  },
  dispose(){restore();transfer?.dispose();knife?.dispose();saved.clear();interrupted.clear();},
 };
}
