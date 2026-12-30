import * as T from 'three';
import type {GameEvent} from '../shared/game.ts';
import {KNIFE_ID,SHOTGUN_ID} from '../shared/weapons';
import type {MillBloodContacts} from './millBloodContact';
import type {GoreLevel} from './gameSettings';
import {shadeSpray,spraySurface} from './spraySurface';
import type {LimbDrops} from './millLimbMotion';

function particle(){
 return {
  position:new T.Vector3(),rotation:new T.Euler(),scale:new T.Vector3(),velocity:new T.Vector3(),spin:new T.Vector3(),
  life:0,total:0,slowRemaining:0,floor:0,size:0,mist:false,fragment:false,landed:false,
  tail:false,stamp:false,shade:1,elongation:0,delay:0,offset:0,follow:undefined as ReturnType<MillBloodContacts['follow']>,
 };
}
type Particle=ReturnType<typeof particle>;
const defaultForward=new T.Vector3(0,0,-1);

/** Cosmetic slowdown: combat and movement keep their normal clock. */
export function headshotStep(dt:number,slowRemaining:number){
 const slow=Math.min(dt,slowRemaining);
 return dt-slow+slow*.18;
}

// A projected diameter in metres keeps the spray consistent between the
// native buffer and the smaller input to the temporal reconstruction pass.
function foundryMist(){
 return new T.ShaderMaterial({
  transparent:true,depthWrite:false,uniforms:{height:{value:1080}},
  vertexShader:`
   uniform float height;
   attribute float particleSize,opacity,seed;
   varying float alpha,phase;
   void main(){
    vec4 p=modelViewMatrix*vec4(position,1.);
    gl_Position=projectionMatrix*p;
    gl_PointSize=clamp(.5*height*projectionMatrix[1][1]*particleSize/max(.1,-p.z),1.,192.);
    alpha=opacity*smoothstep(.12,.52,-p.z);
    phase=seed;
   }`,
  fragmentShader:`
   varying float alpha,phase;
   float hash(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
   }
   float noiseAt(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
     mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
   }
   void main(){
    vec2 uv=gl_PointCoord*2.-1.;
    vec2 point=uv*3.4+phase;
    float cloud=.67*noiseAt(point)+.33*noiseAt(point*3.3);
    float falloff=1.-smoothstep(.04,1.,dot(uv,uv));
    float density=falloff*smoothstep(.22,.82,cloud);
    // Fine suspended drops within the mist. Fade them into the cloud as
    // one cell approaches a pixel to avoid a sparkling contour in motion.
    vec2 grid=uv*14.+phase;
    vec2 cell=floor(grid);
    float seed=hash(cell),size=fwidth(grid.x);
    vec2 d=fract(grid)-.23-.54*vec2(hash(cell+2.),hash(cell-7.));
    float speck=1.-smoothstep(.08,.14+size,length(d));
    float dots=falloff*speck*smoothstep(.64,.85,seed)*(1.-smoothstep(.34,.95,size));
    vec3 pigment=mix(vec3(.18,.005,.006),vec3(.044,.0008,.0015),min(1.,density+dots));
    gl_FragColor=vec4(pigment,alpha*min(1.,density+1.9*dots));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
   }`,
 });
}

const density={Normal:.5,Brutal:.75,Extrem:1,Overkill:1.5};
export function createHitEffects(scene:T.Scene,intense=false,contacts?:MillBloodContacts,level:()=>GoreLevel=()=>'Extrem'){
 const particles:Particle[]=[],recycled:Particle[]=[];
 const spray=intense?spraySurface(256):undefined;
 const geometry=spray?.geometry??new T.SphereGeometry(.009,6,4);
 const blood=new T.MeshStandardMaterial({color:intense?'#810717':'#8e0b19',roughness:intense?.36:.35,envMapIntensity:intense?.39:1});
 const fragment=new T.MeshStandardMaterial({color:intense?'#88352a':'#d6bd94',roughness:intense?.46:.85,side:T.DoubleSide});
 const skullGeometry=new T.SphereGeometry(.035,6,4,0,Math.PI*.45,Math.PI*.18,Math.PI*.48);
 // Clamp apparent size in view space. A nearby impact must not turn a small
 // droplet into a screen-filling polygon, including when a head is held close.
 for(const [material,radius]of [[blood,.009],[fragment,.035]] as const){
  material.onBeforeCompile=shader=>{
   if(spray&&material===blood)shadeSpray(shader);
   shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
   #ifdef USE_INSTANCING
    vec4 particleCenter=modelViewMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0);
    float particleDepth=-particleCenter.z;
    float particleExtent=${radius.toFixed(3)}*max(length(instanceMatrix[0].xyz),max(length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz)));
    float particleScale=smoothstep(0.12,0.5,particleDepth)*min(1.0,max(0.0,particleDepth)*0.018/max(0.0001,particleExtent));
    transformed*=particleScale;
   #endif
   #include <project_vertex>`);};
  material.customProgramCacheKey=()=>spray&&material===blood?'mill-spray-v1':`bounded-impact-${radius}`;
 }
 // Three bounded GPU batches replace up to 256 individual render objects.
 const droplets=new T.InstancedMesh(geometry,blood,256),skulls=new T.InstancedMesh(skullGeometry,fragment,256);
 droplets.name='hit-droplet';skulls.name='headshot-fragment';
 const shade=new T.Color();
 if(intense){droplets.setColorAt(0,shade);droplets.instanceColor!.setUsage(T.DynamicDrawUsage);}
 for(const mesh of [droplets,skulls]){mesh.count=0;mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.frustumCulled=false;mesh.visible=false;scene.add(mesh);}
 const mistGeometry=new T.BufferGeometry(),mistPositions=new T.Float32BufferAttribute(new Float32Array(256*3),3),mistSizes=new T.Float32BufferAttribute(new Float32Array(256),1),mistOpacity=new T.Float32BufferAttribute(new Float32Array(256),1);
 mistGeometry.setAttribute('position',mistPositions);mistGeometry.setAttribute('particleSize',mistSizes);mistGeometry.setAttribute('opacity',mistOpacity);mistGeometry.setDrawRange(0,0);
 const mistMaterial=intense?foundryMist():new T.ShaderMaterial({transparent:true,depthWrite:false,vertexShader:'attribute float particleSize;attribute float opacity;varying float alpha;void main(){vec4 p=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*p;gl_PointSize=clamp(particleSize*300.0/max(.1,-p.z),1.0,96.0);alpha=opacity;}',fragmentShader:'varying float alpha;void main(){float r=length(gl_PointCoord*2.0-1.0);gl_FragColor=vec4(.55,.025,.08,alpha*pow(max(0.0,1.0-r),2.0));}'});
 const mist=new T.Points(mistGeometry,mistMaterial);mist.name='headshot-mist';mist.frustumCulled=false;mist.visible=false;scene.add(mist);
 const seeds=intense?new T.Float32BufferAttribute(new Float32Array(256),1):undefined;
 if(seeds){
  mistGeometry.setAttribute('seed',seeds);
  const viewport=new T.Vector4();
  mist.onBeforeRender=renderer=>{mistMaterial.uniforms.height.value=renderer.getCurrentViewport(viewport).w;};
 }
 const matrix=new T.Object3D();
 function uploadVisible(attribute:T.BufferAttribute,count:number){
  if(!count)return;
  attribute.clearUpdateRanges();attribute.addUpdateRange(0,count*attribute.itemSize);attribute.needsUpdate=true;
 }
 const streak=new T.Vector3(),along=new T.Vector3(0,0,1);
 function sync(first=0){
  let drops=first?droplets.count:0,chunks=first?skulls.count:0,clouds=first?mistGeometry.drawRange.count:0;
  for(let i=first;i<particles.length;i++){
   const p=particles[i];
   if(p.delay>0)continue;
   if(p.mist){
    mistPositions.setXYZ(clouds,p.position.x,p.position.y,p.position.z);
    mistSizes.setX(clouds,p.scale.x);
    mistOpacity.setX(clouds,(intense?.56:.28)*Math.pow(p.life/p.total,1.5));
    seeds?.setX(clouds,p.spin.x);
    clouds++;
   }
   else{
    matrix.position.copy(p.position);matrix.rotation.copy(p.rotation);matrix.scale.copy(p.scale);
    if(spray&&!p.fragment){
     droplets.setColorAt(drops,shade.setScalar(p.shade));
     spray.flight.setXYZ(drops,p.landed?-1:p.total-p.life,p.size,p.spin.x);
    }
    if(intense&&!p.fragment&&!p.landed){
     // Only a new ligament stretches at launch. Separated beads relax
     // towards a round shape even as gravity accelerates them again.
     const age=p.total-p.life;
     const stretch=1+Math.min(4.5,p.velocity.length()*p.elongation)/(1+age*(p.tail?7:16));
     matrix.quaternion.setFromUnitVectors(along,streak.copy(p.velocity).normalize());
     matrix.scale.multiplyScalar(1/Math.sqrt(stretch));matrix.scale.z=p.scale.z*stretch;
    }
    matrix.updateMatrix();(p.fragment?skulls:droplets).setMatrixAt(p.fragment?chunks++:drops++,matrix.matrix);
   }
  }
  droplets.count=drops;skulls.count=chunks;droplets.visible=!!drops;skulls.visible=!!chunks;mist.visible=!!clouds;mistGeometry.setDrawRange(0,clouds);
  uploadVisible(droplets.instanceMatrix,drops);uploadVisible(skulls.instanceMatrix,chunks);
  uploadVisible(mistPositions,clouds);uploadVisible(mistSizes,clouds);uploadVisible(mistOpacity,clouds);
  if(seeds)uploadVisible(seeds,clouds);
  if(droplets.instanceColor)uploadVisible(droplets.instanceColor,drops);
  if(spray)uploadVisible(spray.flight,drops);
 }
 const forward=new T.Vector3(),lateral=new T.Vector3(),elevation=new T.Vector3(),jet=new T.Vector3();
 const before=new T.Vector3(),face=new T.Vector3();
 function release(p:Particle){p.follow=undefined;recycled.push(p);}
 function clear(){for(const p of particles)release(p);particles.length=0;sync();}
 function reserve(count:number){
  // Recycle oldest impacts first without allocating an array per removal.
  const overflow=particles.length+count-256;
  if(overflow<=0)return particles.length;
  for(let i=0;i<overflow;i++)release(particles[i]);
  particles.copyWithin(0,overflow);particles.length-=overflow;
  return 0;
 }
 // Queue during limb motion. The common simulation step uploads all of
 // the new beads at once and traces their paths against the same walls.
 const queueDrops:LimbDrops=(point,velocity,axis,floor,impact,strength)=>{
  const mode=level();
  if(!spray||mode==='Normal'||strength<=0)return;
  const count=Math.ceil(density[mode]*(impact?11:3*strength));
  reserve(count);
  if(impact)contacts?.deposit(point,velocity,.94);
  for(let i=0;i<count;i++){
   const p=recycled.pop()??particle(),angle=Math.random()*Math.PI*2;
   const radial=impact?.84+Math.random()*1.7:.34+Math.random()*.48;
   const size=(.26+.56*Math.random())*(.56+.44*strength);
   p.position.copy(point);
   p.velocity.set(radial*Math.cos(angle),impact?.49+Math.random()*1.46:Math.random()-.5,radial*Math.sin(angle));
   if(!impact){
    p.position.addScaledVector(axis,.009);
    p.velocity.addScaledVector(velocity,.64+.32*Math.random()).addScaledVector(axis,1.31*strength);
   }else{
    p.velocity.x+=velocity.x*.28;p.velocity.z+=velocity.z*.28;
   }
   p.rotation.set(0,angle,0);p.spin.set(angle,0,0);
   p.total=p.life=impact?.55:.84;
   p.delay=p.offset=p.slowRemaining=0;
   p.floor=floor+.0025;p.scale.setScalar(size);p.size=size;
   p.mist=p.fragment=p.landed=false;p.tail=!impact;p.stamp=i===0||impact&&i%4===0;
   p.shade=.38+.49*Math.random();p.elongation=impact?.11:.43*strength;
   particles.push(p);
  }
 };
 function emit(event:GameEvent,slowMotion=false,direction=defaultForward,floorY?:number){
  if(!event.point)return;
  const sever=event.type==='sever',burst=sever||event.type==='kill'&&event.hitZone==='head';
  if(event.type!=='hit'&&!burst)return;
  forward.copy(direction);if(forward.lengthSq()<.0001)forward.copy(defaultForward);forward.normalize();
  const heavy=event.weapon===SHOTGUN_ID||event.trauma==='abdomen',blade=intense&&event.weapon===KNIFE_ID;
  const scale=intense?density[level()]:1;
  const count=intense?Math.round(scale*(sever?152:burst?116:heavy?104:48)):burst?72:16;
  const follow=intense&&sever?contacts?.follow(event):undefined;
  const mistStart=count-(intense?Math.round(scale*(burst?18:heavy?13:6)):burst?8:0);
  const fan=intense?(Math.random()-.5)*.49:0;
  if(intense){
   lateral.set(-forward.z,0,forward.x);
   if(lateral.lengthSq()<.0001)lateral.set(1,0,0);else lateral.normalize();
   elevation.crossVectors(lateral,forward).normalize();
  }
  const first=reserve(count);
  for(let i=0;i<count;i++){
   const p=recycled.pop()??particle();
   const mist=i>=mistStart;
   const fragment=burst&&!blade&&!mist&&i%(intense?9:4)===0;
   const slot=i%9,tail=intense&&!mist&&!fragment&&slot>=1&&slot<=4;
   // A narrow strand separates into consecutive beads. The slower remnants
   // of a sever burst originate at the moving actor and lose pressure.
   const wave=intense&&sever?(mist?Math.floor((i-mistStart)/(5*scale)):i<63*scale?0:i<99*scale?1:i<117*scale?2:3):0;
   const pressure=1-.19*wave;
   p.delay=p.offset=wave===0?0:wave===1?.103:wave===2?.217:.36;
   p.follow=wave?follow:undefined;
   p.position.fromArray(event.point);
   if(!intense){
    p.position.x+=(Math.random()-.5)*.09;p.position.y+=(Math.random()-.5)*.09;p.position.z+=(Math.random()-.5)*.09;
   }
   p.rotation.set(Math.random()*6,Math.random()*6,Math.random()*6);
   const random=Math.random();
   let size=intense
    ?mist?.19+random*.22:fragment?.18+random*.43:tail?
     (burst||heavy?1:.84)*(slot===1?.71:slot===2?.94:slot===3?.46:.28)*(.83+random*.73):
     .15+random*random*(burst||heavy?.86:.67)
    :mist?.28+random*.2:fragment?.45+random*.7:burst?.8+random*1.8:.4+random;
   if(intense){
    // Thin fans shed small satellites around a few heavier leading drops.
    // The smaller beads also lose momentum faster in the drag integration.
    if(blade&&!mist)size*=slot===2?.66+random*.21:.4+p.rotation.y*.054;
    const speed=(blade?sever?4.7:3.85:burst||heavy?6.35:4.43)*pressure;
    p.elongation=tail?(slot===2?.65:slot===1?.27:.1)*(.51+p.rotation.z*.18):.03+p.rotation.x*.035;
    if(tail){
     if(slot===1){
      const yaw=fan+(Math.random()-.5)*(heavy?1.51:1.14);
      jet.copy(forward).addScaledVector(lateral,yaw).addScaledVector(elevation,(Math.random()-.4)*.79);
      jet.normalize().multiplyScalar(speed*(.74+Math.random()*.56));jet.y+=.46;
     }
     p.velocity.copy(jet).multiplyScalar(1.16-slot*.093+(random-.5)*.13);
     p.velocity.y+=.23*(Math.random()-.5);
     p.velocity.addScaledVector(lateral,(p.rotation.y-3)*.035*slot);
    }else{
     const lateralSpeed=(Math.random()-.5)*(heavy?1.71:1.24);
     const alongSpeed=mist?.48:fragment?.66:slot===5?-.53:.65+Math.random()*.91;
     p.velocity.copy(forward).multiplyScalar(alongSpeed).addScaledVector(lateral,fan+lateralSpeed)
       .addScaledVector(elevation,(Math.random()-.4)*1.14);
     p.velocity.multiplyScalar(mist?1.92:fragment?speed*.74:speed*(1.22-.26*size));
    }
    if(blade){
     // The first fan follows the prop across the frame. Later pulses rise
     // from the moving collar, independent of the shooter's view direction.
     const across=wave?.08:sever?.46:1.14;
     p.velocity.addScaledVector(lateral,across*speed*(.38+.11*p.rotation.x));
     p.velocity.addScaledVector(forward,-.31*p.velocity.dot(forward));
     p.velocity.y+=wave?pressure*(1.3+random*2.7):.12+random*1.52;
     p.position.addScaledVector(lateral,(p.rotation.x-3)*.016);
    }
    const jitter=tail?.019:.069;
    p.position.addScaledVector(lateral,(Math.random()-.5)*jitter).addScaledVector(elevation,(Math.random()-.5)*jitter);
    p.shade=tail?.39+random*.47:.51+random*.67;
   }else{
    const spread=mist?.9:burst?3.6:1.8;
    p.velocity.set((Math.random()-.5)*spread,Math.random()*(mist?.6:2.8),(Math.random()-.5)*spread)
     .addScaledVector(forward,mist?.7:burst?2+Math.random()*3:.8);
   }
   p.spin.set((Math.random()-.5)*14,(Math.random()-.5)*12,(Math.random()-.5)*14);
   p.total=p.life=mist?.75:burst?1.6:intense?1.15:.65;
   p.slowRemaining=burst&&slowMotion?.85:0;
   p.floor=(floorY??(intense?0:event.point[1]-1.65))+(intense&&!fragment?.0025:.018);
   p.scale.setScalar(size);p.size=size;p.mist=mist;p.fragment=fragment;p.tail=tail;p.landed=false;
   p.stamp=intense&&!mist&&!fragment&&slot===2;
   particles.push(p);
  }
  sync(first);
 }
 function update(dt:number){
  if(!particles.length||!Number.isFinite(dt)||dt<=0)return;
  let live=0;
  for(let i=0;i<particles.length;i++){
   const p=particles[i];
   let step=headshotStep(dt,p.slowRemaining);
   p.slowRemaining=Math.max(0,p.slowRemaining-dt);
   if(p.delay>0){
    if(step<p.delay){p.delay-=step;particles[live++]=p;continue;}
    step-=p.delay;p.delay=0;p.follow?.(p.position,p.offset);p.follow=undefined;
   }
   p.life-=step;
   if(p.life<=0){release(p);continue;}
   if(p.mist){
    if(contacts)before.copy(p.position);
    p.position.addScaledVector(p.velocity,step);p.velocity.multiplyScalar(Math.exp(-step*3));
    if(contacts?.trace(before,p.position,face)){release(p);continue;}
    p.scale.setScalar(p.size+(1-p.life/p.total)*(intense?.62:1.1));
   }else{
    for(let remaining=step;remaining>0&&!p.landed;){
     const sub=Math.min(remaining,1/60);remaining-=sub;
     if(contacts)before.copy(p.position);
     if(intense&&!p.fragment)p.velocity.multiplyScalar(Math.exp(-sub*.96/p.size));
     p.velocity.y-=9.8*sub;
     // End the swept segment at the floor. Tracing below it and lifting
     // the result afterwards could place a bead inside an adjacent crate.
     const toFloor=p.velocity.y<0?Math.max(0,(p.floor-p.position.y)/p.velocity.y):Infinity;
     p.position.addScaledVector(p.velocity,Math.min(toFloor,sub));
     if(toFloor<=sub)p.position.y=p.floor;
     const box=contacts?.trace(before,p.position,face);
     if(box){
      if(p.stamp)contacts?.deposit(p.position,p.velocity,p.size,face,box);
      if(!p.fragment){p.life=0;break;}
      p.position.addScaledVector(face,.009);
      p.velocity.reflect(face).multiplyScalar(.29);
     }
     if(p.position.y<=p.floor){
      p.position.y=p.floor;
      if(p.fragment&&p.velocity.y<-.8){p.velocity.y*=-.24;p.velocity.x*=.5;p.velocity.z*=.5;}
      else{
       if(p.stamp)contacts?.deposit(p.position,p.velocity,p.size);
       p.landed=true;p.velocity.set(0,0,0);
       if(!p.fragment){p.scale.set(p.size*2.5,.15,p.size*2.5);p.rotation.set(0,p.rotation.y,0);}
      }
     }
    }
    if(p.life<=0){release(p);continue;}
    if(!p.landed){p.rotation.x+=p.spin.x*step;p.rotation.y+=p.spin.y*step;p.rotation.z+=p.spin.z*step;}
    if(p.life<.3)p.scale.multiplyScalar(Math.max(0,p.life/(p.life+step)));
   }
   particles[live++]=p;
  }
  particles.length=live;sync();
 }
 function dispose(){
  clear();recycled.length=0;
  for(const mesh of [droplets,skulls]){mesh.removeFromParent();mesh.dispose();}
  mist.removeFromParent();mistGeometry.dispose();mistMaterial.dispose();geometry.dispose();skullGeometry.dispose();blood.dispose();fragment.dispose();
 }
 return {batches:[droplets,skulls,mist] as const,emit,queueDrops,update,dispose,clear,
  stats:()=>({particles:particles.length,drawCalls:Number(droplets.visible)+Number(skulls.visible)+Number(mist.visible)})};
}
