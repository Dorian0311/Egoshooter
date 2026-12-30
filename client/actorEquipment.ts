import {createGermanWeapon,germanWeaponNames} from './germanWeaponModels';
import {realisticWeapons} from './realisticWeapons';
import * as T from 'three';
import {forearmRoll} from './fieldForearm';
import {poseStrike,rotateStrike,strikeMotion} from './strikeMotion';
import {millGrip,millRifleWrist,millSupportWrist,pistolPose,shotgunSupportWrist,shotgunTriggerWrist} from './millGrip';
import type {ShotgunReload} from './shotgunReload';
import {armCount,hasLost,isCrawling} from '../shared/injuries';
import {weapons,type Player} from '../shared/game';
import {SHOTGUN_ID} from '../shared/weapons';
import {acquireWorldShotgun} from './millShotgun';
import {createThrowingStarGeometry} from './operationScene';
import {batchWeaponProxy} from './weaponProxy';
import {loadCombatHands,sampleCombatHands} from './combatHands';
import {harvestAnimation} from './remainsAnimation';
import type {GaitSample} from './strideMotion';
import {createStockFit} from './stockFit';
import {acquireWorldWeapon,type WorldWeapon} from './worldWeapons';

export type ArmChain={upper:T.Object3D;lower:T.Object3D;hand:T.Object3D};
type SavedArm=ArmChain&{rest:T.Quaternion[];roll?:ReturnType<typeof forearmRoll>;reach:number;shoulder:T.Vector3;finger?:T.Object3D;gripFinger?:T.Object3D};
const gripOrder=['armR','armL'] as const;
const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),axis=new T.Vector3(),bend=new T.Vector3(),desired=new T.Vector3(),rotation=new T.Quaternion(),parentRotation=new T.Quaternion();
const bindPosition=new T.Vector3(),bindScale=new T.Vector3(),segment=new T.Vector3(),goalDirection=new T.Vector3();
// Callers have just updated the end of this chain, including every ancestor.
function aimUpdatedBone(bone:T.Object3D,from:T.Vector3,to:T.Vector3){
 if(from.lengthSq()<1e-10||to.lengthSq()<1e-10)return;
 rotation.setFromUnitVectors(from.normalize(),to.normalize());
 bone.matrixWorld.decompose(bindPosition,parentRotation,bindScale);rotation.multiply(parentRotation);
 if(bone.parent)bone.parent.matrixWorld.decompose(bindPosition,parentRotation,bindScale);
 else parentRotation.identity();
 // Imported float32 rotations can introduce a tiny scale during decomposition.
 // Keep the solved angles unit length for the next interpolation and fall.
 bone.quaternion.copy(parentRotation.invert().multiply(rotation).normalize());bone.updateWorldMatrix(false,false);
}
function updateBelowAncestor(node:T.Object3D,ancestor:T.Object3D){
 if(node===ancestor)return;
 if(node.parent)updateBelowAncestor(node.parent,ancestor);
 node.updateWorldMatrix(false,false);
}
// After turning a joint the local matrices below it are still current.
// Only their world transforms change, including the intermediate twists.
function propagateJoint(node:T.Object3D,joint:T.Object3D){
 if(node===joint)return;
 if(!node.parent){node.updateWorldMatrix(false,false);return;}
 propagateJoint(node.parent,joint);
 if(node.matrixWorldAutoUpdate)node.matrixWorld.multiplyMatrices(node.parent.matrixWorld,node.matrix);
}
/** Two-bone IK in world space also supports rigs with intermediate twist joints. */
export function solveArm(chain:ArmChain,target:T.Vector3,pole:T.Vector3,shoulderParentCurrent=false){
 // Updating the wrist once includes the elbow, shoulder and any intermediate twist joints.
 if(shoulderParentCurrent&&chain.upper.parent)updateBelowAncestor(chain.hand,chain.upper.parent);
 else chain.hand.updateWorldMatrix(true,false);
 a.setFromMatrixPosition(chain.upper.matrixWorld);b.setFromMatrixPosition(chain.lower.matrixWorld);c.setFromMatrixPosition(chain.hand.matrixWorld);
 const upper=a.distanceTo(b),lower=b.distanceTo(c);if(upper<.01||lower<.01)return;
 axis.copy(target).sub(a);const length=axis.length(),distance=T.MathUtils.clamp(length,Math.abs(upper-lower)+.001,upper+lower-.001);axis.divideScalar(length||1);
 bend.subVectors(pole,a);bend.addScaledVector(axis,-bend.dot(axis));if(bend.lengthSq()<.00001)bend.set(1,0,0).addScaledVector(axis,-axis.x);bend.normalize();
 const cosine=T.MathUtils.clamp((upper*upper+distance*distance-lower*lower)/(2*upper*distance),-1,1);
 desired.copy(a).addScaledVector(axis,upper*cosine).addScaledVector(bend,upper*Math.sqrt(1-cosine*cosine));
 aimUpdatedBone(chain.upper,segment.subVectors(b,a),goalDirection.subVectors(desired,a));
 // The shoulder and its parents are current. Recompute only the affected
 // links down to the wrist, including any intermediate twist joints.
 propagateJoint(chain.hand,chain.upper);b.setFromMatrixPosition(chain.lower.matrixWorld);c.setFromMatrixPosition(chain.hand.matrixWorld);
 desired.copy(a).addScaledVector(axis,distance);aimUpdatedBone(chain.lower,segment.subVectors(c,b),goalDirection.subVectors(desired,b));
}
export function findRigObject(root:T.Group,name:string){let match:T.Object3D|undefined;root.traverse(o=>{if(o.name===name&&(!match||o.children.length>match.children.length))match=o;});return match;}
export function rigArm(root:T.Group,names:string[]):ArmChain|undefined{const [upper,lower,hand]=names.map(name=>findRigObject(root,name));return upper&&lower&&hand?{upper,lower,hand}:undefined;}

export function createActorEquipment(root:T.Group,chains:Partial<Record<'armL'|'armR',ArmChain>>,civilian=false,embeddedSaw=false,weaponModels=true){
 void loadCombatHands();
 const armed=weaponModels;
 root.userData.armChains=chains;
 root.updateWorldMatrix(true,true);
 const arms=Object.fromEntries(Object.entries(chains).filter(([,chain])=>!!chain).map(([key,chain])=>{const upper=root.worldToLocal(chain!.upper.getWorldPosition(new T.Vector3())),lower=root.worldToLocal(chain!.lower.getWorldPosition(new T.Vector3())),hand=root.worldToLocal(chain!.hand.getWorldPosition(new T.Vector3()));return [key,{...chain,roll:root.userData.fieldUniform?forearmRoll(chain!.hand):undefined,rest:[chain!.upper.quaternion.clone(),chain!.lower.quaternion.clone(),chain!.hand.quaternion.clone()],reach:(upper.distanceTo(lower)+lower.distanceTo(hand))*.985,shoulder:upper}];})) as Partial<Record<'armL'|'armR',SavedArm>>;
 const equippedArms=Object.values(arms),worldToActor=new T.Matrix4(),actorRotation=new T.Quaternion();
 const kit=root.userData.millKit??root.userData.periodKit;
 const workHands=kit&&armed?equippedArms.map(arm=>({
  arm,fit:millGrip(arm.hand,arm===arms.armL),roll:arm.roll??forearmRoll(arm.hand),
 })):undefined;
 // The actor can move between parents. Only the skeleton below it is fixed.
 // Visit the shared spine once before the two shoulder branches.
 const shoulderPath:T.Object3D[]=[];
 function addShoulder(node:T.Object3D){
  if(node===root||shoulderPath.includes(node))return;
  if(node.parent)addShoulder(node.parent);
  shoulderPath.push(node);
 }
 for(const arm of equippedArms)addShoulder(arm.upper);
 const fingers:T.Object3D[]=[],bonusFingers:{bone:T.Object3D;rest:T.Quaternion;angle:number}[]=[];root.traverse(o=>{if(/^finger\d-\d\.[LR]$/.test(o.name))fingers.push(o);const finger=o.name.match(/^UN_([LR])_F_(Index|Mid|Ring|Pinkie|Thumb)_([123])$/);if(finger)bonusFingers.push({bone:o,rest:o.quaternion.clone(),angle:(finger[1]==='L'?-1:1)*(finger[2]==='Thumb'?.4:finger[2]==='Index'&&finger[3]==='1'?.25:finger[3]==='1'?.65:finger[3]==='2'?1.1:.7)});});
 const gripFingers=fingers.map(bone=>{
  const digit=Number(bone.name[6]),joint=Number(bone.name[8]);
  const x=digit===1||digit===2&&joint===1?.15:joint===1?.55:1.15;
  return {bone,x,z:digit===1?(bone.name.endsWith('.L')?.5:-.5):0};
 });
 // Imported rigs can contain duplicate joint names. Use the same tie-break
 // as findRigObject, once for the resident's fixed finger hierarchy.
 const gestureFingers=new Map<string,T.Object3D>();
 if(civilian)for(const bone of fingers){
  const previous=gestureFingers.get(bone.name);
  if(!previous||bone.children.length>previous.children.length)gestureFingers.set(bone.name,bone);
 }
 for(const arm of Object.values(arms))if(arm){
  arm.hand.traverse(o=>{if(/Mid_1$|middle|finger3-1|Finger2(?![\w])/i.test(o.name)&&(!arm.finger||o.children.length>arm.finger.children.length))arm.finger=o;});
  arm.gripFinger=arm.hand.children.find(o=>o.name.startsWith('finger3-1'))??arm.finger??arm.hand.children.find(o=>o instanceof T.Bone);
 }
 const mount=new T.Group();mount.name='held-weapon';mount.userData.nonAnatomic=true;root.add(mount);
 if(root.userData.fieldUniform||kit)root.userData.fieldWeaponMount=mount;
 const metal=new T.MeshStandardMaterial({color:'#333c3b',metalness:.7,roughness:.38}),wood=new T.MeshStandardMaterial({color:'#5d4731',roughness:.72}),polymer=new T.MeshStandardMaterial({color:'#242a27',roughness:.75}),starMaterial=new T.MeshStandardMaterial({color:'#b8c0c1',metalness:.9,roughness:.25});
 const geometries:T.BufferGeometry[]=[],models:T.Group[]=[];
 const box=(parent:T.Group,x:number,y:number,z:number,w:number,h:number,d:number,material:T.Material)=>{
  const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);mesh.castShadow=true;parent.add(mesh);
 };
 const authoredMaterials=new Set<T.Material>();
 let shotgun:ReturnType<typeof acquireWorldShotgun>|undefined;
 // Build only the equipped proxy and retain it across subsequent weapon switches.
 function ensureModel(index:number){
  if(models[index])return;
  const model=models[index]=new T.Group();
  if(index>=4&&index<=6)return;
  if(index===SHOTGUN_ID){
   shotgun=acquireWorldShotgun();
   model.add(shotgun.object);model.userData.shotgunMotion=shotgun.object.userData.shotgunMotion;
   return;
  }
  if(germanWeaponNames[index]){
   const gun=createGermanWeapon(index);gun.rotation.y=Math.PI;model.add(gun);
   gun.traverse(o=>{if(o instanceof T.Mesh)for(const m of Array.isArray(o.material)?o.material:[o.material])authoredMaterials.add(m);});
  }else if(index===0&&root.userData.fieldUniform){
   // Match the shoulder pocket, breech, handguard and muzzle of the full rifle.
   box(model,-.016,-.026,.155,.044,.076,.26,wood);
   box(model,-.016,.005,-.191,.046,.054,.472,wood);
   box(model,-.016,.037,-.054,.043,.039,.239,metal);
   box(model,-.016,.021,-.517,.038,.036,.204,wood);
   box(model,-.016,.047,-.561,.018,.018,.51,metal);
   box(model,-.016,-.042,-.018,.027,.039,.112,metal);
  }else if(index===1){box(model,0,.018,-.075,.035,.045,.19,metal);box(model,0,-.04,.015,.035,.105,.045,polymer);}
  else{const length=index===0?.95:index===2?.62:.75;box(model,0,.025,-.21,.045,.065,length,metal);box(model,0,-.01,.10,.055,.075,.24,index===0?wood:polymer);box(model,0,-.065,-.025,.035,.13,.045,polymer);if(index>1)box(model,0,-.10,-.16,.04,.20,.07,metal);if(index===3)box(model,0,.09,-.14,.025,.08,.26,polymer);}
  batchWeaponProxy(model);
  if(root.userData.fieldUniform&&index<=3&&!germanWeaponNames[index]){
   const proxy=model.getObjectByName('batched-weapon-proxy');
   if(proxy)proxy.userData.fieldProxyIndex=index;
  }
  model.traverse(o=>{if(o instanceof T.Mesh){geometries.push(o.geometry);for(const material of Array.isArray(o.material)?o.material:[o.material])authoredMaterials.add(material);}});
 }
 const starGeometry=armed?createThrowingStarGeometry():new T.BufferGeometry(),star=new T.Mesh(starGeometry,starMaterial);star.name='held-throwing-star';star.userData.nonAnatomic=true;root.add(star);star.visible=false;
 let previousWeapon=-1,changedAt=-Infinity;
 const humanRig=!!root.getObjectByName('spine01');
 const bearing=kit?.bearing;
 const stock=humanRig&&armed?createStockFit(mount,root.userData.fieldUniform?.36:undefined,bearing):undefined;
 let shouldered=false,shouldersCurrent=false;
 let lastPoseTime=-Infinity,low=0,running=0,ready=0,previousLife=-1;
 const reloadHand=new T.Vector3(),magazine=new T.Vector3();
 let disposed=false;const worldModels=new Map<number,Awaited<ReturnType<typeof acquireWorldWeapon>> & {name:WorldWeapon}>(),pendingModels=new Map<number,WorldWeapon>(),failedModels=new Set<WorldWeapon>();
 function textured(index:number,team:Player['team']){if(typeof window==='undefined')return;const german=germanWeaponNames[index];if(index>3&&(!german||!(german in realisticWeapons)))return;const name:WorldWeapon=german as WorldWeapon??(index===3?'g36':index===1?'luger':index===0?'kar98k':'mp40');if(worldModels.get(index)?.name===name||pendingModels.get(index)===name||failedModels.has(name))return;pendingModels.set(index,name);void acquireWorldWeapon(name).then(asset=>{if(disposed||pendingModels.get(index)!==name){asset.release();return;}const old=worldModels.get(index);if(old){old.object.removeFromParent();old.release();}for(const child of models[index].children)child.visible=false;models[index].add(asset.object);worldModels.set(index,{...asset,name});pendingModels.delete(index);}).catch(()=>{pendingModels.delete(index);failedModels.add(name);});}
 const reset=(arm:SavedArm)=>{arm.upper.quaternion.copy(arm.rest[0]);arm.lower.quaternion.copy(arm.rest[1]);arm.hand.quaternion.copy(arm.rest[2]);};
 const target=new T.Vector3(),pole=new T.Vector3(),forward=new T.Vector3(),handDirection=new T.Vector3(),right=new T.Vector3(),left=new T.Vector3(),offset=new T.Vector3(),localGrip=new T.Vector3();
 function grip(arm:SavedArm,localTarget:T.Vector3,side:number,up=false){
  reset(arm);
  target.copy(localTarget);
  if(shouldersCurrent)target.applyMatrix4(root.matrixWorld);else root.localToWorld(target);
  if(shouldered&&!up&&side>0&&workHands&&(previousWeapon===0||previousWeapon===SHOTGUN_ID)){
   // The wrist follows the raised comb of this stock. Open the elbow
   // along with the shoulder to avoid folding the hand back on itself.
   pole.set(.31+.11*ready+(bearing?.elbow??0)*(1-ready),-.365+.321*ready,.125-.074*running)
    .applyQuaternion(mount.quaternion).add(arm.shoulder);
  }else if(shouldered&&!up){
   pole.copy(arm.shoulder);
   pole.x+=side*(side<0?.21:.255-.045*running);
   if(bearing)pole.x+=side*bearing.elbow*(1-ready)*(1-running);
   pole.y-=.43-.066*ready;pole.z+=side<0?-.19:.042-.08*running;
  }else if(humanRig&&!up)pole.set(side*(side<0?.44:.51),.83-low*.31,side<0?-.21:.06);
  else pole.set(side*.55,1.01-low*.31,.12);
  if(prone){
   pole.x+=(side*(side>0?.36:.465)-pole.x)*prone;
   pole.y+=(-.48-pole.y)*prone;
   pole.z+=((side<0?-.51:-.24)-pole.z)*prone;
  }
  pole.applyMatrix4(root.matrixWorld);solveArm(arm,target,pole,shouldersCurrent);
  const finger=arm.gripFinger;
  if(finger){
   // The IK solver has already refreshed every link up to the elbow.
   propagateJoint(arm.hand,arm.lower);
   updateBelowAncestor(finger,arm.hand);
   handDirection.setFromMatrixPosition(finger.matrixWorld).sub(target.setFromMatrixPosition(arm.hand.matrixWorld));
   if(!shouldersCurrent)root.matrixWorld.decompose(bindPosition,actorRotation,bindScale);
   if(shouldered&&stock)forward.copy(side<0?stock.supportForward:stock.triggerForward);
   else if(humanRig&&!up)forward.set(side<0?.23:-.08,side<0?.49:.06,-.95).applyQuaternion(mount.quaternion);
   else forward.set(0,up?1:arm.finger&&side<0?.6:-.6,up?0:-.8);
   forward.applyQuaternion(actorRotation);
   aimUpdatedBone(arm.hand,handDirection,forward);
   if(!workHands||!shouldered&&!pistolGrip)arm.roll?.apply();
  }
 }
 function gestureHand(arm:SavedArm,side:'armL'|'armR'){
  const suffix=side==='armL'?'.L':'.R',middle=gestureFingers.get('finger3-1'+suffix),middleNext=gestureFingers.get('finger3-2'+suffix),index=gestureFingers.get('finger2-1'+suffix),pinky=gestureFingers.get('finger5-1'+suffix);
  for(const finger of fingers)if(finger.name.endsWith(suffix)){const digit=Number(finger.name[6]),joint=Number(finger.name[8]);finger.rotation.set(digit===3?0:digit===1?joint===1?.7:1.0:joint===1?1.15:joint===2?1.35:.85,0,digit===1?(side==='armL'?.45:-.45):0);}
  if(!middle||!middleNext)return;arm.hand.updateWorldMatrix(true,true);const up=new T.Vector3(0,1,0).applyQuaternion(root.getWorldQuaternion(new T.Quaternion())),finger=middleNext.getWorldPosition(new T.Vector3()).sub(middle.getWorldPosition(new T.Vector3()));aimUpdatedBone(arm.hand,finger,up);
  if(index&&pinky){const across=index.getWorldPosition(new T.Vector3()).sub(pinky.getWorldPosition(new T.Vector3())),normal=across.cross(up).normalize(),wanted=new T.Vector3(0,0,-1).applyQuaternion(root.getWorldQuaternion(new T.Quaternion())),angle=Math.atan2(up.dot(normal.clone().cross(wanted)),normal.dot(wanted)),delta=new T.Quaternion().setFromAxisAngle(up,angle),world=arm.hand.getWorldQuaternion(new T.Quaternion()),parent=arm.hand.parent!.getWorldQuaternion(new T.Quaternion()).invert();arm.hand.quaternion.copy(parent.multiply(delta).multiply(world));arm.hand.updateWorldMatrix(false,true);}
 }
 let pistolGrip=false,prone=0;
 // Keep the last grip for the first part of the fall. Each palm then
 // braces in front of its shoulder and pulls back on alternate steps.
 let carry:Map<T.Object3D,T.Quaternion>|undefined;
 function releaseGrip(){
  if(!workHands)return;
  if(!carry){
   carry=new Map();
   for(const {arm} of workHands){
    for(const bone of [arm.upper,arm.lower,arm.hand.parent!,arm.hand])carry.set(bone,new T.Quaternion());
   }
   for(const digit of fingers)carry.set(digit,new T.Quaternion());
  }
  for(const [bone,q] of carry)q.copy(bone.quaternion);
 }
 function brace(p:Player,phase:number,drive:number){
  if(!workHands||mount.visible||p.heldPart||p.carriedCorpse||p.treatment)return;
  root.updateWorldMatrix(true,false);worldToActor.copy(root.matrixWorld).invert();
  root.matrixWorld.decompose(bindPosition,actorRotation,bindScale);
  const lean=T.MathUtils.smoothstep(prone,.02,.72);
  for(const {arm,roll,fit} of workHands){
   const side=arm===arms.armL?-1:1;
   if(hasLost(p,side<0?'armL':'armR'))continue;
   const haul=side*drive*Math.cos(phase),lift=Math.max(0,side*drive*Math.sin(phase));
   reset(arm);roll?.reset();
   arm.upper.getWorldPosition(arm.shoulder).applyMatrix4(worldToActor);
   const pos=arm.shoulder;
   const y=Math.max(.071+.058*lift,pos.y-.321);
   target.set(side*(.248+.046*lift),y,pos.z-.299+.098*haul-.034*lean).applyMatrix4(root.matrixWorld);
   pole.set(side*.51,pos.y-.55,pos.z+.016).applyMatrix4(root.matrixWorld);
   solveArm(arm,target,pole);
   arm.hand.parent!.updateWorldMatrix(true,false);
   rotation.setFromAxisAngle(axis.set(1,0,0),-.17*lift);
   fit?.(actorRotation,rotation,0,0,0,undefined,'brace');roll?.apply();
  }
  if(lean<1&&carry)for(const [bone,q] of carry)bone.quaternion.slerp(q,1-lean);
 }
 return {mount,brace,releaseGrip,update(p:Player,time:number,now:number,gait?:GaitSample,floorPose?:number){
  prone=floorPose??0;
  shouldered=shouldersCurrent=pistolGrip=false;
  for(const arm of workHands??equippedArms)arm.roll?.reset();
  const gesture=civilian&&p.hp>0&&p.gestureUntil>now&&!isCrawling(p),throwing=p.hp>0&&p.throwAt>now&&p.throwAt-now<=750;
  if(civilian){mount.visible=false;star.visible=false;
   if(gesture){const side=hasLost(p,'armL')?'armR':'armL',arm=arms[side],other=side==='armL'?'armR':'armL';if(arm){grip(arm,new T.Vector3(side==='armL'?-.34:.34,1.37,-.28),side==='armL'?-1:1,true);gestureHand(arm,side);}if(arms[other]&&!hasLost(p,other))grip(arms[other]!,new T.Vector3(other==='armL'?-.23:.23,.86,.02),other==='armL'?-1:1);
   }else{for(const side of ['armL','armR'] as const){const arm=arms[side];if(!arm||hasLost(p,side))continue;const sign=side==='armL'?-1:1,sway=p.hp>0?Math.sin(time*.0065+(side==='armL'?0:Math.PI))*.045:0;grip(arm,new T.Vector3(sign*.24,.85+sway*.12,.015+sway),sign);}
    for(const finger of fingers){const digit=Number(finger.name[6]),joint=Number(finger.name[8]),sign=finger.name.endsWith('.L')?1:-1;finger.rotation.set(digit===1?.18:joint===1?.14:joint===2?.28:.18,0,digit===1?sign*.12:0);}
   }return;
  }
  const available=armCount(p),harvesting=p.treatment?.kind==='harvest';mount.visible=armed&&p.hp>0&&available>0&&!throwing&&p.weapon!==4&&!p.heldPart&&!harvesting;star.visible=throwing&&p.throwAt-now>610&&available>0&&(root.userData.partThrowUntil??0)<now;
  if(harvesting&&p.hp){mount.visible=star.visible=false;const progress=1-(p.treatment!.until-now)/3000,pose=harvestAnimation(progress),clip=sampleCombatHands('interact',progress);for(const side of ['armL','armR'] as const){if(hasLost(p,side))continue;const arm=arms[side];if(!arm)continue;const hand=(side==='armL'?clip?.left:clip?.right)?.clone()??new T.Vector3(side==='armL'?-.19:.19,1.12,-.45);hand.y-=.32-pose.pull*.16;hand.z-=pose.reach*.08-pose.pull*.22;hand.x+=pose.twist*(side==='armL'?-.025:.025);grip(arm,hand,side==='armL'?-1:1);}return;}
  if(p.heldPart&&p.hp){mount.visible=star.visible=false;const remaining=(root.userData.partSwingUntil??0)-now,progress=remaining>0&&remaining<=800?1-remaining/800:0,clip=sampleCombatHands('swing',progress),swing=Math.sin(progress*Math.PI);for(const side of ['armL','armR'] as const){if(hasLost(p,side))continue;const arm=arms[side];if(!arm)continue;const hand=(side==='armL'?clip?.left:clip?.right)?.clone()??new T.Vector3(side==='armL'?-.04:.19,1.13+swing*.15,-.30-swing*.18);grip(arm,hand,side==='armL'?-1:1);}return;}
  if(p.carriedCorpse&&available<2){mount.visible=star.visible=false;const side=hasLost(p,'armL')?'armR':'armL',arm=arms[side];if(arm)grip(arm,new T.Vector3(side==='armL'?-.12:.12,1.28,-.5),side==='armL'?-1:1);return;}
  const throwArm=hasLost(p,'armR')?arms.armL:arms.armR;if(star.visible&&throwArm){throwArm.hand.getWorldPosition(target);root.worldToLocal(target);star.position.copy(target);star.rotation.set(0,Math.PI/2,0);star.scale.setScalar(.65);}
  if(!mount.visible)return;
  ensureModel(p.weapon);
  const distant=root.userData.fieldWeaponProxy&&p.weapon<=3;
  if(!distant)textured(p.weapon,p.team);
  const detailed=worldModels.get(p.weapon)?.object;
  if(detailed&&detailed.visible===!!distant){
   for(const child of models[p.weapon].children)child.visible=child===detailed?!distant:!!distant;
  }
  if(previousWeapon!==p.weapon){
   models[previousWeapon]?.removeFromParent();
   mount.add(models[p.weapon]);
   previousWeapon=p.weapon;changedAt=now;
  }
  const crawl=floorPose===undefined&&isCrawling(p),transition=Math.max(0,1-(now-changedAt)/260),gun=weapons[p.weapon];
  const pistol=gun.kind==='pistol'&&!crawl&&!p.carriedCorpse;
  const singleArm=pistol&&workHands&&available===1?arms[hasLost(p,'armR')?'armL':'armR']:undefined;
  const singleGrip=singleArm?pistolPose(p.weapon):undefined;
  pistolGrip=!!singleGrip||!!root.userData.periodKit&&pistol&&available===2;
  const strike=p.strike?strikeMotion(p.strike,now):undefined;
  const salvo=p.weapon===SHOTGUN_ID&&p.salvoAt!==undefined;
  const sinceShot=now-(salvo?p.salvoAt!:p.fireAt-gun.interval);
  const recoil=strike?0:Math.exp(-Math.max(0,sinceShot)/(salvo?92:75))*Number(p.fireAt>0)*(salvo?1.38:1);
  const blend=previousLife!==p.life||time<=lastPoseTime?1:1-Math.exp(-(time-lastPoseTime)*.016);
  lastPoseTime=time;previousLife=p.life;
  const firing=!!strike||p.fireAt>0&&sinceShot<560&&!p.sprinting;
  const run=gait?.run===undefined?Number(p.sprinting):firing?0:gait.run;
  low+=(Number(p.crouching)-low)*blend;running+=(run-running)*blend;
  ready+=((firing?1:prone*.9)-ready)*blend;
  const reloadProgress=T.MathUtils.clamp(1-(p.reloadAt-now)/Math.max(1,gun.reload),0,1);
  const loading:ShotgunReload|undefined=p.weapon===SHOTGUN_ID?models[p.weapon].userData.shotgunMotion(reloadProgress,p.ammo):undefined;
  const reload=T.MathUtils.smoothstep(reloadProgress,0,.2)*(1-T.MathUtils.smoothstep(reloadProgress,.78,1));
  const breath=humanRig&&!crawl?Math.sin(time*.003)*.005:0;
  if(equippedArms.length){
   root.updateWorldMatrix(true,false);
   worldToActor.copy(root.matrixWorld).invert();
   if(arms.armL?.gripFinger||arms.armR?.gripFinger)root.matrixWorld.decompose(bindPosition,actorRotation,bindScale);
   for(const joint of shoulderPath)joint.updateWorldMatrix(false,false);
   for(const arm of equippedArms)arm.shoulder.setFromMatrixPosition(arm.upper.matrixWorld).applyMatrix4(worldToActor);
   shouldersCurrent=true;
  }
  if(stock&&(root.userData.fieldUniform||kit||p.uniform?.startsWith('foundry-'))&&!crawl&&!p.carriedCorpse&&available===2&&arms.armR&&arms.armL){
   shouldered=stock.pose({player:p,time,gait,running,ready,reload,progress:reloadProgress,prone,loading,
    lower:Math.sin(transition*Math.PI),recoil,breath,strike,
    grip:workHands?(p.weapon===0?millRifleWrist:p.weapon===SHOTGUN_ID?shotgunTriggerWrist:undefined):undefined,
    support:workHands?(p.weapon===0?millSupportWrist:p.weapon===SHOTGUN_ID?shotgunSupportWrist:undefined):undefined},
    arms.armR.shoulder,arms.armL.shoulder,arms.armL.reach,right,left);
  }
  if(singleArm&&singleGrip){
   // Anchor to the surviving shoulder through a flinch, then bring the
   // sight back up. The wrist stays fixed on the actual grip under recoil.
   const side=singleArm===arms.armL?-1:1;
   const lower=1-ready,shock=1-T.MathUtils.smoothstep(now-changedAt,40,530);
   const swing=gait?.sway??0;
   const tilt=p.pitch-.62*lower-.25*running-.32*reload-.26*shock;
   right.set(-side*(.10+.12*ready),Math.sin(tilt),-Math.cos(tilt)).normalize()
    .multiplyScalar(singleArm.reach*(.84+.13*ready-.06*running-.13*reload-.10*shock)).add(singleArm.shoulder);
   right.y+=breath+.012*swing;
   mount.rotation.set(p.pitch-.10*lower-.25*running-.25*reload+.14*recoil-.18*shock,
    side*(.075+.071*lower+.18*reload),side*(.045+.18*reload+.13*shock+.04*swing));
   localGrip.fromArray(singleGrip.wrist);localGrip.x*=side;
   if(strike){
    rotateStrike(mount,strike);
    right.x+=strike.across;right.y+=strike.height;right.z-=strike.advance*.35;
    right.sub(singleArm.shoulder).clampLength(0,singleArm.reach).add(singleArm.shoulder);
   }
   mount.position.copy(right).sub(localGrip.applyQuaternion(mount.quaternion));
   mount.updateMatrix();
  }else if(!shouldered){
   const carry=crawl?0:(1-.87*ready)*(1-.55*reload);
   const swing=gait?carry*gait.sway:humanRig?running*Math.sin(time*.011):0;
   const rise=gait?carry*gait.lift:swing;
   const twist=gait?carry*gait.twist:swing;
   const across=humanRig&&!crawl&&!hasLost(p,'armL')&&!hasLost(p,'armR')?(1-ready)*(1-.55*running):0;
   const height=1.19-.31*low-.16*running+.115*ready-.06*reload+breath+.023*rise+.055*across;
   mount.position.set((hasLost(p,'armR')?-.14:.14)+.025*swing-.041*across,crawl?1.48:height,(crawl?.06:-.26)+recoil*.035);
   if(prone&&equippedArms.length){
    const shoulder=equippedArms[0].shoulder;
    mount.position.y+=(shoulder.y+.026-mount.position.y)*prone;
    mount.position.z+=(shoulder.z-.345-mount.position.z)*prone;
   }
   mount.position.y-=Math.sin(transition*Math.PI)*.12;
   mount.rotation.set((crawl?Math.PI/2:0)+p.pitch-.28*running-.25*reload+recoil*.055-.19*across,
    .28*running+.08*twist+.56*across,.22*reload+.08*running+(gait?.034*swing:0));
   if(strike)poseStrike(mount,strike);
   // IK targets must match this frame's weapon pose.
   mount.updateMatrix();
   const missingRight=hasLost(p,'armR'),supportZ=weapons[p.weapon].kind==='pistol'?-.025:-.22;
   // The target joint is the wrist, a palm length behind the actual grip.
   const gripPoint=(out:T.Vector3,main:boolean)=>{
    if(humanRig&&!crawl)return out.set(main?.011:-.027,main?-.009:-.043,(main?.035:supportZ)+.063).applyMatrix4(mount.matrix);
    return out.set(0,main?.025:.015,main?.035:supportZ).applyMatrix4(mount.matrix);
   };
   for(let iteration=0;iteration<4;iteration++){
    let adjusted=false;
    for(const side of gripOrder){
     const arm=arms[side];
     if(!arm||hasLost(p,side)||p.carriedCorpse&&side==='armL')continue;
     const mainGrip=side==='armR'||missingRight;
     gripPoint(localGrip,mainGrip);
     offset.copy(arm.shoulder).sub(localGrip);
     const distance=offset.length();
     if(distance>arm.reach){
      mount.position.addScaledVector(offset,(distance-arm.reach)/distance);
      // Reach constraints move the mount without changing its orientation or scale.
      mount.matrix.setPosition(mount.position);
      adjusted=true;
     }
    }
    if(!adjusted)break;
   }
   gripPoint(right,true);gripPoint(left,false);
   if(humanRig&&reload&&!crawl&&!hasLost(p,'armR')&&!hasLost(p,'armL')){
    // The support hand leaves the fore-end, draws from the belt, seats the magazine and regrips.
    reloadHand.set(-.128,1.01-.31*low,-.244);
    magazine.set(0,-.074,-.068).applyMatrix4(mount.matrix);
    reloadHand.lerp(magazine,T.MathUtils.smoothstep(reloadProgress,.34,.61));
    reloadHand.y+=.024*Math.sin(Math.PI*T.MathUtils.smoothstep(reloadProgress,.60,.75));
    left.lerp(reloadHand,reload);
   }
  }
  for(const side of gripOrder){if(hasLost(p,side))continue;const arm=arms[side];if(arm){let point=side==='armR'||hasLost(p,'armR')?right:left;if(p.carriedCorpse&&side==='armL'){const clip=sampleCombatHands('carry',(time/1800)%1);point=clip?.left.clone().lerp(new T.Vector3(-.12,1.28,-.48),.65)??new T.Vector3(-.12,1.28,-.48);}grip(arm,point,side==='armL'?-1:1);}}
  if((shouldered||pistolGrip)&&workHands){
   for(const hand of workHands){
    if(singleArm&&singleArm!==hand.arm)continue;
    const stockPalm=p.weapon===0?'rifle':p.weapon===SHOTGUN_ID?'shotgun':undefined;
    hand.fit?.(actorRotation,mount.quaternion,ready,reload,reloadProgress,stockPalm,singleGrip,loading);
    hand.roll?.apply();
   }
  }else for(const {bone,x,z} of gripFingers){
   const pose=bone.rotation;
   if(pose.x!==x||pose.y!==0||pose.z!==z)pose.set(x,0,z);
  }
  for(const finger of bonusFingers)finger.bone.quaternion.copy(finger.rest).multiply(rotation.setFromAxisAngle(axis.set(0,0,1),finger.angle));
 },dispose(){disposed=true;mount.removeFromParent();star.removeFromParent();shotgun?.release();for(const entry of worldModels.values())entry.release();worldModels.clear();for(const geometry of geometries)geometry.dispose();starGeometry.dispose();for(const material of authoredMaterials)material.dispose();for(const material of [metal,wood,polymer,starMaterial])material.dispose();}};
}
