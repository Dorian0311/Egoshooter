import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {createHuman} from '../client/humanoid';
import {makePlayer} from '../shared/game';

const data={
 ...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
 motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8')),
 coat:JSON.parse(readFileSync('public/shooter/characters/greatcoat/foundry.json','utf8')),
};
function outfit(t:TestContext,hz:number){
 const player=makePlayer('drape','Textile','fr');
 Object.assign(player,{x:0,y:0,z:0,pitch:0,yaw:0,grounded:true,uniform:'foundry-rust'});
 const outer=new T.MeshStandardMaterial(),human=createHuman(data,'fr','foundry',outer,player.uniform);
 t.after(()=>{human.dispose();outer.dispose();});
 const jacket=human.group.children.find((o):o is T.SkinnedMesh<T.BufferGeometry,T.MeshPhysicalMaterial>=>
  o instanceof T.SkinnedMesh&&o.material instanceof T.MeshPhysicalMaterial&&!!o.material.map);
 assert.ok(jacket);
 const controls=jacket.skeleton.bones.filter(b=>b.name.startsWith('jacket-'));
 assert.equal(controls.length,32);
 const rest=controls.map(b=>b.position.clone());
 let time=0;
 function step(pace:number,distance=1){
  player.sprinting=pace>5;
  player.z-=pace/hz;
  human.group.position.set(player.x,0,player.z);
  human.group.rotation.y=player.yaw;
  human.update(player,time,1/hz,time,distance);
  human.group.updateMatrixWorld(true);
  time+=1000/hz;
 }
 return {player,jacket,controls,rest,step};
}
function loadTextures(t:TestContext){
 t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
}

test('the work jacket keeps its cuffs, pouches and shoulder seams intact when crouching',t=>{
 loadTextures(t);
 const {player,jacket,step}=outfit(t,60);
 player.crouching=true;
 for(let i=0;i<60;i++)step(0);
 const index=jacket.geometry.index!.array,pos=jacket.geometry.getAttribute('position');
 const skin=jacket.geometry.getAttribute('skinIndex'),weights=jacket.geometry.getAttribute('skinWeight');
 const base=Array.from({length:pos.count},(_,i)=>new T.Vector3().fromBufferAttribute(pos,i));
 const posed=base.map((v,i)=>jacket.applyBoneTransform(i,v.clone()));
 let tested=0;
 for(let i=0;i<pos.count;i++){
  const v=base[i];
  const sum=weights.getX(i)+weights.getY(i)+weights.getZ(i)+weights.getW(i);
  assert.ok(Math.abs(sum-1)<1e-5);
  if(v.y<1.01||v.y>1.135||Math.abs(v.x)>.235)continue;
  for(let j=0;j<4;j++)if(weights.getComponent(i,j)>.001){
   assert.doesNotMatch(jacket.skeleton.bones[skin.getComponent(i,j)].name,/arm|wrist/);
  }
  tested++;
 }
 assert.ok(tested>600);
 let stretch=0;
 for(let i=0;i<index.length;i++){
  const a=index[i],b=index[i%3===2?i-2:i+1];
  if(base[a].y<.99||base[b].y<.99)continue;
  stretch=Math.max(stretch,posed[a].distanceTo(posed[b])-base[a].distanceTo(base[b]));
 }
 assert.ok(stretch<.075,`worst upper-body edge extension ${stretch} m`);
 assert.ok(jacket.material.sheen>0);
 const shader={...T.ShaderLib.physical,uniforms:{...T.ShaderLib.physical.uniforms}};
 jacket.material.onBeforeCompile(shader as Parameters<typeof jacket.material.onBeforeCompile>[0],{} as T.WebGLRenderer);
 assert.match(shader.fragmentShader,/fwidth\(weave\)/);
 assert.match(shader.vertexShader,/skinMatrix\[1\]/);
 assert.match(shader.fragmentShader,/dFdx\(valley\)/);
 const folds=jacket.geometry.getAttribute('folds');
 assert.equal(folds.count,pos.count);
 let elbow=0,hem=0;
 for(let i=0;i<folds.count;i++){
  if(folds.getW(i)<=0)continue;
  if(Math.abs(pos.getX(i))>.31&&pos.getY(i)>1.11)elbow++;
  if(pos.getY(i)<.92)hem++;
 }
 assert.ok(elbow>50&&hem>100,'missing sleeve or lower panel folds');
});

test('the pinned coat follows actual legs at 30 and 60 Hz with bounded seams and no mesh re-upload',t=>{
 loadTextures(t);
 const response:number[]=[];
 for(const hz of [30,60]){
  const {player,jacket,step,controls,rest}=outfit(t,hz);
  const position=jacket.geometry.getAttribute('position') as T.BufferAttribute;
  const version=position.version;
  const previous=rest.map(p=>p.clone());
  let total=0,maxLength=0,peakWidth=0,lowest=1;
  for(let frame=0;frame<6*hz;frame++){
   player.crouching=frame>hz*3&&frame<=hz*4;
   if(frame>4*hz&&frame<4.5*hz)player.yaw+=Math.PI*2/hz;
   step(frame<hz*.33?0:frame<hz*1.1?4.3:frame<hz*2.7?6.2:0);
   if(frame>=hz*1.5&&frame<hz*2.5){
    for(let i=0;i<controls.length;i++){
     assert.ok(controls[i].position.distanceToSquared(previous[i])>1e-14,
      `frozen panel ${i} in sprint frame ${frame} at ${hz} Hz`);
    }
   }
   controls.forEach((b,i)=>previous[i].copy(b.position));
   for(let i=16;i<32;i++){
    const p=controls[i],next=i===31?16:i+1;
    const length=p.position.distanceTo(controls[i-16].position)/rest[i].distanceTo(rest[i-16]);
    maxLength=Math.max(maxLength,length);
    lowest=Math.min(lowest,length);
    peakWidth=Math.max(peakWidth,p.position.distanceTo(controls[next].position)/rest[i].distanceTo(rest[next]));
    if(frame>=hz*1.5&&frame<hz*2.5)total+=p.position.distanceTo(rest[i]);
    assert.ok(Math.abs(p.quaternion.length()-1)<1e-5);
   }
  }
  assert.ok(maxLength<=1.05&&lowest>.78,`longitudinal range ${lowest}–${maxLength}`);
  assert.ok(peakWidth<1.35,`excessive crosswise stretch ${peakWidth}`);
  assert.equal(position.version,version);
  response.push(total/(16*hz));
 }
 assert.ok(response.every(v=>v>.04&&v<.18));
 assert.ok(Math.abs(response[0]-response[1])<.012,`inconsistent drape ${response}`);
});

// Measure the rendered cloth along the upper thigh normal, including folds
// and the overlapping jacket fronts. Skin the relevant vertices once per pose.
function hipSurface(mesh:T.SkinnedMesh){
 const geo=mesh.geometry,position=geo.getAttribute('position'),index=geo.index!;
 const ids=new Map<number,T.Vector3>(),faces:T.Triangle[]=[];
 function vertex(i:number){
  if(!ids.has(i))ids.set(i,new T.Vector3());
  return ids.get(i)!;
 }
 for(let i=0;i<index.count;i+=3){
  const a=index.getX(i);
  if(position.getY(a)<.6||position.getY(a)>1.05)continue;
  faces.push(new T.Triangle(vertex(a),vertex(index.getX(i+1)),vertex(index.getX(i+2))));
 }
 const hit=new T.Vector3();
 return {
  update(){for(const [i,v] of ids)mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld);},
  outside(ray:T.Ray){
   let distance=-1;
   for(const {a,b,c} of faces)if(ray.intersectTriangle(a,b,c,false,hit))distance=Math.max(distance,ray.origin.distanceTo(hit));
   return distance;
  },
 };
}

test('both jacket fronts clear the trouser surface in a sustained deep crouch',t=>{
 loadTextures(t);
 for(const hz of [15,30,60]){
  const {player,jacket,step}=outfit(t,hz),root=jacket.parent!;
  const trousers=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh&&o.material.map?.name.endsWith('/image-5.webp'));
  assert.ok(trousers);
  const outer=hipSurface(jacket),inner=hipSurface(trousers);
  const at=(name:string)=>root.getObjectByName(name)!.getWorldPosition(new T.Vector3());
  for(let f=0;f<hz;f++)step(0);
  player.crouching=true;
  for(let f=0;f<hz;f++)step(0);
  outer.update();inner.update();
  for(const side of ['L','R']){
   const hip=at('upperleg01.'+side),axis=at('lowerleg01.'+side).sub(hip).normalize();
   const normal=new T.Vector3(0,-axis.z,axis.y).normalize(),across=new T.Vector3().crossVectors(normal,axis).normalize();
   let hits=0;
   for(const offset of [-.03,0,.03])for(const d of [.16,.19,.22,.25,.28]){
    const ray=new T.Ray(hip.clone().addScaledVector(axis,d).addScaledVector(across,offset),normal);
    const coat=outer.outside(ray),leg=inner.outside(ray);
    if(coat<0||leg<0)continue;
    hits++;
    assert.ok(coat-leg>.002&&coat-leg<.09,`${hz} Hz, ${side}: jacket clearance ${coat-leg} m`);
   }
   assert.ok(hits>=6,'hem failed to cover the thigh');
   // Follow the stitched edge in the leg frame. The side panel must
   // reach around the raised thigh instead of ending up at the hip.
   const pos=jacket.geometry.getAttribute('position'),hem=jacket.geometry.getAttribute('hemUV');
   const vertex=new T.Vector3(),sign=side==='L'?-1:1;
   let front=-Infinity,outerSeam=-Infinity;
   for(let i=0;i<pos.count;i++){
    const x=sign*pos.getX(i),z=pos.getZ(i);
    if(x<.14||hem.getX(i)<22100)continue;
    const along=jacket.getVertexPosition(i,vertex).applyMatrix4(jacket.matrixWorld).sub(hip).dot(axis);
    if(x<.19&&z<-.14)front=Math.max(front,along);
    if(x>.19&&Math.abs(z)<.015)outerSeam=Math.max(outerSeam,along);
   }
   assert.ok(outerSeam>.16&&Math.abs(front-outerSeam)<.04,`${side} hem reaches ${front} and ${outerSeam} m`);
  }
 }
});

for(const hz of [15,30,60,120])test(`crouched spawn and recovery keep the hem outside the thigh at ${hz} Hz`,t=>{
 loadTextures(t);
 const {player,jacket,step}=outfit(t,hz),root=jacket.parent!;
 const trousers=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh&&o.material.map?.name.endsWith('/image-5.webp'));
 assert.ok(trousers);
 const outer=hipSurface(jacket),inner=hipSurface(trousers);
 const bone=(name:string)=>root.getObjectByName(name)!.getWorldPosition(new T.Vector3());
 player.crouching=true;
 for(let i=0;i<=hz+1;i++){
  if(i===hz+1)step(0,25); // Resume the cloth in a fully bent pose after distance culling.
  step(0);
  if(i!==0&&i!==2&&i<hz)continue;
  outer.update();inner.update();
  for(const s of ['L','R']){
   const hip=bone('upperleg01.'+s),leg=bone('lowerleg01.'+s).sub(hip).normalize();
   const up=new T.Vector3(0,-leg.z,leg.y).normalize();
   const lateral=new T.Vector3().crossVectors(up,leg).normalize().multiplyScalar(s==='L'?1:-1);
   let hits=0;
   for(const degrees of [40,60,80,100]){
    const a=degrees*Math.PI/180;
    const direction=up.clone().multiplyScalar(Math.cos(a)).addScaledVector(lateral,Math.sin(a));
    for(const d of [.16,.18,.20]){
     const ray=new T.Ray(hip.clone().addScaledVector(leg,d),direction);
     const cloth=outer.outside(ray),pants=inner.outside(ray);
     if(cloth<0||pants<0)continue;
     assert.ok(cloth>pants,`frame ${i} thigh ${s} at ${degrees} degrees exposed by ${pants-cloth} m`);
     hits++;
    }
   }
   assert.ok(hits>=5,`frame ${i} thigh ${s} uncovered`);
   if(i<hz)continue;
   // Follow the free front beyond the pocket after it has settled.
   // Leave clearance for the trousers without lifting a thick lip.
   let frontHits=0;
   for(const degrees of [0,20,40,60]){
    const a=degrees*Math.PI/180;
    const direction=up.clone().multiplyScalar(Math.cos(a)).addScaledVector(lateral,Math.sin(a));
    for(const d of [.22,.23,.24,.25]){
     const ray=new T.Ray(hip.clone().addScaledVector(leg,d),direction);
     const cloth=outer.outside(ray),pants=inner.outside(ray);
     if(cloth<0||pants<0)continue;
     const gap=cloth-pants;
     assert.ok(gap>.002&&gap<.032,`frame ${i} thigh ${s} front clearance ${gap} m`);
     frontHits++;
    }
   }
   assert.ok(frontHits>=3,`frame ${i} thigh ${s} front too short`);
  }
 }
});

test('raised knees fold the trousers beneath the two jacket fronts during sprint',t=>{
 loadTextures(t);
 for(const hz of [30,60]){
  const {jacket,step}=outfit(t,hz),root=jacket.parent!;
  const trousers=root.children.find((o):o is T.SkinnedMesh=>o instanceof T.SkinnedMesh&&o.material.map?.name.endsWith('/image-5.webp'));
  assert.ok(trousers);
  const outer=hipSurface(jacket),inner=hipSurface(trousers);
  const joint=(name:string)=>root.getObjectByName(name)!.getWorldPosition(new T.Vector3());
  let clearance=Infinity,sampled=0;
  for(let f=0;f<2*hz;f++){
   step(6.2);
   if(f<hz*.5)continue;
   for(const side of ['L','R']){
    const hip=joint('upperleg01.'+side),axis=joint('lowerleg01.'+side).sub(hip).normalize();
    if(axis.z>-.7)continue;
    const top=new T.Vector3(0,-axis.z,axis.y).normalize(),across=new T.Vector3().crossVectors(top,axis).normalize();
    outer.update();inner.update();
    for(const offset of [-.03,0,.03])for(const d of [.085,.11,.14,.17,.20,.23]){
     const ray=new T.Ray(hip.clone().addScaledVector(axis,d).addScaledVector(across,offset),top);
     const coat=outer.outside(ray),leg=inner.outside(ray);
     if(coat<0||leg<0)continue;
     sampled++;
     clearance=Math.min(clearance,coat-leg);
    }
   }
  }
  assert.ok(sampled>hz*6&&clearance>.002,`${sampled} overlaps at ${hz} Hz, clearance ${clearance} m`);
 }
});

test('a remote or fallen actor releases its coat without carrying momentum into the next life',t=>{
 loadTextures(t);
 const {player,step,controls,rest}=outfit(t,60);
 const settled=()=>controls.every((b,i)=>b.position.distanceTo(rest[i])<1e-6&&b.quaternion.w===1&&b.scale.z===1);
 for(let i=0;i<50;i++)step(6.2);
 assert.ok(!settled());
 step(6.2,25);assert.ok(settled());
 player.life++;player.x+=25;
 for(let i=0;i<30;i++)step(0);
 assert.ok(!settled());
 assert.ok(controls.every((b,i)=>b.position.distanceTo(rest[i])<.17));
 player.crouching=true;
 for(let i=0;i<60;i++)step(0);
 for(const side of [3,13]){
  assert.ok(controls[side].scale.z<controls[16+side].scale.z,'ease surplus fabric above the turned edge');
  assert.ok(controls[side].scale.z>.3,'preserve panel thickness when folded');
 }
 assert.equal(controls[16].scale.z,1,'keep the middle of the lap clear of the legs');
 player.hp=0;step(0);
 assert.ok(settled());
});
