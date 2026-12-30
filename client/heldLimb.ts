import * as T from 'three';
import type {BodyPartItem} from '../shared/remains';
import type {GoreLevel} from './gameSettings';
import {closeupMaterial,closeupSurface} from './limbCloseup';
import {createCuffPose,curlFingers,fitCuff} from './cuffGrip';

const {smoothstep,clamp}=T.MathUtils;
const up=new T.Vector3(0,1,0);
const tau=Math.PI*2;
const sprayCount={Normal:6,Brutal:10,Extrem:16,Overkill:24};

/** A socket and a wrist/ankle in the *same* baked pose, including when
 * the elbow was bent at the instant of separation. */
export function limbGrip(body:T.Group,item:BodyPartItem,length:number){
 const cap=body.getObjectByName('wound-'+item.part);
 const tip=cap?cap.position.clone().applyMatrix4(body.matrix):new T.Vector3(0,length*.5,0);
 const wrist=body.userData.gripPoint as number[]|undefined;
 const grip=wrist?new T.Vector3().fromArray(wrist).applyMatrix4(body.matrix):
  new T.Vector3(0,-length*.5+(item.part.startsWith('leg')?.12:.145),0);
 if(grip.distanceToSquared(tip)<.0225)grip.copy(tip).addScaledVector(up,-Math.max(.26,length*.72));
 const axis=tip.clone().sub(grip).normalize();
 grip.addScaledVector(axis,.039);
 const align=new T.Quaternion().setFromUnitVectors(axis,up);
 const radius=item.part==='head'?0:fitCuff(body,grip,align,item.part.startsWith('leg'));
 align.setFromUnitVectors(axis.copy(tip).sub(grip).normalize(),up);
 // Place the elbow or knee outside the central sight line.
 const bend=body.position.clone().sub(grip).applyQuaternion(align);
 if(bend.x*bend.x+bend.z*bend.z>.0009){
  align.premultiply(new T.Quaternion().setFromAxisAngle(up,Math.atan2(bend.z,bend.x)));
 }
 const normal=up.clone();
 if(cap)normal.applyQuaternion(cap.quaternion).applyQuaternion(body.quaternion).applyQuaternion(align);
 return {grip,align,tip,normal,radius};
}

/** Preserve the hand's skin/twill shader and its texture bindings. A stain
 * follows the rest coordinates, including when the cuff morphs during aim. */
function wetGrip(mesh:T.Mesh,wet:{value:number},grip:{value:T.Vector2}){
 const mat=mesh.material;
 if(!(mat instanceof T.MeshStandardMaterial))return;
 const previous=mat.onBeforeCompile,key=mat.customProgramCacheKey();
 const hand=mesh.name==='hand-r';
 mat.customProgramCacheKey=()=>key+(hand?'-gripping-fingers':'-grip-transfer');
 mat.onBeforeCompile=(shader,renderer)=>{
  previous.call(mat,shader,renderer);
  shader.uniforms.contactWetness=wet;
  shader.vertexShader='varying vec3 contactPoint;\n'+shader.vertexShader.replace(
   '#include <begin_vertex>','#include <begin_vertex>\ncontactPoint=position;');
  if(hand){
   shader.uniforms.cuffGrip=grip;
   shader.vertexShader=curlFingers+shader.vertexShader
    .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\nobjectNormal=gripNormal(position,objectNormal);')
    .replace('#include <morphtarget_vertex>','#include <morphtarget_vertex>\ntransformed=closeHand(transformed);');
  }
  shader.fragmentShader='varying vec3 contactPoint;\nuniform float contactWetness;\n'+shader.fragmentShader.replace(
   '#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
   if(contactWetness>0.0){
    vec3 p=contactPoint*vec3(137.,87.,157.);
    float streak=sin(p.x+cos(p.y*1.7))*cos(p.z+sin(p.y*.7));
    float fleck=sin(p.z*4.2+p.x)*sin(5.*p.x-3.*p.y);
    float contact=${hand?'smoothstep(.0,.046,contactPoint.y)*smoothstep(-.009,.025,contactPoint.z)':'0.'};
    float load=contactWetness*(.63+.37*contact);
    float mask=smoothstep(.86,1.05,streak+.29*fleck+.42*load+.22*contact);
    float halo=smoothstep(.34,.86,streak+.16*fleck+.33*load+.28*contact);
    float wet=mask*load;
    diffuseColor.rgb*=mix(vec3(1.),vec3(.64,.24,.21),halo*load);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.087,.003,.007)*(.77+.21*fleck)+.17*diffuseColor.rgb,wet);
    roughnessFactor=mix(roughnessFactor,.22+.04*fleck,wet);
   }`);
 };
 mat.needsUpdate=true;
}

// Clone only the materials for the held instance. Reusing the geometry and
// the original texture objects preserves the soldier's actual jacket and skin.
function stainClothing(body:T.Group,cap:T.Object3D,soak:{value:number},bend:T.Vector3){
 const changed:{mesh:T.Mesh;original:T.Material|T.Material[]}[]=[];
 const copies=new Map<T.Material,T.Material>();
 const radius=Math.max(.06,Number(cap.userData.radius)||.10);
 const axis=up.clone().applyQuaternion(cap.quaternion);
 const joint=body.userData.gripPoint?new T.Vector3().fromArray(body.userData.gripPoint):cap.position;
 const distal=joint.clone().sub(cap.position).normalize();
 function stain(original:T.Material){
  if(!(original instanceof T.MeshStandardMaterial))return original;
  const cached=copies.get(original);
  if(cached)return cached;
  const mat=original.clone();
  mat.customProgramCacheKey=()=>original.customProgramCacheKey()+'-socket-transfer';
  mat.onBeforeCompile=(shader,renderer)=>{
   original.onBeforeCompile.call(mat,shader,renderer);
   shader.uniforms.cutCentre={value:cap.position};
   shader.uniforms.cutDirection={value:axis};
   shader.uniforms.cutRadius={value:radius};
   shader.uniforms.cutSoak=soak;
   shader.uniforms.wristSite={value:joint};
   shader.uniforms.distalAxis={value:distal};
   shader.uniforms.jointPull={value:bend};
   // The separated hand/boot is part of a static bake. Redistribute the
   // rotation across the joint, leaving all vertices above the grip fixed.
   shader.vertexShader=`
    uniform vec3 cutCentre, wristSite, distalAxis, jointPull;
    varying vec3 toCut;
    vec3 bendEnd(vec3 v,vec3 p){
     vec3 axis=cross(distalAxis,jointPull);
     float magnitude=length(axis);
     float reach=dot(p,distalAxis);
     float angle=magnitude*(smoothstep(-.012,.045,reach)+.38*smoothstep(.07,.18,reach));
     axis/=max(.00001,magnitude);
     return v*cos(angle)+cross(axis,v)*sin(angle)+axis*dot(axis,v)*(1.-cos(angle));
    }
   `+shader.vertexShader
    .replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
     objectNormal=bendEnd(objectNormal,position-wristSite);`)
    .replace('#include <begin_vertex>',`#include <begin_vertex>
     toCut=position-cutCentre;
     transformed=wristSite+bendEnd(transformed-wristSite,position-wristSite);`);
   shader.fragmentShader='varying vec3 toCut; uniform vec3 cutDirection; uniform float cutRadius,cutSoak;\n'+shader.fragmentShader.replace(
    '#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
     {
     vec3 threadPos=toCut-cutDirection*dot(toCut,cutDirection);
     float rimDistance=length(toCut)-cutRadius;
     float yarn=sin(dot(threadPos,vec3(155.,74.,131.))+sin(toCut.z*56.));
     float wick=sin(dot(threadPos,vec3(-45.,141.,84.))+yarn*.7);
     float cutGrain=sin(dot(toCut,vec3(590.,327.,941.))+2.*wick)*cos(dot(toCut,vec3(325.,-771.,110.)));
     float smear=.012*yarn+.017*wick+.071*pow(max(0.,wick),10.)+.006*cutGrain;
     float distanceWet=rimDistance-smear-.012*clamp(roughnessFactor-.55,-.45,.45);
     float stain=1.-smoothstep(-.019,.043+cutSoak*.061,distanceWet);
     float film=1.-smoothstep(-.048,.019,distanceWet+.009*cutGrain);
     float fringe=stain*(1.-film);
     diffuseColor.rgb*=mix(vec3(1.),vec3(.51,.12,.093),stain);
     roughnessFactor=mix(roughnessFactor,min(1.,roughnessFactor+.075),fringe);
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.058,.002,.004)*(.92+.26*cutGrain)+diffuseColor.rgb*.24,film);
     roughnessFactor=mix(roughnessFactor,.29+.065*yarn+.04*cutGrain,film);
     }
    `);
  };
  copies.set(original,mat);return mat;
 }
 for(const mesh of body.children){
  if(!(mesh instanceof T.Mesh))continue;
  const original=mesh.material;
  changed.push({mesh,original});
  mesh.material=Array.isArray(original)?original.map(stain):stain(original);
 }
 return ()=>{
  for(const entry of changed)entry.mesh.material=entry.original;
  for(const copy of copies.values())copy.dispose();
 };
}

function createSpray(parent:T.Group){
 const capacity=sprayCount.Overkill;
 const beads=new T.InstancedMesh(new T.IcosahedronGeometry(1,1),
  new T.MeshStandardMaterial({color:'#940818',roughness:.21}),capacity);
 beads.name='swing-droplets';beads.layers.set(1);beads.frustumCulled=false;
 beads.instanceMatrix.setUsage(T.DynamicDrawUsage);beads.visible=false;parent.add(beads);
 const pose=new T.Object3D(),dir=new T.Vector3(),start=new T.Vector3();
 let age=1,total=0;
 return {
  launch(point:T.Vector3,level:GoreLevel){start.copy(point);total=sprayCount[level];age=0;},
  advance(dt:number){
   age+=dt;
   if(age>.39){beads.visible=false;return;}
   let count=0;
   for(let i=0;i<total;i++){
    const a=2.39996*i,t=age-(i%6)*.008;
    if(t<0)continue;
    const vx=-.64-(i%7)*.30,vy=.35+Math.sin(a)*1.25,vz=-.28+Math.cos(a)*.67;
    pose.position.copy(start);
    pose.position.x+=vx*t;pose.position.y+=(vy-4.9*t)*t;pose.position.z+=vz*t;
    const radius=(.0023+.0013*(i%4))*(1-smoothstep(t,.12,.33));
    if(radius<=0)continue;
    pose.quaternion.setFromUnitVectors(up,dir.set(vx,vy-9.8*t,vz).normalize());
    pose.scale.set(radius,radius*(1.9+(i%3)*.51),radius);
    pose.updateMatrix();beads.setMatrixAt(count++,pose.matrix);
   }
   beads.visible=count>0;beads.count=count;beads.instanceMatrix.needsUpdate=true;
  },
  dispose(){beads.removeFromParent();beads.geometry.dispose();beads.material.dispose();beads.dispose();},
 };
}

export function createHeldLimb(parent:T.Group){
 const pivot=new T.Vector3(),axis=new T.Vector3(),temp=new T.Vector3(),toEye=new T.Vector3();
 const twist=new T.Quaternion(),rotation=new T.Quaternion(),inverse=new T.Quaternion();
 const swing=new T.Euler(),lag=new T.Vector3(),velocity=new T.Vector3(),goal=new T.Vector3();
 const wet={value:0},washed=new WeakSet<T.Material>(),cuff=createCuffPose();
 const jointPull=new T.Vector3();
 let current:T.Group|undefined,fit:ReturnType<typeof limbGrip>|undefined,restore:(()=>void)|undefined;
 let detail:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>|undefined;
 let material:T.MeshStandardMaterial|undefined,spray:ReturnType<typeof createSpray>|undefined;
 let started=0,wear=0,lastStrike=-Infinity,launched=false,previousTurn=0;
 function release(){
  if(!current)return;
  cuff.reset();restore?.();restore=undefined;
  detail?.removeFromParent();detail?.geometry.dispose();detail=undefined;
  spray?.dispose();spray=undefined;wet.value=0;
  current=undefined;fit=undefined;lag.setScalar(0);velocity.setScalar(0);jointPull.setScalar(0);
 }
 return {
  release,
  get ready(){return !!detail?.parent;},
  dispose(){release();material?.dispose();material=undefined;},
  update(root:T.Group,body:T.Group,item:BodyPartItem,length:number,hands:T.Object3D|undefined,
   time:number,dt:number,strike:number,inspect:number,level:GoreLevel,grasp?:ReturnType<typeof limbGrip>){
   if(current!==body){
    release();current=body;started=time;lastStrike=-Infinity;launched=false;
    wear=body.userData.heldWear??0;
    previousTurn=0;
    if(!grasp)body.updateMatrix();
    fit=grasp??limbGrip(body,item,length);
    const socket=body.getObjectByName('tissue-'+item.part);
    if(socket){
     const originalDepth=socket.scale.y;
     const clean=socket.parent&&item.part!=='head'?stainClothing(body,socket.parent,wet,jointPull):undefined;
     // A wide, slanted trouser seam can span 20 cm. Its axial extent is
     // not a measure of how far the tissue projects above the cut.
     socket.scale.y=Math.min(originalDepth,item.part.startsWith('leg')?.115:.097);
     restore=()=>{socket.scale.y=originalDepth;clean?.();};
     detail=new T.Mesh(closeupSurface(item.part,item.id),material??=closeupMaterial());
     detail.name='socket-fibres';detail.layers.set(1);socket.add(detail);
    }
    spray=createSpray(parent);
   }
   const head=item.part==='head',leg=item.part.startsWith('leg');
   const elapsed=Math.max(0,(time-started)*.001);
   const draw=1-smoothstep(elapsed,0,.32);
   const breath=Math.sin(time*.00285)+.28*Math.sin(time*.0057+.55);
   const p=clamp((time-strike)/800,0,1);
   if(strike>lastStrike&&p<1){lastStrike=strike;launched=false;}
   const hit=leg?.355:.29;
   const load=smoothstep(p,0,hit-.15)-smoothstep(p,hit-.15,hit);
   const sweep=smoothstep(p,hit-.15,hit+.105)-smoothstep(p,hit+.105,.91);
   const overshoot=Math.sin((p-.44)*tau*1.8)*smoothstep(p,.44,.62)*(1-smoothstep(p,.65,1));
   const examine=clamp(inspect,0,1)*(1-smoothstep(p,0,.12)+smoothstep(p,.66,1));
   pivot.set(.209+.066*load-.247*sweep+.014*overshoot,
    -.157+.005*breath-.22*draw+.070*load-.038*sweep+.038*examine,
    -.415+.049*load-.171*sweep+.055*draw);
   const roll=.065+.025*breath-.4*load+.75*sweep+.073*overshoot;
   const offset=fit!;
   if(head){
    root.scale.setScalar(1);
    root.position.copy(pivot).add(temp.set(-.018,.032,-.164));
    root.rotation.set(-.25+.28*sweep+.016*breath,Math.PI-.41*sweep+.77*examine,roll);
   }else{
    const reach=offset.tip.distanceTo(offset.grip);
    const scale=Math.min(1,(leg?.76:.655)/Math.max(.1,reach));
    root.scale.setScalar(scale);
    // Pivot about the grasp. At inspection distance, turn the actual fitted
    // surface toward the eye, not the shaft (often 40 degrees apart).
    pivot.z-=(.095+.49*scale*reach)*examine;
    const extension=leg?(1-examine)*(1-.76*sweep):0;
    pivot.z-=.162*extension;
    pivot.y+=.027*extension;
    pivot.x-=.012*extension;
    pivot.x+=examine*(leg?.12:.022);
    axis.set(.245+.52*load-1.42*sweep-1.085*examine+.175*extension,
     .59+.025*breath+.45*load-.59*sweep-.22*draw-(leg?.36:.26)*examine+.117*extension,
     -.77+.36*load+1.26*examine-.12*overshoot).normalize();
    rotation.setFromUnitVectors(up,axis);
    let turn=roll+.86*extension;
    if(examine>0){
     toEye.copy(pivot).addScaledVector(axis,scale*reach).negate().applyQuaternion(inverse.copy(rotation).invert());
     const delta=Math.atan2(toEye.x,toEye.z)-Math.atan2(offset.normal.x,offset.normal.z)-turn;
     // Unwrap around the previous angle so crossing +/- pi cannot flip the wrist.
     previousTurn+=Math.atan2(Math.sin(delta-previousTurn),Math.cos(delta-previousTurn));
     turn+=examine*previousTurn;
    }else previousTurn=0;
    rotation.multiply(twist.setFromAxisAngle(up,turn));
    root.quaternion.copy(rotation).multiply(offset.align);
    root.position.copy(pivot).sub(temp.copy(offset.grip).multiplyScalar(scale).applyQuaternion(root.quaternion));
   }
   if(hands){
    hands.quaternion.setFromEuler(swing.set(.065-.24*load+.31*sweep,
     Math.PI+.22*load-.54*sweep-.22*examine,.065+roll*.48,'YXZ'));
    // Register the inside of the fingers, accounting for the thickness of
    // the cuff. The centre of the palm must stay outside the sleeve.
    const pressure=.46-.31*draw+.23*load+.28*sweep-.09*examine+.026*breath;
    if(head||!cuff.apply(hands,pivot,axis,offset.radius*root.scale.x,pressure,roll))
     hands.position.copy(pivot).sub(temp.set(.027,-.058,.047).applyQuaternion(hands.quaternion));
    if(wet.value===0||!hands.userData.gripReady){
     for(const name of ['hand-r','view-sleeve-r']){
      const m=hands.getObjectByName(name);
      if(m instanceof T.Mesh&&!Array.isArray(m.material)&&!washed.has(m.material)){
       wetGrip(m,wet,cuff.grip);washed.add(m.material);
      }
     }
     hands.userData.gripReady=!!hands.getObjectByName('hand-r');
    }
   }
   if(!launched&&p>=hit&&p<.8){
    launched=true;wear=Math.min(1,wear+.18);body.userData.heldWear=wear;
    temp.copy(offset.tip).multiply(root.scale).applyQuaternion(root.quaternion).add(root.position);
    spray?.launch(temp,level);
   }
   wet.value=.48+.51*wear;
   spray?.advance(Math.min(dt,.06));
   if(detail){
    // Damped secondary movement in the cut's local plane. The grip and
    // blade travel remain independent of variable frame rates.
    body.getWorldQuaternion(inverse).invert();
    goal.set(.34*load-.59*sweep,-.60,.14*overshoot).applyQuaternion(inverse);
    if(leg)goal.multiplyScalar(.47);
    jointPull.lerp(goal,1-Math.exp(-dt*(leg?6:9)));
    detail.getWorldQuaternion(inverse).invert();
    goal.set(.04*breath+.48*load-.83*sweep,-.42-.26*sweep,.13*overshoot).applyQuaternion(inverse);
    for(let left=Math.min(dt,.1);left>0;){
     const step=Math.min(left,1/120);left-=step;
     velocity.addScaledVector(temp.copy(goal).sub(lag),step*(leg?138:192));
     velocity.multiplyScalar(Math.exp(-step*11));lag.addScaledVector(velocity,step);
    }
    const weights=detail.morphTargetInfluences!;
    weights[0]=clamp(lag.x,-.74,.74);weights[1]=clamp(lag.z,-.74,.74);weights[2]=wear;
    detail.material.color.setRGB(1-.32*wear,1-.56*wear,1-.52*wear);
    detail.material.roughness=.95-.2*wear;
   }
  },
 };
}
