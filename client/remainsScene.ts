import * as T from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {createAnatomy} from './anatomy';
import {bodySupports,type BodySupports,type createContactShadows} from './contactShadows';
import {createHeldLimb,limbGrip} from './heldLimb';
import type {GoreLevel} from './gameSettings';
import {createLimbMotion,floorProjection,orientLimb,prepareLimbRest,type LimbDrops} from './millLimbMotion';
import {privateLimbGeometry} from './passiveLimb';
import {prepareMillFabric} from './millStains';
import {setWoundDetail} from './woundSurfaces';
import {loadHuman,createHuman} from './humanoid';
import {foundryVariant} from './foundryFighter';
import {makePlayer,type Player,type Snapshot} from '../shared/game';
import {eyePosition,hasLost,limbBits} from '../shared/injuries';
import type {MapId} from '../shared/world';
import {corpseHeadPoint,proneOffset,type Corpse,type BodyPartItem,type AidTent} from '../shared/remains';
import type {UniformId} from '../shared/uniforms';
import {solveArm,type ArmChain} from './actorEquipment';
import {harvestAnimation} from './remainsAnimation';
import {getWorld,ground} from '../shared/world';
export {harvestAnimation} from './remainsAnimation';

export type RemainsInteraction={id:string;label:string;alternateId?:string;alternateLabel?:string};
const yAxis=new T.Vector3(0,1,0),fall=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),Math.PI/2);
export function corpseQuaternion(yaw:number,carried=false,target=new T.Quaternion()){target.setFromAxisAngle(yAxis,yaw);if(!carried)target.multiply(fall);return target;}
function placeBody(root:T.Group,corpse:Corpse,lift:number,progress=1){
 root.position.set(corpse.x,corpse.y+lift,corpse.z);
 root.quaternion.setFromAxisAngle(yAxis,corpse.yaw);
 if(corpse.prone)root.translateZ(proneOffset*progress);
 root.rotateX((corpse.prone?-1:1)*progress*Math.PI/2);
}
export function remainsInteraction(snapshot:Snapshot,p:Player,yaw:number):RemainsInteraction|undefined{
 if(!p.hp||p.treatment)return;const eye=eyePosition(p),candidates:{distance:number;interaction:RemainsInteraction}[]=[];
 const nearby=(q:{x:number;y:number;z:number},range=2.7)=>{const dx=q.x-eye.x,dz=q.z-eye.z,distance=Math.hypot(dx,q.y+.5-eye.y,dz);return distance<range&&dx*-Math.sin(yaw)+dz*-Math.cos(yaw)>-.1?distance:Infinity;};
 if(p.carriedCorpse){const corpse=snapshot.corpses.find(c=>c.id===p.carriedCorpse),patient=corpse&&snapshot.players.find(q=>q.id===corpse.sourceId);if(snapshot.operation.config.kind==='coop'&&corpse?.team===p.team&&patient&&!patient.hp&&patient.life===corpse.sourceLife)for(const tent of snapshot.aidTents)if(tent.team===p.team&&Number.isFinite(nearby(tent)))return {id:`tent:deposit:${tent.id}`,label:`${corpse.name} im Erste-Hilfe-Zelt versorgen`};return {id:'corpse:drop',label:'Leiche ablegen'};}
 for(const part of snapshot.bodyParts){if(part.state!=='ground'||part.carrierId)continue;const distance=nearby(part);if(Number.isFinite(distance))candidates.push({distance,interaction:{id:`part:pickup:${part.id}`,label:`${part.part==='head'?'Kopf':part.part.startsWith('arm')?'Arm':'Bein'} von ${part.name} als Waffe aufnehmen`}});}
 for(const corpse of snapshot.corpses){if(corpse.carrierId||corpse.medicalUntil||corpse.harvesterId)continue;const distance=nearby(corpse);if(!Number.isFinite(distance))continue;const interaction:RemainsInteraction={id:`corpse:carry:${corpse.id}`,label:`${corpse.name} tragen · Leichenschild`};if(!(corpse.lost&1)){interaction.alternateId=`corpse:harvest:${corpse.id}`;interaction.alternateLabel='Kopf abreißen · 3 s';}candidates.push({distance,interaction});}
 return candidates.sort((a,b)=>a.distance-b.distance)[0]?.interaction;
}
type Template={human:ReturnType<typeof createHuman>;anatomy:ReturnType<typeof createAnatomy>};
function appearance(uniform:UniformId,resident:boolean,id:string){
 if(resident)return id;
 const portrait=uniform.startsWith('foundry-')||uniform==='de-panzer'||uniform==='de-greatcoat'||uniform==='fr-alpine'||uniform==='fr-liberation';
 return portrait?foundryVariant(id):'';
}
type CorpseVisual={root:T.Group;body?:T.Group;head?:T.Group;neck?:T.Object3D;headRest?:T.Vector3;headQuaternion?:T.Quaternion;lost:number;loading:boolean;groundLift?:number;wasCarried?:boolean;droppedAt?:number;contacts?:BodySupports};
type PartVisual={root:T.Group;body?:T.Group;length:number;loading:boolean;strike?:number;event?:string;grasp?:ReturnType<typeof limbGrip>;motion?:ReturnType<typeof createLimbMotion>};
// Start each heavy slice after a paint opportunity. Zero-delay timers alone can
// run several template stages between two displayed frames.
const nextTurn=()=>new Promise<void>(resolve=>{
 if(typeof requestAnimationFrame==='function'&&!document.hidden)requestAnimationFrame(()=>setTimeout(resolve,0));
 else setTimeout(resolve,0);
});
/** The offscreen rig is held still for the whole bake. Reuse the same bone
 * matrices for positions and normals while retaining Three's bind-space math. */
function frozenSkin(mesh:T.SkinnedMesh){
 const matrices=mesh.skeleton.bones.map((bone,i)=>new T.Matrix4().multiplyMatrices(bone.matrixWorld,mesh.skeleton.boneInverses[i]));
 const indices=new T.Vector4(),weights=new T.Vector4(),base=new T.Vector3(),weighted=new T.Vector3();
 const {skinIndex,skinWeight}=mesh.geometry.attributes;
 return {
  vertex(i:number){
   indices.set(skinIndex.getX(i),skinIndex.getY(i),skinIndex.getZ(i),skinIndex.getW(i));
   weights.set(skinWeight.getX(i),skinWeight.getY(i),skinWeight.getZ(i),skinWeight.getW(i));
  },
  transform(point:T.Vector3){
   base.copy(point).applyMatrix4(mesh.bindMatrix);point.set(0,0,0);
   for(let i=0;i<4;i++){
    const weight=weights.getComponent(i);
    if(weight)point.addScaledVector(weighted.copy(base).applyMatrix4(matrices[indices.getComponent(i)]),weight);
   }
   point.applyMatrix4(mesh.bindMatrixInverse);
  },
 };
}
/** Bake one settled pose; persistent corpses do not retain an animation mixer or live skeleton. */
export async function freezeRemains(root:T.Group,alive:()=>boolean=()=>true){
 root.updateWorldMatrix(true,true);
 const frozen=new T.Group(),inverse=root.matrixWorld.clone().invert(),meshes:T.Mesh[]=[];
 const v=new T.Vector3(),normal=new T.Vector3(),restNormal=new T.Vector3(),posed=new T.Vector3();
 let deadline=performance.now()+3;
 root.traverse(o=>{
  if(!(o instanceof T.Mesh)||o.geometry.drawRange.count===0)return;
  for(let parent:T.Object3D|null=o;parent;parent=parent.parent){
   if(!parent.visible&&!(parent===o&&o.name.startsWith('wicking-')))return;
   if(parent.name==='held-weapon'||parent.name==='held-throwing-star')return;
   if(parent===root)break;
  }
  meshes.push(o);
 });
 for(const mesh of meshes){
  if(!alive())break;
  const source=mesh.geometry,position=source.getAttribute('position'),normals=source.getAttribute('normal');
  if(!position)continue;
  const geometry=source.clone(),out=geometry.getAttribute('position'),outNormal=geometry.getAttribute('normal');
  const matrix=new T.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld),normalMatrix=new T.Matrix3().getNormalMatrix(matrix);
  const skin=mesh instanceof T.SkinnedMesh?frozenSkin(mesh):undefined;
  for(let i=0;i<position.count;i++){
   if(i%128===0&&performance.now()>=deadline){
    await nextTurn();deadline=performance.now()+3;
    if(!alive()){geometry.dispose();frozen.name='frozen-corpse';return frozen;}
   }
   if(skin){
    // The base implementation includes morph targets before applying the skeleton.
    T.Mesh.prototype.getVertexPosition.call(mesh,i,v);skin.vertex(i);skin.transform(v);
   }else mesh.getVertexPosition(i,v);
   posed.copy(v);v.applyMatrix4(matrix);out.setXYZ(i,v.x,v.y,v.z);
   if(normals&&outNormal){
    normal.fromBufferAttribute(normals,i);
    if(skin){
     normal.multiplyScalar(.001).add(restNormal.fromBufferAttribute(position,i));
     skin.transform(normal);normal.sub(posed);
    }
    normal.applyNormalMatrix(normalMatrix).normalize();outNormal.setXYZ(i,normal.x,normal.y,normal.z);
   }
  }
  geometry.deleteAttribute('skinIndex');geometry.deleteAttribute('skinWeight');
  geometry.computeBoundingBox();geometry.computeBoundingSphere();
  const object=new T.Mesh(geometry,mesh.material);
  object.castShadow=!mesh.name.startsWith('wicking-');object.receiveShadow=true;
  object.visible=mesh.visible;object.name=mesh.name;frozen.add(object);
  if(mesh.name.startsWith('tissue-')&&mesh.parent?.name.startsWith('wound-')){
   // The geometry is now in body space. Keep the matching local frame
   // for the last pulses during the handover from the falling skeleton.
   const origin=new T.Object3D();
   origin.name=mesh.parent.name;origin.userData.radius=mesh.parent.userData.radius;
   origin.matrix.multiplyMatrices(inverse,mesh.parent.matrixWorld);
   origin.matrix.decompose(origin.position,origin.quaternion,origin.scale);
   object.add(origin);
  }
 }
 // Both baked meshes use body coordinates. The neck lining must follow
 // the cut surface's visibility when this template also wears its head.
 const neck=frozen.getObjectByName('tissue-head'),rim=frozen.getObjectByName('lining-head');
 if(neck&&rim)neck.add(rim);
 const dye=frozen.getObjectByName('wicking-head');
 if(neck&&dye)neck.add(dye);
 frozen.name='frozen-corpse';return frozen;
}
function disposeGeometry(root:T.Group,materials=false){
 const geometries=new Set<T.BufferGeometry>(),owned=new Set<T.Material>();
 const shared=root.userData.sharedRemainsResources;
 root.traverse(o=>{
  if(!(o instanceof T.Mesh))return;
  if(!shared||privateLimbGeometry(o.geometry))geometries.add(o.geometry);
  if(!shared&&materials)for(const m of Array.isArray(o.material)?o.material:[o.material])owned.add(m);
 });
 for(const geometry of geometries)geometry.dispose();
 for(const material of owned)material.dispose();
 root.removeFromParent();
}
function layer(root:T.Object3D,value:number){root.traverse(o=>o.layers.set(value));}
// One shared, mipmapped cotton weave for the two shelters. Four stitched
// panels span the same horizontal range as the pleats in the side geometry.
function shelterCanvas(){
 const size=512,data=new Uint8Array(size*size*4);
 let seed=3847;
 for(let row=0;row<size;row++)for(let col=0;col<size;col++){
  const u=col/size,v=row/size;
  const grain=(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const stripe=Math.min(col%128,128-col%128);
  const fold=Math.cos(8*Math.PI*u+.25*Math.sin(v*9));
  const wrinkle=Math.sin(117*u+v*9+2*Math.cos(v*6))+Math.cos(182*u-v*16);
  const stain=.5+.24*Math.cos(33*u+9*v)+.26*Math.sin(47*u-14*v);
  const dirt=1-T.MathUtils.smoothstep(v,.04,.16+.28*stain);
  const seam=stripe<2?-.31:stripe===3?.17:stripe<6?-.12:0;
  const light=(1-.12*fold+seam+.04*wrinkle+.22*(grain-.5)+.028*((row+col)%2))
   *(v<.094?.48:v<.103?1.18:1)*(1-.37*dirt)*(1-.22*stain);
  data.set([153*light,139*light,103*light,255],(row*size+col)*4);
 }
 const weave=new T.DataTexture(data,size,size);
 weave.colorSpace=T.SRGBColorSpace;weave.generateMipmaps=true;
 weave.minFilter=T.LinearMipmapLinearFilter;weave.magFilter=T.LinearFilter;
 weave.anisotropy=4;weave.name='foundry-tent-canvas';weave.needsUpdate=true;
 return weave;
}

export function createRemainsScene(scene:T.Scene,camera:T.PerspectiveCamera,weapon:T.Group,map:MapId,actor:(id:string)=>T.Group|undefined,drops?:LimbDrops,shadows?:Pick<ReturnType<typeof createContactShadows>,'body'|'support'>){
 const footprints=new WeakMap<T.Group,BodySupports>();
 let reducedGore=false;
 let canvas:T.DataTexture|undefined;
 const root=new T.Group();root.name='persistent-remains';scene.add(root);const firstPerson=new T.Group();firstPerson.name='held-bodypart-view';firstPerson.layers.set(1);weapon.add(firstPerson);
 const held=createHeldLimb(firstPerson),gripAxis=new T.Vector3(),vertical=new T.Vector3(0,1,0);
 let inspectBlend=0,motionTime=0,lastDraw:number|undefined;
 const corpses=new Map<string,CorpseVisual>(),parts=new Map<string,PartVisual>(),tents=new Map<string,T.Group>(),templates=new Map<string,Promise<Template>>(),bodyTemplates=new Map<string,T.Group>(),partTemplates=new Map<string,{body:T.Group;length:number}>();let snapshot:Snapshot|null=null,receivedAt=0,match='',stopped=false,queue:Promise<void>=Promise.resolve(),harvestMix=0;
 const lastPartThrow=new Map<string,number>(),geometry=new Set<T.BufferGeometry>(),material=new Set<T.Material>(),target=new T.Vector3(),look=new T.Vector3(),rotation=new T.Quaternion(),cameraTarget=new T.Quaternion();
 const schedule=(job:()=>Promise<void>)=>{return queue=queue.then(async()=>{await nextTurn();if(!stopped)await job();}).catch(error=>{if(!stopped)console.warn('Remains visual unavailable',error);});};
 const template=(uniform:UniformId,team:Player['team'],resident=false,sourceId='remains-template',prone=false)=>{const key=`${uniform}:${team}:${resident}:${appearance(uniform,resident,sourceId)}`+(prone?':prone':'');let promise=templates.get(key);if(!promise){promise=loadHuman(uniform,resident,map).then(async data=>{const material=new T.MeshStandardMaterial({color:resident?'#494a3e':'#303c30'}),human=createHuman(data,team,map,material,uniform,resident,sourceId,'remains');material.dispose();await nextTurn();human.group.rotation.set(0,0,0);const anatomy=createAnatomy(human.group);const p=makePlayer(sourceId,'Vorlage',team);Object.assign(p,{x:0,z:0,yaw:0,hp:0,prone,uniform,kind:resident?'resident':'human'});human.update(p,0,1/60,0);human.group.updateWorldMatrix(true,true);const chains=human.group.userData.armChains as Partial<Record<'armL'|'armR',ArmChain>>;if(!human.group.userData.articulatedFall)for(const side of ['armL','armR'] as const){const chain=chains?.[side];if(chain)solveArm(chain,new T.Vector3(side==='armL'?-.22:.22,.78,.02),new T.Vector3(side==='armL'?-.4:.4,1,.16));}human.group.updateWorldMatrix(true,true);await nextTurn();return {human,anatomy};});templates.set(key,promise);}return promise;};
 const clear=()=>{held.release();inspectBlend=0;motionTime=0;lastDraw=undefined;for(const c of corpses.values()){if(c.body)disposeGeometry(c.body);if(c.head)disposeGeometry(c.head,true);c.root.removeFromParent();}for(const part of parts.values()){if(part.body)disposeGeometry(part.body,true);part.root.removeFromParent();}corpses.clear();parts.clear();firstPerson.clear();};
 // A normal fall and a separated head share the same body mesh. Prepare
 // that common pose once per appearance. Extra limb masks remain lazy.
 type Look=Pick<Player,'kind'|'uniform'|'team'>;
 const style=(p:Look,id:string)=>`${p.uniform}:${p.team}:${p.kind}:${appearance(p.uniform,p.kind==='resident',id)}`;
 async function settledPose(source:Template,key:string,lost:number,alive:()=>boolean){
  const mask=lost|1,bodyKey=key+':'+mask,headKey=key+':attached-head';
  let body=bodyTemplates.get(bodyKey),head=partTemplates.get(headKey)?.body;
  const attached=!(lost&1);
  if(!body||attached&&!head){
   source.anatomy.setLost(mask);source.human.group.updateWorldMatrix(true,true);
  }
  if(!body){
   body=await freezeRemains(source.human.group,alive);
   if(!alive()){disposeGeometry(body);return;}
   bodyTemplates.set(bodyKey,body);
   await nextTurn();if(!alive())return;
  }
  if(attached&&!head){
   head=source.anatomy.detach('head');
   if(head){
    const closure=head.getObjectByName('wound-head');if(closure)closure.visible=false;
    partTemplates.set(headKey,{body:head,length:.35});
   }
  }
  return {body,head:attached?head:undefined};
 }
 // A body resting on horizontal ground only rotates about world Y.
 // That yaw cannot change the vertical support of the same settled pose.
 const heights=new WeakMap<T.Group,{attached:number;separated:number;reduced:boolean}>();
 function measureRest(body:T.Group,head:T.Group){
  const rest=new T.Group();
  rest.quaternion.copy(fall);
  const surface=body.clone(true),portrait=head.clone(true);
  rest.add(surface,portrait);setWoundDetail(rest,reducedGore);
  const neck=surface.getObjectByName('tissue-head');
  if(neck)neck.visible=false;
  const attached=.012-floorProjection(rest);
  if(neck)neck.visible=true;
  portrait.visible=false;
  heights.set(body,{attached,separated:.012-floorProjection(rest),reduced:reducedGore});
 }
 function prepareFoundry(){
  if(!snapshot||map!=='foundry'||stopped)return Promise.resolve();
  const roster=snapshot.players.filter(p=>p.kind!=='resident'&&p.uniform.startsWith('foundry-'));
  const unique=new Map(roster.map(p=>[style(p,p.id),p]));
  if(!unique.size)return Promise.resolve();
  // Share the queue with live bakes; an incoming kill takes priority.
  // Never pose the same template twice while a frame-sliced bake reads it.
  const loading=()=>!stopped&&!corpses.size&&!parts.size;
  return schedule(async()=>{
   for(const [key,p] of unique){
    if(!loading())return;
    const limbs=['armR','armL','legR','legL'] as const;
    if(bodyTemplates.has(key+':1')&&partTemplates.has(key+':attached-head')&&
       limbs.every(part=>partTemplates.has(key+':'+part)))continue;
    const source=await template(p.uniform,p.team,false,p.id);
    if(!loading())return;
    await nextTurn();if(!loading())return;
    const pose=await settledPose(source,key,0,loading);
    if(!loading())return;
    if(pose?.head){prepareMillFabric(pose.body,true);measureRest(pose.body,pose.head);}
    await nextTurn();
    if(!loading())return;
    // Prepare the uniform fallback used when joining mid-flight. A fresh
    // release still captures the player's live posture on the exact frame.
    source.anatomy.setLost(0);
    for(const part of limbs){
     const id=key+':'+part;
     if(partTemplates.has(id))continue;
     const body=source.anatomy.detach(part);
     if(!body)continue;
     const length=orientLimb(body,{part});
     prepareLimbRest(body,part);
     partTemplates.set(id,{body,length});
     await nextTurn();if(!loading())return;
    }
   }
  });
 }
 const buildCorpse=(corpse:Corpse,visual:CorpseVisual)=>schedule(async()=>{
  const alive=()=>!stopped&&corpses.get(corpse.id)===visual;
  if(!alive())return;
  const source=await template(corpse.uniform,corpse.team,corpse.kind==='resident',corpse.sourceId,corpse.prone);
  if(!alive())return;
  const latest=snapshot?.corpses.find(c=>c.id===corpse.id);if(!latest)return;
  const key=style(latest,latest.sourceId)+(latest.prone?':prone':'');
  const pose=await settledPose(source,key,latest.lost,alive);
  if(!pose||!alive())return;
  const body=pose.body.clone(true);body.userData.sharedRemainsResources=true;setWoundDetail(body,reducedGore);
  if(shadows){
   visual.contacts=footprints.get(source.human.group)??bodySupports(source.human.group,true);
   footprints.set(source.human.group,visual.contacts);
  }
  if(visual.body)disposeGeometry(visual.body);
  visual.body=body;visual.neck=body.getObjectByName('tissue-head');if(visual.neck)visual.neck.visible=!!(latest.lost&1);visual.root.add(body);
  if(pose.head&&!visual.head){
   const head=pose.head.clone(true);head.userData.sharedRemainsResources=true;
   visual.head=head;visual.headRest=head.position.clone();visual.headQuaternion=head.quaternion.clone();
   visual.root.add(head);setWoundDetail(head,reducedGore);
  }
  visual.lost=latest.lost;visual.loading=false;visual.root.position.set(0,0,0);
  placeBody(visual.root,latest,0);if(visual.head)visual.head.visible=!(latest.lost&1);visual.root.updateWorldMatrix(true,true);
  const support=heights.get(pose.body);
  visual.groundLift=support?.reduced===reducedGore?(pose.head?support.attached:support.separated):latest.y+.012-floorProjection(visual.root);
  placeBody(visual.root,latest,visual.groundLift);visual.root.updateWorldMatrix(true,false);
 });
 const attachPart=(visual:PartVisual,item:BodyPartItem,body:T.Group,length:number,center?:T.Vector3)=>{
  setWoundDetail(body,reducedGore);
  visual.length=length;visual.body=body;visual.root.add(body);
  if(visual.root.parent===firstPerson)layer(visual.root,1);
  body.updateMatrix();
  visual.grasp=limbGrip(body,item,length);
  visual.motion=createLimbMotion(visual.root,body,item,center,drops,shadows?.support);visual.loading=false;
 };
 const buildPart=(item:BodyPartItem,visual:PartVisual)=>{
  // Use the source's actual skin and appearance immediately on separation.
  // Never borrow a respawned actor or a different life for a late snapshot.
  const sourceActor=actor(item.sourceId)?.parent?.userData;
  if(item.state==='flying'&&!item.throwerId&&sourceActor?.life===item.sourceLife&&
   snapshot&&snapshot.now-item.spawnedAt<240){
   const anatomy=sourceActor.anatomy as ReturnType<typeof createAnatomy>|undefined;
   const body=anatomy?.detach(item.part);
   if(body){
    const center=body.position.clone();
    attachPart(visual,item,body,orientLimb(body,item),center);
    return;
   }
  }
  schedule(async()=>{
   const key=`${item.uniform}:${item.team}:${item.kind}:${appearance(item.uniform,item.kind==='resident',item.sourceId)}:${item.part}`;
   let prototype=partTemplates.get(key);
   if(!prototype){
    const source=await template(item.uniform,item.team,item.kind==='resident',item.sourceId);
    await nextTurn();
    if(stopped||parts.get(item.id)!==visual)return;
    source.anatomy.setLost(0);
    const body=source.anatomy.detach(item.part);
    if(!body){visual.loading=false;return;}
    prototype={body,length:orientLimb(body,item)};
    partTemplates.set(key,prototype);
   }
   if(stopped||parts.get(item.id)!==visual)return;
   const body=prototype.body.clone(true);
   body.userData.sharedRemainsResources=true;
   attachPart(visual,item,body,prototype.length);
  });
 };
 const tent=(t:AidTent)=>{
  const group=new T.Group();group.name='first-aid-tent';
  const cloth=new T.MeshStandardMaterial({color:'#d2cbb0',roughness:.9,side:T.DoubleSide});
  const metal=new T.MeshStandardMaterial({color:'#4c5847',roughness:.7});
  const cross=new T.MeshStandardMaterial({color:'#386d52',roughness:.8});
  const mill=map==='foundry';
  if(mill){
   canvas??=shelterCanvas();
   cloth.color.setHex(0xffffff);cloth.map=cloth.bumpMap=canvas;cloth.bumpScale=.003;
   metal.color.setHex(0x41392d);metal.metalness=.45;cross.color.setHex(0x165538);
  }
  const pieces=new Map<T.Material,T.BufferGeometry[]>([[metal,[]],[cloth,[]],[cross,[]]]);
  const box=(x:number,y:number,z:number,w:number,h:number,d:number,m:T.Material,roll=0)=>{
   const g=new T.BoxGeometry(w,h,d);
   if(roll)g.rotateZ(roll);
   g.translate(x,y,z);
   pieces.get(m)!.push(g);
  };
  box(0,.06,0,4.3,.12,4.4,metal);
  function canvasPanel(points:number[],uv:number[],indices:number[]){
   const g=new T.BufferGeometry();
   g.setAttribute('position',new T.Float32BufferAttribute(points,3));
   g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
   g.setIndex(indices);g.computeVertexNormals();pieces.get(cloth)!.push(g);
  }
  // Four stitched widths run from eave to groundsheet. The seams stay taut;
  // the cloth between them bellies towards the outside and sags at the hem.
  for(const side of [-1,1]){
   const points:number[]=[],uv:number[]=[],indices:number[]=[];
   for(let col=0;col<=12;col++){
    const z=-2.1+4.2*col/12,fullness=col%3===0?0:Math.sin(Math.PI*(col%3)/3);
    const bay=Math.floor(col/3),lean=(bay%2===0?1:-1)*side;
    for(const [row,height] of [0,.28,.69,1].entries()){
     const belly=[.009,.035,.047,0][row]*fullness;
     const x=side*(1.99+belly*(1+.12*lean));
     const y=.14+height*2.26-.025*(1-height)*fullness;
     points.push(x,y,z+lean*.026*fullness*Math.sin(height*Math.PI));
     uv.push(col/12,height);
     if(col<12&&row<3){
      const a=col*4+row;
      if(side>0)indices.push(a,a+1,a+4,a+1,a+5,a+4);
      else indices.push(a,a+4,a+1,a+1,a+4,a+5);
     }
    }
   }
   canvasPanel(points,uv,indices);
  }
  // The green cross lies just in front of the front valance. Even its lowest
  // point clears the entry, leaving the treatment cot visible through the door.
  {
   const points:number[]=[],uv:number[]=[],indices:number[]=[];
   for(const [i,x] of [-2,-1,0,1,2].entries()){
    const edge=Math.abs(x)/2;
    points.push(x,1.96+.18*edge*edge,-2.083,x,3.04-.80*edge,-2.096);
    uv.push(i/4,mill?.48:0,i/4,1);
    if(i<4){const a=i*2;indices.push(a,a+1,a+2,a+2,a+1,a+3);}
   }
   canvasPanel(points,uv,indices);
  }
  box(0,1.2,2.05,4,2.4,.05,cloth);
  for(const side of [-1,1]){
   box(side,2.65,0,2.28,.05,4.4,cloth,side*-.38);
   box(side*1.95,1.25,-2.1,.07,2.5,.07,metal);
   if(mill){
    box(side*1.99,2.254,0,.068,.07,4.44,metal);
    box(side,2.66,-2.16,2.29,.072,.062,metal,side*-.38);
    box(side*1.95,.32,-2.1,.105,.23,.106,metal);
    for(let i=0;i<5;i++){
     box(side*2.013,1.19,i*1.05-2.1,.04,2.25,.04,metal);
     box(side*2.02,.29,i*1.05-2.1,.062,.1,.087,metal);
    }
    // Gather both front flaps against the posts, clear of the entrance.
    for(let i=0;i<5;i++){
     const x=side*(1.38+i*.122);
     box(x,1.09,-2.088-.035*(i%2),.156,1.984,.095,cloth,side*.018*i);
    }
    box(side*1.64,1.14,-2.185,.68,.069,.044,metal);
   }
  }
  if(mill)box(0,3.085,0,.083,.086,4.45,metal);
  box(0,2.3,-2.12,.16,.62,.04,cross);
  box(0,2.3,-2.13,.62,.16,.04,cross);
  box(0,.53,.3,1.1,.12,2.1,cloth);
  for(const x of [-.45,.45])for(const z of [-.5,1.1])box(x,.29,z,.05,.5,.05,metal);
  for(const [m,parts] of pieces){
   const merged=mergeGeometries(parts)!;
   for(const piece of parts)piece.dispose();
   geometry.add(merged);material.add(m);
   const mesh=new T.Mesh(merged,m);
   mesh.castShadow=mesh.receiveShadow=true;
   group.add(mesh);
  }
  group.position.set(t.x,t.y,t.z);root.add(group);return group;
 };
 return {
  sync(s:Snapshot,at=performance.now()){snapshot=s;receivedAt=at;if(match!==s.matchId){clear();match=s.matchId;}for(const c of s.corpses){let visual=corpses.get(c.id);if(!visual){visual={root:new T.Group(),lost:-1,loading:true};visual.root.name=c.id;root.add(visual.root);corpses.set(c.id,visual);buildCorpse(c,visual);}else if((visual.lost|1)!==(c.lost|1)&&!visual.loading){visual.loading=true;buildCorpse(c,visual);}}
   for(const [id,visual]of corpses)if(!s.corpses.some(c=>c.id===id)){if(visual.body)disposeGeometry(visual.body);if(visual.head)disposeGeometry(visual.head,true);visual.root.removeFromParent();corpses.delete(id);}
   for(const p of s.bodyParts)if(!parts.has(p.id)){const visual={root:new T.Group(),length:.45,loading:true};visual.root.name=p.id;root.add(visual.root);parts.set(p.id,visual);buildPart(p,visual);}
   for(const [id,visual]of parts)if(!s.bodyParts.some(p=>p.id===id)){if(visual.root.parent===firstPerson)held.release();if(visual.body)disposeGeometry(visual.body,true);visual.root.removeFromParent();parts.delete(id);}
   for(const t of s.aidTents)if(!tents.has(t.id))tents.set(t.id,tent(t));for(const [id,group]of tents)if(!s.aidTents.some(t=>t.id===id)){group.removeFromParent();tents.delete(id);}
   for(const event of s.events){
    if(event.type==='part-throw')lastPartThrow.set(event.id,s.now+900);
    if(event.type!=='part-melee'||!event.target)continue;
    const part=parts.get(event.target),key=event.eventId??event.id+':'+s.now;
    if(part&&part.event!==key){part.strike=motionTime;part.event=key;}
   }
  },
  prepareFoundry,
  interaction(p:Player,yaw:number){return snapshot?remainsInteraction(snapshot,p,yaw):undefined;},
  isReady(id:string){const visual=corpses.get(id);return !!visual?.body&&visual.root.visible;},
  airborneSocket(id:string,life:number,part:string){
   const item=snapshot?.bodyParts.find(p=>p.sourceId===id&&p.sourceLife===life&&p.part===part&&
    p.state==='flying'&&!p.throwerId&&!p.carrierId);
   if(!item)return;
   const visual=parts.get(item.id);
   if(visual?.root.visible)return visual.body?.getObjectByName('wound-'+part);
  },
  corpseRoot(id:string):T.Group|undefined{
   const visual=corpses.get(id);
   if(!visual?.body||!visual.root.visible)return;
   visual.root.updateWorldMatrix(true,false);return visual.root;
  },
  setReducedGore(reduced:boolean){
   if(reducedGore===reduced)return;
   reducedGore=reduced;
   for(const c of corpses.values())setWoundDetail(c.root,reduced);
   for(const p of parts.values()){setWoundDetail(p.root,reduced);p.motion?.invalidate();}
  },
  isPartReady(id:string){return !!parts.get(id)?.body;},
  eventPoint(id:string){const c=corpses.get(id);return c?.head?.getWorldPosition(new T.Vector3())??c?.root.position.clone();},
  threwPart(id:string,now:number){return (lastPartThrow.get(id)??0)>now;},
  update(time:number,local:Player|null,dt:number,inspect=false,level:GoreLevel='Extrem'){
   if(!snapshot)return;
   if(snapshot.operation?.paused)dt=0;
   else if(lastDraw!==undefined)motionTime+=Math.max(0,time-lastDraw);
   lastDraw=time;
   const elapsed=snapshot.operation?.paused?0:Math.min(.15,Math.max(0,(time-receivedAt)/1000)),now=snapshot.now+elapsed*1000;
   const viewHands=weapon.getObjectByName('fallback-anatomical-hands');if(viewHands){viewHands.position.set(.24,-.23,-.4);viewHands.rotation.set(0,Math.PI,0);}
   for(const c of snapshot.corpses){const visual=corpses.get(c.id)!;const carrier=c.carrierId?snapshot.players.find(p=>p.id===c.carrierId):undefined;const live=!carrier&&!visual.wasCarried?actor(c.sourceId):undefined;
    const falling=live?.userData.articulatedFall&&live.parent?.userData.life===c.sourceLife&&now-c.createdAt<(live.parent.userData.deathSlowMotion?1420:720);
    visual.root.visible=!falling;if(falling)continue;
    visual.root.rotation.set(0,0,0);if(carrier){const yaw=carrier.id===local?.id?local.yaw:carrier.yaw,right={x:Math.cos(yaw)*-.40,z:-Math.sin(yaw)*-.40};visual.root.position.set(carrier.x-Math.sin(yaw)*.78+right.x,carrier.y+.08,carrier.z-Math.cos(yaw)*.78+right.z);corpseQuaternion(yaw,true,visual.root.quaternion);}else{
     if(visual.wasCarried)visual.droppedAt=now;
     const age=(now-(visual.droppedAt??c.createdAt))/1000;
     const alreadyDown=!!c.prone&&visual.droppedAt===undefined;
     placeBody(visual.root,c,visual.groundLift??.14,alreadyDown?1:T.MathUtils.smoothstep(age,0,.75));
     if(visual.contacts)shadows?.body(visual.contacts,c.lost,c.y,c.yaw,visual.root);
    }
    if(visual.neck)visual.neck.visible=!!(c.lost&1)||!!c.harvesterId&&c.harvestUntil-now<600;
    visual.wasCarried=!!carrier;if(visual.head){visual.head.visible=!(c.lost&1);const closure=visual.head.getObjectByName('wound-head');if(closure)closure.visible=!!c.harvesterId&&c.harvestUntil-now<600;visual.head.position.copy(visual.headRest!);visual.head.quaternion.copy(visual.headQuaternion!);if(c.harvesterId&&c.harvestUntil>now){const progress=1-(c.harvestUntil-now)/3000,pose=harvestAnimation(progress);visual.head.position.y+=pose.pull*.10;visual.head.position.z-=pose.pull*.05;visual.head.rotateY(pose.twist*.3);visual.root.rotateX(-pose.pull*.10);}}
   }
   let holding=false;
   inspectBlend=T.MathUtils.damp(inspectBlend,inspect?1:0,11,dt);
   for(const item of snapshot.bodyParts){
    const visual=parts.get(item.id)!;
    const carrier=item.carrierId?snapshot.players.find(p=>p.id===item.carrierId):undefined;
    if(carrier){
     visual.motion?.held();
     if(carrier.id===local?.id){
      if(visual.root.parent!==firstPerson){firstPerson.add(visual.root);layer(visual.root,1);}
      if(visual.body){
       holding=true;
       held.update(visual.root,visual.body,item,visual.length,viewHands,motionTime,dt,visual.strike??-Infinity,inspectBlend,level,visual.grasp);
      }
     }
     else{
      if(visual.root.parent!==root){held.release();root.add(visual.root);layer(visual.root,0);}
      visual.root.scale.setScalar(1);
      const chains=actor(carrier.id)?.userData.armChains as Partial<Record<'armL'|'armR',ArmChain>>|undefined;
      const hand=chains?.[hasLost(carrier,'armR')?'armL':'armR']?.hand;
      if(hand)hand.getWorldPosition(visual.root.position);
      else visual.root.position.set(carrier.x,carrier.y+1.1,carrier.z);
      rotation.setFromAxisAngle(yAxis,carrier.yaw);
      if(visual.grasp&&item.part!=='head'){
       const p=T.MathUtils.clamp((motionTime-(visual.strike??-Infinity))/800,0,1);
       const arc=T.MathUtils.smoothstep(p,.13,.42)-T.MathUtils.smoothstep(p,.42,.91);
       gripAxis.set(.16-arc,.52-.62*arc,-.84).normalize().applyQuaternion(rotation);
       visual.root.quaternion.setFromUnitVectors(vertical,gripAxis).multiply(visual.grasp.align);
       visual.root.position.sub(target.copy(visual.grasp.grip).applyQuaternion(visual.root.quaternion));
      }else{
       visual.root.quaternion.copy(rotation);visual.root.position.y-=.15;
      }
     }
    }else{
     if(visual.root.parent!==root){held.release();root.add(visual.root);layer(visual.root,0);}
     visual.root.scale.setScalar(1);
     if(visual.motion){
      const flight=item.state==='flying'?elapsed:0;
      const floor=item.state==='flying'?ground(item.x,item.z,getWorld(map)):item.y-.10;
      visual.motion.update(item,now,flight,floor,dt>0&&!reducedGore);
     }
    }
    visual.root.visible=true;
   }
   if(!holding){held.release();inspectBlend=0;}
   const harvesting=local?.treatment?.kind==='harvest',wanted=harvesting?1:0;harvestMix+=(wanted-harvestMix)*(1-Math.exp(-dt*14));
   if(local&&harvestMix>.001){const corpse=snapshot.corpses.find(c=>c.id===local.treatment?.target);if(corpse){const p=corpseHeadPoint(corpse);look.set(p.x,p.y,p.z);cameraTarget.setFromRotationMatrix(new T.Matrix4().lookAt(camera.position,look,camera.up));camera.quaternion.slerp(cameraTarget,harvestMix);const progress=1-((local.treatment?.until??now)-now)/3000,pose=harvestAnimation(progress);weapon.position.y-=.12*pose.reach;weapon.position.z-=.12*pose.reach-.21*pose.pull;weapon.rotation.z+=pose.twist*.075;weapon.rotation.x+=pose.pull*.22;const hands=weapon.getObjectByName('fallback-anatomical-hands');if(hands){hands.rotation.z=pose.twist*.10;hands.position.y=-.23-pose.reach*.09+pose.pull*.06;hands.position.z=-.40-pose.reach*.12+pose.pull*.25;}}}
  },
  stats(){return {heldDetail:held.ready,corpses:corpses.size,parts:parts.size,templates:templates.size,bodyTemplates:bodyTemplates.size,partTemplates:partTemplates.size};},
  dispose(){stopped=true;held.dispose();clear();for(const group of tents.values())group.removeFromParent();tents.clear();canvas?.dispose();for(const g of geometry)g.dispose();for(const m of material)m.dispose();root.removeFromParent();firstPerson.removeFromParent();for(const body of bodyTemplates.values())disposeGeometry(body);bodyTemplates.clear();for(const part of partTemplates.values())disposeGeometry(part.body,true);partTemplates.clear();for(const promise of templates.values())void promise.then(t=>{t.anatomy.dispose();t.human.dispose();});templates.clear();},
 };
}
