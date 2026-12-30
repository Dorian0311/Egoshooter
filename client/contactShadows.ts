import * as T from 'three';
import {terrainHeight} from '../shared/terrain';
import {supportsCloseCombat} from '../shared/combatMaps';
import {limbBits} from '../shared/injuries';
import type {Building,World} from '../shared/world';

export type ContactPatch=(x:number,floor:number,z:number,yaw:number,width:number,depth:number,pressure:number)=>void;
// Capture the same contact points in the model's rest frame when a
// skeleton is baked into a static mesh. The live pose follows each bone.
export function bodySupports(actor:T.Group,frozen=false){
 const samples:{anchor:T.Object3D|T.Vector3;bit:number;radius:number;width:number;depth:number}[]=[];
 const add=(name:string,bit:number,radius:number,width:number,depth:number)=>{
  const bone=actor.getObjectByName(name);
  if(bone)samples.push({anchor:frozen?bone.getWorldPosition(new T.Vector3()):bone,bit,radius,width,depth});
 };
 add('root',0,.169,.79,.78);
 add('spine02',0,.166,.83,.88);
 add('head',limbBits.head,.108,.41,.42);
 for(const side of ['L','R'] as const){
  const leg=limbBits[`leg${side}`],arm=limbBits[`arm${side}`];
  add('lowerleg01.'+side,leg,.091,.37,.69);
  add('foot.'+side,leg,.090,.35,.43);
  add('lowerarm01.'+side,arm,.083,.32,.49);
  add('wrist.'+side,arm,.053,.31,.38);
 }
 return samples;
}
export type BodySupports=ReturnType<typeof bodySupports>;

/** Soft local grounding for walls/feet; two instanced draws, no screen-space pass. */
export function createContactShadows(scene:T.Scene,buildings:Building[],world?:World){
 const foundry=world?.id==='foundry';
 const boots=world&&supportsCloseCombat(world.id);
 const geometry=new T.PlaneGeometry(1,1);geometry.rotateX(-Math.PI/2);
 const actorGeometry=geometry.clone();
 for(const [i,plane] of [geometry,actorGeometry].entries()){
  const uv=plane.getAttribute('uv');
  for(let n=0;n<uv.count;n++)uv.setX(n,(i*32+.5+uv.getX(n)*31)/64);
 }
 const pixels=new Uint8Array(64*32*4);
 const falloff=(x:number,y:number)=>Math.max(0,1-x*x-y*y)**2.8;
 for(let y=0;y<32;y++)for(let x=0;x<64;x++){
  const u=(x%32-15.5)/15.5,v=(y-15.5)/15.5;
  const radial=falloff(u,v);
  // Two denser lobes sit beneath the stance, inside a wider soft shadow.
  const feet=Math.max(falloff((u-.29)*1.62,v*1.48),falloff((u+.29)*1.62,v*1.48));
  const alpha=x<32?radial:Math.min(1,radial*.63+feet*.57);
  const i=(y*64+x)*4;pixels[i]=pixels[i+1]=pixels[i+2]=255;pixels[i+3]=Math.round(alpha*255);
  if(boots&&x>=32){
   // The stance still uses alpha. R and G store the overlapping heel
   // and forefoot lobes of a single boot with a narrower instep. B
   // grounds individual points of a recumbent or detached silhouette.
   const heel=falloff(u*1.82,(v+.345)*1.72),ball=falloff(u*1.56,(v-.305)*1.45);
   pixels[i]=Math.round(255*(.78*heel+.22*falloff(u,(v+.17)*1.21)));
   pixels[i+1]=Math.round(255*(.78*ball+.22*falloff(u,(v-.17)*1.21)));
   pixels[i+2]=Math.round(255*radial);
  }
 }
 const texture=new T.DataTexture(pixels,64,32);texture.magFilter=texture.minFilter=T.LinearFilter;texture.needsUpdate=true;
 const material=new T.MeshBasicMaterial({color:'#29261e',map:texture,transparent:true,opacity:.27,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
 const walls=new T.InstancedMesh(geometry,material,Math.max(1,buildings.length*4));walls.name='wall-contact-shadows';walls.count=0;
 const limit=boots?512:128;
 const actors=new T.InstancedMesh(actorGeometry,material,limit);actors.name='actor-contact-shadows';actors.count=0;actors.frustumCulled=false;actors.instanceMatrix.setUsage(T.DynamicDrawUsage);
 // Reuse the actor draw for boot contacts. Fade each sole as it lifts.
 const opacity=new T.InstancedBufferAttribute(new Float32Array(limit*2),2).setUsage(T.DynamicDrawUsage);
 if(boots){
  actorGeometry.setAttribute('contact',opacity);
  actors.material=material.clone();actors.material.opacity=1;
  actors.material.onBeforeCompile=shader=>{
   shader.vertexShader='attribute vec2 contact; varying vec2 contactFade;\n'+shader.vertexShader.replace(
    '#include <begin_vertex>','#include <begin_vertex>\ncontactFade=contact;');
   shader.fragmentShader='varying vec2 contactFade;\n'+shader.fragmentShader.replace(
    '#include <map_fragment>',`
     vec4 shape=texture2D(map,vMapUv);
     diffuseColor.a*=contactFade.y<0.?(contactFade.y< -1.5?shape.b:shape.a)*contactFade.x:dot(shape.rg,contactFade);
    `);
  };
 }
 const matrix=new T.Matrix4(),rotation=new T.Quaternion(),position=new T.Vector3(),scale=new T.Vector3();
 const yawRotation=new T.Quaternion(),up=new T.Vector3(0,1,0),normal=new T.Vector3();
 const heel=new T.Vector3(),ball=new T.Vector3();
 const rail=(z:number)=>foundry&&Math.abs(Math.abs(z)-1.42)<.12?.026:0;
 const load=(height:number)=>.68*(1-T.MathUtils.smoothstep(height,.006,.173));
 const slopes=new Map<number,{y:number;normal:T.Vector3}>();
 function groundSlope(x:number,z:number){
  if(!world||(world.id!=='storm'&&world.id!=='frontline'))return;
  const sx=Math.round(x*2),sz=Math.round(z*2),key=(sx+512)*1024+sz+512;
  const saved=slopes.get(key);if(saved)return saved;
  const px=sx/2,pz=sz/2,y=terrainHeight(px,pz,world);
  const slope={y,normal:new T.Vector3(y-terrainHeight(px+.5,pz,world),.5,y-terrainHeight(px,pz+.5,world)).normalize()};
  if(slopes.size>=1536)slopes.clear();
  slopes.set(key,slope);return slope;
 }
 const place=(mesh:T.InstancedMesh,index:number,x:number,y:number,z:number,w:number,d:number)=>{
  position.set(x,y+.018,z);scale.set(w,1,d);matrix.compose(position,rotation,scale);mesh.setMatrixAt(index,matrix);
 };
 // Split at doorways; never lay a dark strip across an entrance.
 for(const b of buildings)for(const side of [-1,1])for(const direction of [-1,1]){
  place(walls,walls.count++,b.x+direction*(b.w/4+1),0,b.z+side*(b.d/2+.22),b.w/2-2,2.1);
 }
 if(walls.count)walls.computeBoundingSphere();scene.add(walls,actors);
 const jointPosition=new T.Vector3();
 const support:ContactPatch=(x,floor,z,yaw,w,d,pressure)=>{
  if(!boots||actors.count>=limit||pressure<.008)return;
  const slope=groundSlope(x,z);
  const inclined=slope&&Math.abs(floor-slope.y)<.19;
  rotation.setFromUnitVectors(up,inclined?slope.normal:up).multiply(yawRotation.setFromAxisAngle(up,yaw));
  opacity.setXY(actors.count,pressure,-2);
  const y=inclined?terrainHeight(x,z,world):floor+rail(z);
  position.set(x,y+.008,z);scale.set(w,1,d);
  actors.setMatrixAt(actors.count++,matrix.compose(position,rotation,scale));
 };
 function upload(buffer:T.InstancedBufferAttribute){
  buffer.clearUpdateRanges();
  buffer.addUpdateRange(0,actors.count*buffer.itemSize);
  buffer.needsUpdate=true;
 }
 return {
  begin(){actors.count=0;},
  support,
  body(samples:BodySupports,lost:number,floor:number,yaw:number,frozen?:T.Group){
   if(!boots)return;
   frozen?.updateWorldMatrix(true,false);
   for(const {anchor,bit,radius,width,depth} of samples){
    if(lost&bit)continue;
    if(anchor instanceof T.Vector3){
     if(!frozen)continue;
     jointPosition.copy(anchor).applyMatrix4(frozen.matrixWorld);
    }else anchor.getWorldPosition(jointPosition);
    const {x,y,z}=jointPosition,lift=Math.max(0,y-radius-floor);
    if(lift<.18)support(x,floor,z,yaw,width+lift,depth+lift,load(lift)*.81);
   }
  },
  actor(x:number,y:number,z:number,crouching=false,yaw=0){
   if(actors.count>=limit)return;
   const slope=groundSlope(x,z);
   normal.copy(slope&&Math.abs(y-slope.y)<.19?slope.normal:up);
   rotation.setFromUnitVectors(up,normal).multiply(yawRotation.setFromAxisAngle(up,yaw));
   if(boots)opacity.setXY(actors.count,crouching?.38:.30,-1);
   place(actors,actors.count++,x,y,z,crouching?1.16:1.02,crouching?.94:.76);
  },
  boot(joint:T.Object3D|undefined,floor:number){
   if(!boots||!joint||actors.count>=limit)return;
   // Project two points of the leather sole from ankle space. The heel
   // can already be in the air with the ball of the foot still planted.
   joint.updateWorldMatrix(true,false);
   const side=joint.name==='foot.L'?-1:joint.name==='foot.R'?1:0;
   heel.set(0,-.071,.04).applyMatrix4(joint.matrixWorld);
   ball.set(.028*side,-.071,-.16).applyMatrix4(joint.matrixWorld);
   const x=(heel.x+ball.x)*.5,z=(heel.z+ball.z)*.5;
   const slope=groundSlope(x,z);
   const inclined=slope&&Math.abs(floor-slope.y)<.19;
   const back=heel.y-(inclined?terrainHeight(heel.x,heel.z,world):floor+rail(heel.z));
   const front=ball.y-(inclined?terrainHeight(ball.x,ball.z,world):floor+rail(ball.z));
   const lift=Math.max(0,Math.min(back,front));
   if(lift>=.173)return;
   const dx=heel.x-ball.x,dz=heel.z-ball.z;
   rotation.setFromUnitVectors(up,inclined?slope.normal:up).multiply(yawRotation.setFromAxisAngle(up,Math.atan2(dx,dz)));
   opacity.setXY(actors.count,load(back),load(front));
   place(actors,actors.count++,x,inclined?terrainHeight(x,z,world):floor+rail(z),z,.28+lift,Math.max(.25,2.65*Math.hypot(dx,dz))+lift);
  },
  end(){if(actors.count){upload(actors.instanceMatrix);if(boots)upload(opacity);}},
  dispose(){
   scene.remove(walls,actors);walls.dispose();actors.dispose();geometry.dispose();actorGeometry.dispose();
   if(boots)actors.material.dispose();
   material.dispose();texture.dispose();slopes.clear();
  },
 };
}
