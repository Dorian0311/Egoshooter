import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {createHuman} from '../client/humanoid';
import {makePlayer,weapons} from '../shared/game';

const data={
 ...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
 motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8')),
 coat:JSON.parse(readFileSync('public/shooter/characters/greatcoat/foundry.json','utf8')),
};

function actor(t:TestContext,hz:number){
 const player=makePlayer('stride','Stride','fr');
 Object.assign(player,{x:0,y:0,z:0,yaw:0,grounded:true,uniform:'foundry-rust'});
 const material=new T.MeshStandardMaterial(),human=createHuman(data,'fr','foundry',material,'foundry-rust');
 const root=human.group,dt=1/hz;
 t.after(()=>{human.dispose();material.dispose();});
 const ankles=['L','R'].map(side=>root.getObjectByName('foot.'+side)!);
 const knees=['L','R'].map(side=>root.getObjectByName('lowerleg01.'+side)!);
 const thighs=['L','R'].map(side=>root.getObjectByName('upperleg01.'+side)!);
 // Use the rendered leather sole, including skin weights. An ankle-height
 // check alone misses a planted boot rotating or cutting through the floor.
 const boots=root.children.find((mesh):mesh is T.SkinnedMesh=>
  mesh instanceof T.SkinnedMesh&&mesh.material instanceof T.MeshStandardMaterial&&
  mesh.material.map?.name.endsWith('/image-5.webp')===true);
 assert.ok(boots);
 const position=boots.geometry.getAttribute('position'),soles:number[][]=[[],[]];
 for(let i=0;i<position.count;i++){
  if(position.getY(i)<.032)soles[Number(position.getX(i)>0)].push(i);
 }
 assert.ok(soles.every(vertices=>vertices.length>3));
 const vertex=new T.Vector3();
 let elapsed=0;
 return {
  player,
  hips:root.getObjectByName('root')!,
  knees,thighs,root,
  now:()=>elapsed,
  weapon:root.getObjectByName('held-weapon')!,
  tick(dx=0,dz=0,turn=0,delta=dt,sprinting=Math.hypot(dx,dz)>5){
   player.x+=dx*delta;player.z+=dz*delta;player.yaw+=turn*delta;
   player.sprinting=sprinting;
   root.position.set(player.x,0,player.z);root.rotation.y=player.yaw;
   human.update(player,elapsed,delta);elapsed+=delta*1000;root.updateMatrixWorld(true);
   return ankles.map(foot=>foot.getWorldPosition(new T.Vector3()));
  },
  soles(){
   return soles.map(ids=>{
    const center=new T.Vector3();let low=Infinity,toe=Infinity,heel=Infinity,count=0;
    for(const i of ids){
     boots.applyBoneTransform(i,vertex.fromBufferAttribute(position,i)).applyMatrix4(boots.matrixWorld);
     low=Math.min(low,vertex.y);
     // The curved toe takes over from the flatter center at push-off.
     if(position.getZ(i)<-.135)toe=Math.min(toe,vertex.y);
     if(position.getZ(i)>.016)heel=Math.min(heel,vertex.y);
     if(position.getY(i)<.008){center.add(vertex);count++;}
    }
    return {low,toe,heel,center:center.multiplyScalar(1/count)};
   });
  },
 };
}

function mockImages(t:TestContext){
 t.mock.method(T.TextureLoader.prototype,'load',(url:string)=>Object.assign(new T.Texture(),{name:url}));
}

test('a standing foundry actor sits back into a crouch with a planted forefoot and a continuous spine',t=>{
 mockImages(t);
 for(const hz of [15,30,60]){
  const rig=actor(t,hz),ankles=['L','R'].map(side=>rig.root.getObjectByName('foot.'+side)!);
  const at=(joint:T.Object3D)=>joint.getWorldPosition(new T.Vector3());
  const rotation=(joint:T.Object3D)=>joint.getWorldQuaternion(new T.Quaternion());
  const torso=['spine05','spine04','spine03','spine02','spine01'].map(n=>rig.root.getObjectByName(n)!);
  const degrees=T.MathUtils.radToDeg;
  for(let i=0;i<hz;i++)rig.tick();
  for(let i=0;i<2;i++){
   const knee=at(rig.knees[i]);
   const flex=180-degrees(at(rig.thighs[i]).sub(knee).angleTo(at(ankles[i]).sub(knee)));
   assert.ok(flex>6&&flex<25,`idle knee flexion ${flex}°`);
  }
  const standing=at(rig.hips);
  let prev=standing;
  for(const crouch of [true,false]){
   rig.player.crouching=crouch;
   for(let frame=0;frame<hz;frame++){
    rig.tick();
    const hip=at(rig.hips);
    assert.ok(hip.distanceTo(prev)*hz<2.6,'pelvis snapped during stance change');
    prev=hip;
    for(let i=1;i<torso.length;i++){
     assert.ok(rotation(torso[i]).angleTo(rotation(torso[i-1]))<.23,'single joint took the entire bend');
    }
    const soles=rig.soles();
    for(let i=0;i<2;i++){
     const shin=at(rig.knees[i]).sub(at(ankles[i])).applyQuaternion(rotation(ankles[i]).invert());
     const flex=degrees(Math.atan2(-shin.z,shin.y));
     assert.ok(flex<39,`ankle flexion ${flex}° at ${hz}Hz, frame ${frame}`);
     assert.ok(Math.abs(soles[i].low)<.011,'boot left the floor or sank into it');
    }
   }
   const [lead,rear]=rig.soles();
   if(crouch){
    assert.ok(at(rig.hips).z-standing.z>.10);
    assert.ok(lead.heel<.012&&rear.toe<.012&&rear.heel>.06&&rear.heel<.14);
   }else{
    assert.ok(standing.distanceTo(at(rig.hips))<.025);
    assert.ok(lead.heel<.012&&rear.heel<.012);
   }
  }
 }
});

test('shoulders bank into a cut, level out and reverse without rolling the head',t=>{
 mockImages(t);
 for(const hz of [20,30,60]){
  const rig=actor(t,hz),chest=rig.root.getObjectByName('spine01')!,head=rig.root.getObjectByName('head')!;
  const side=(node:T.Object3D)=>new T.Vector3(0,1,0).applyQuaternion(node.getWorldQuaternion(new T.Quaternion())).x;
  for(let i=0;i<hz;i++)rig.tick();
  for(const sign of [1,-1]){
   let peak=0,tilt=0;
   for(let i=0;i<hz;i++){
    rig.tick(3.6*sign);
    if(i<hz*.3)peak=Math.max(peak,sign*side(chest));
    tilt=Math.max(tilt,Math.abs(side(head)));
   }
   assert.ok(peak>.055&&peak<.20,`${hz} Hz side transfer ${peak}`);
   assert.ok(tilt<.06,`head rolled with shoulders ${tilt}`);
  }
  for(let i=0;i<hz;i++)rig.tick();
  assert.ok(Math.abs(side(chest))<.015);
 }
});

test('the neck leans into the sprint while the head maintains a forward sight line',t=>{
 mockImages(t);
 for(const hz of [30,60]){
  const rig=actor(t,hz);
  const head=rig.root.getObjectByName('head')!,neck=rig.root.getObjectByName('neck01')!;
  const offset=()=>head.getWorldPosition(new T.Vector3()).sub(neck.getWorldPosition(new T.Vector3()));
  for(let i=0;i<hz;i++)rig.tick();
  const idle=offset();
  let shift=0,height=0;
  for(let i=0;i<2*hz;i++){
   rig.tick(0,-6.2);
   if(i<hz)continue;
   const v=offset(),facing=new T.Vector3(0,0,-1).applyQuaternion(head.getWorldQuaternion(new T.Quaternion()));
   assert.ok(facing.z<-.96&&Math.abs(facing.y)<.2,'head followed the chest down');
   shift+=idle.z-v.z;height+=v.y;
  }
  assert.ok(shift/hz>.02&&height/hz<idle.y-.009,'neck stayed vertical while sprinting');
 }
});

test('a loaded run follows speed and alternating footfalls even with a delayed sprint flag',t=>{
 mockImages(t);
 for(const hz of [30,60,120]){
  const rig=actor(t,hz),gun=rig.weapon,neck=rig.root.getObjectByName('neck01')!;
  const at=(joint:T.Object3D)=>joint.getWorldPosition(new T.Vector3());
  const previous=new T.Quaternion();
  function run(speed:number,flag:boolean){
   let pitch=0,lean=0,lo=Infinity,hi=-Infinity;
   for(let frame=0;frame<2*hz;frame++){
    previous.copy(gun.quaternion);
    rig.tick(0,-speed,0,1/hz,flag);
    if(frame>0)assert.ok(previous.angleTo(gun.quaternion)*hz<6,'stock snapped at '+speed+' m/s');
    if(frame<hz)continue;
    pitch+=gun.rotation.x/hz;
    lean+=(at(rig.hips).z-at(neck).z)/hz;
    lo=Math.min(lo,gun.rotation.y);hi=Math.max(hi,gun.rotation.y);
   }
   return {pitch,lean,sweep:hi-lo};
  }
  const blocked=run(0,true),jog=run(4.3,false),stillJog=run(4.3,true),sprint=run(6.2,false),rest=run(0,false);
  assert.ok(Math.abs(blocked.pitch-rest.pitch)<.002,'running into a wall lowered the muzzle');
  assert.ok(Math.abs(jog.pitch-stillJog.pitch)<.01&&Math.abs(jog.lean-stillJog.lean)<.018,'button changed the physical stride');
  assert.ok(jog.pitch<rest.pitch-.06&&sprint.pitch<jog.pitch-.10);
  assert.ok(sprint.lean>jog.lean+.04&&jog.lean>rest.lean+.04);
  assert.ok(sprint.sweep>jog.sweep+.05&&sprint.sweep<.27);
 }
});

test('the carried weapon follows the actual stride, settles on stops and stays steady while firing',t=>{
 mockImages(t);
 const rig=actor(t,60);
 // Sample a complete 2.48 m left/right cycle in exactly 36 frames.
 const advance=2.48*60/36;
 for(let i=0;i<60;i++)rig.tick(0,-advance);
 function sample(speed:number,frames=36){
  return Array.from({length:frames},()=>{
   rig.tick(0,-speed);
   return rig.weapon.position.clone();
  });
 }
 const spread=(cycle:T.Vector3[])=>new T.Box3().setFromPoints(cycle).getSize(new T.Vector3());
 const first=sample(advance),second=sample(advance);
 assert.ok(spread(first).x>.02&&spread(first).y>.015);
 for(let i=0;i<first.length;i++)assert.ok(Math.abs(first[i].x-second[i].x)<.0002);
 const fire=()=>{rig.player.fireAt=rig.now()+weapons[rig.player.weapon].interval;};
 fire();
 for(let i=0;i<20;i++)rig.tick(0,-advance);
 fire();
 // The weapon begins to lower 560 ms after a shot. Keep the same 533 ms
 // firing window regardless of the duration of a full stride.
 const firing=spread(sample(advance,32)).x;
 assert.ok(firing<.006,`lateral displacement while firing: ${firing}`);
 rig.player.fireAt=0;
 sample(0);
 assert.ok(spread(sample(0)).x<.0002);
});

test('loaded work boots keep contact during reverse, strafe, diagonal and sprint strides',t=>{
 mockImages(t);
 for(const hz of [30,60])for(const [vx,vz] of [[0,3.6],[3.6,0],[-2.5,-2.5],[0,-4.3],[0,-6.2]]){
  const rig=actor(t,hz);
  for(let i=0;i<hz;i++)rig.tick(vx,vz);
  let previous=rig.soles(),low=Infinity,drift=0,contacts=0;
  for(let i=0;i<hz*2;i++){
   rig.tick(vx,vz);const next=rig.soles();
   for(let j=0;j<2;j++){
    const a=previous[j].center,b=next[j].center;
    low=Math.min(low,next[j].low);
    if(Math.max(a.y,b.y)<.022){
     contacts++;drift+=Math.hypot(b.x-a.x,b.z-a.z);
    }
   }
   previous=next;
  }
  const gait=`${vx}/${vz} m/s at ${hz} Hz`;
  assert.ok(contacts>hz*.45,`${gait}: only ${contacts} contacts`);
  assert.ok(low>-.012&&low<.015,`${gait}: ground error ${low} m`);
  assert.ok(drift*hz/contacts<.22,`${gait}: contact drift ${drift*hz/contacts} m/s`);
 }
});

test('a lateral push opens the stance and the trailing boot closes without crossing',t=>{
 mockImages(t);
 const rig=actor(t,60);
 const idle=rig.tick(),first=rig.tick(3.6);
 assert.ok(first[1].distanceTo(idle[1])<.045,'the leading boot jumped off the floor');
 for(const sign of [1,-1]){
  let narrow=Infinity,wide=0,peak=0,load=0;
  const support=[0,0];
  for(let i=0;i<120;i++){
   const feet=rig.tick(3.6*sign);
   if(i<30)continue;
   const width=feet[1].x-feet[0].x,boots=rig.soles();
   narrow=Math.min(narrow,width);wide=Math.max(wide,width);
   peak=Math.max(peak,boots[0].low,boots[1].low);
   for(let j=0;j<2;j++)if(boots[j].low<.015&&boots[1-j].low>.04){
    support[j]++;
    load+=(j===0?-1:1)*rig.hips.position.x;
   }
  }
  assert.ok(narrow>.095&&narrow<.25&&wide>.73&&wide<1.16,`stance ${narrow} to ${wide}`);
  assert.ok(peak>.08&&peak<.17,`sole height ${peak}`);
  assert.ok(Math.min(...support)>16&&load/(support[0]+support[1])>.015,`single support ${support}, shift ${load}`);
 }
});

test('a changing render rate preserves the support leg through cuts and braking',t=>{
 mockImages(t);
 const reference=actor(t,60),slow=actor(t,15),variable=actor(t,60);
 // All three traverse the same path. Compare poses at common timestamps
 // without resampling the animation between the real display frames.
 const intervals=[4,2,1,1,3,1];
 for(const [x,z,turn=0] of [[0,0],[3.6,0],[-3.6,0],[0,0],[0,-4.3],[0,-6.2],[0,0],[0,0,2.4]]){
  let frame=0,next=0,peak=0;
  for(let i=1;i<=60;i++){
   const feet=reference.tick(x,z,turn);
   function compare(other:T.Vector3[]){
    for(let j=0;j<2;j++)peak=Math.max(peak,feet[j].distanceTo(other[j]));
   }
   if(i%4===0)compare(slow.tick(x,z,turn));
   const ticks=intervals[next%intervals.length];
   if(i===frame+ticks){compare(variable.tick(x,z,turn,ticks/60));frame=i;next++;}
  }
  assert.ok(peak<.04,`${x}/${z} m/s, ${turn} rad/s, inter-frame ankle error ${peak}`);
 }
});

test('armed advance rolls off the forefoot and recovers the heel without a sprint flag',t=>{
 mockImages(t);
 for(const hz of [30,60]){
  const rig=actor(t,hz);
  for(let i=0;i<hz;i++)rig.tick(0,-4.3);
  let roll=0,flight=0,recovery=0,down=0,height=0,speed=0;
  for(let i=0;i<hz*3;i++){
   const feet=rig.tick(0,-4.3),soles=rig.soles();
   const y=rig.hips.getWorldPosition(new T.Vector3()).y,v=(y-height)*hz;
   if(i>=2)down=Math.min(down,(v-speed)*hz);
   height=y;speed=v;
   if(soles.every(sole=>sole.low>.018))flight++;
   for(const [index,sole] of soles.entries()){
    if(feet[index].z<rig.player.z+.12)continue;
    if(sole.toe<.018)roll=Math.max(roll,sole.heel-sole.toe);
    if(sole.low>.075)recovery=Math.max(recovery,sole.heel-sole.toe);
   }
  }
  assert.equal(rig.player.sprinting,false);
  assert.ok(roll>.10&&recovery>.14,`heel lift ${roll}, recovery ${recovery}`);
  assert.ok(flight>hz*.38&&flight<hz*1.1,`airborne frames ${flight} at ${hz} Hz`);
  assert.ok(Math.abs(down+9.81)<.6,`acceleration ${down}`);
 }
});

test('sprint rolls off the ball of the foot and enters a ballistic flight without a high knee snap',t=>{
 mockImages(t);
 for(const hz of [30,60]){
  const rig=actor(t,hz),knee=new T.Vector3(),thigh=new T.Vector3(),hip=new T.Vector3();
  for(let i=0;i<hz;i++)rig.tick(0,-6.2);
  let lastHeight=0,lastSpeed=0,lastAcceleration=0,minHip=Infinity,maxKnee=0,extension=0;
  let flight=0,roll=0,down=0,jerk=0,contacts=0,drift=0,previous=rig.soles();
  for(let i=0;i<3*hz;i++){
   const ankles=rig.tick(0,-6.2),soles=rig.soles();
   const height=rig.hips.getWorldPosition(hip).y;
   minHip=Math.min(minHip,height);
   const velocity=(height-lastHeight)*hz,acceleration=(velocity-lastSpeed)*hz;
   if(i>=3){
    down=Math.min(down,acceleration);
    jerk=Math.max(jerk,Math.abs(acceleration-lastAcceleration)*hz);
   }
   lastHeight=height;lastSpeed=velocity;lastAcceleration=acceleration;
   if(soles.every(sole=>sole.low>.018))flight++;
   for(let j=0;j<2;j++){
    const foot=ankles[j],sole=soles[j],before=previous[j].center;
    rig.knees[j].getWorldPosition(knee);
    rig.thighs[j].getWorldPosition(thigh);
    maxKnee=Math.max(maxKnee,knee.y);
    if(foot.z>rig.player.z+.12){
     if(sole.toe<.018)roll=Math.max(roll,sole.heel-sole.toe);
     extension=Math.max(extension,thigh.distanceTo(foot));
    }
    if(Math.max(sole.center.y,before.y)<.022){
     contacts++;drift+=hz*Math.hypot(sole.center.x-before.x,sole.center.z-before.z);
    }
   }
   previous=soles;
  }
  assert.ok(minHip>.825&&maxKnee<.71,`hip ${minHip}, knee ${maxKnee}`);
  assert.ok(roll>.12&&extension>.855,`heel lift ${roll}, extension ${extension}`);
  assert.ok(flight>hz*.8&&flight<hz*1.35,`airborne frames ${flight} at ${hz} Hz`);
  assert.ok(Math.abs(down+9.81)<.6&&jerk<670,`acceleration ${down}, jerk ${jerk}`);
  assert.ok(contacts>hz*.55&&drift/contacts<.07,`sole drift ${drift/contacts}`);
 }
});

test('turns in place replant each boot without dragging the support foot',t=>{
 mockImages(t);
 const rig=actor(t,60),raised=new Set<number>();
 let previous=rig.tick();
 for(let i=0;i<114;i++){
  const next=rig.tick(0,0,i<72?1.8:0);
  const planted=next.some((foot,index)=>{
   const old=previous[index];
   return Math.max(foot.y,old.y)<.09&&Math.hypot(foot.x-old.x,foot.z-old.z)<.002;
  });
  assert.ok(planted,`no supporting boot at frame ${i}`);
  next.forEach((v,j)=>{if(v.y>.125)raised.add(j);});
  previous=next;
 }
 assert.equal(raised.size,2);
 assert.ok(previous.every(foot=>foot.y<.09));
});

test('takeoff and touchdown carry the last ankle pose into the next clip',t=>{
 mockImages(t);
 for(const speed of [0,3.6,6.2]){
  const rig=actor(t,60);
  let previous=rig.tick();
  for(let i=0;i<60;i++)previous=rig.tick(0,-speed);
  for(let i=0;i<=36;i++){
   rig.player.grounded=i===36;
   rig.player.vy=i===36?0:5.5-i*.3;
   const next=rig.tick(0,-speed);
   if(i===18)assert.ok(next.some(foot=>foot.y>.28));
   if(i===0||i===36)next.forEach((v,j)=>{
    assert.ok(v.distanceTo(previous[j])<.16,`jump cut at frame ${i} and speed ${speed}`);
   });
   previous=next;
  }
 }
});

test('sprint push-off and braking shift mass over the feet without a vertical drop',t=>{
 mockImages(t);
 for(const hz of [30,60]){
  const rig=actor(t,hz),hip=rig.hips.position;
  for(let i=0;i<hz/2;i++)rig.tick();
  let launch=-Infinity,brake=Infinity,bottom=Infinity,peak=0,acceleration=0;
  for(let i=0;i<hz;i++){
   rig.tick(0,-6.2);
   if(i<hz*.24)launch=Math.max(launch,hip.z);
  }
  let y=hip.y,last=0;
  for(let i=0;i<hz/2;i++){
   rig.tick();
   const v=(hip.y-y)*hz;
   if(i>0)acceleration=Math.max(acceleration,Math.abs((v-last)*hz));
   y=hip.y;last=v;
   bottom=Math.min(bottom,y);peak=Math.max(peak,Math.abs(v));
   brake=Math.min(brake,hip.z);
  }
  assert.ok(launch>.08&&brake<.035,`fore-aft transfer ${launch} to ${brake}`);
  assert.ok(bottom>.795&&peak<1.2&&acceleration<38,`stop ${hz} Hz, hip ${bottom}, speed ${peak}, acceleration ${acceleration}`);
  assert.ok(rig.soles().every(sole=>sole.low<.009));
 }
});

test('a sudden sprint cut redirects the free boot gradually',t=>{
 mockImages(t);
 for(const [x,z] of [[0,3.6],[3.6,0]]){
  const rig=actor(t,60);
  for(let i=0;i<29;i++)rig.tick(0,-6.2);
  const feet=rig.tick(0,-6.2),knees=rig.knees.map(joint=>joint.getWorldPosition(new T.Vector3()));
  const next=rig.tick(x,z);
  for(let i=0;i<2;i++){
   const step=feet[i].distanceTo(next[i]);
   const knee=knees[i].distanceTo(rig.knees[i].getWorldPosition(new T.Vector3()));
   assert.ok(step<.095&&knee<.16,`cut to ${x}/${z}, ankle ${step} m, knee ${knee} m`);
  }
 }
});

test('a late sprint stop transfers load without locking the knee or hanging over the floor',t=>{
 mockImages(t);
 for(const intervals of [[1],[4,1,1,3,2,1]]){
  const rig=actor(t,60);
  const kneeAngles=(ankles:T.Vector3[])=>ankles.map((ankle,j)=>{
   const knee=rig.knees[j].getWorldPosition(new T.Vector3());
   const thigh=rig.thighs[j].getWorldPosition(new T.Vector3());
   return T.MathUtils.radToDeg(thigh.sub(knee).angleTo(ankle.clone().sub(knee)));
  });
  for(let i=0;i<30;i++)rig.tick();
  // Stop before toe-off, at full extension and during heel recovery.
  for(const steps of [36,38,40,42,44]){
   for(let i=1;i<steps;i++)rig.tick(0,-6.2);
   let last=kneeAngles(rig.tick(0,-6.2));
   let flight=0,extension=0,speed=0,elapsed=0;
   for(let i=0;elapsed<.56;i++){
    const dt=intervals[i%intervals.length]/60;
    const angles=kneeAngles(rig.tick(0,0,0,dt));
    for(let j=0;j<2;j++){
     extension=Math.max(extension,angles[j]);
     speed=Math.max(speed,Math.abs(angles[j]-last[j])/dt);
    }
    if(rig.soles().every(boot=>boot.low>.018))flight+=dt;
    elapsed+=dt;last=angles;
   }
   assert.ok(extension<168&&speed<1250&&flight<.085,
    `stop after ${steps} frames at ${intervals}, knee ${extension}°, ${speed}°/s, flight ${flight} s`);
  }
 }
});

test('direction changes keep the recovering boot out of the floor',t=>{
 mockImages(t);
 for(const hz of [30,60]){
  const rig=actor(t,hz);
  for(const [x,z] of [[0,-4.3],[0,4.3],[3.6,0],[-3.6,0],[0,0]]){
   let low=Infinity;
   for(let i=0;i<hz;i++){
    rig.tick(x,z);
    if(i<hz*.45)for(const boot of rig.soles())low=Math.min(low,boot.low);
   }
   assert.ok(low>-.009,`${hz} Hz, ${x}/${z}, low point ${low}`);
  }
 }
});

test('reversals and sprint stops release the previous step continuously',t=>{
 mockImages(t);
 for(const [vx,vz,x,z] of [[0,-3.6,0,3.6],[3.6,0,-3.6,0],[0,-6.2,0,0]]){
  const rig=actor(t,60);
  let previous=rig.tick();
  for(let i=0;i<120;i++)previous=rig.tick(vx,vz);
  for(let i=0;i<42;i++){
   const next=rig.tick(x,z);
   for(let j=0;j<2;j++){
    const a=previous[j],b=next[j];
    assert.ok(a.distanceTo(b)<.18,`ankle discontinuity ${a.distanceTo(b)} m`);
    if(Math.max(a.y,b.y)<.098)assert.ok(a.distanceTo(b)<.04);
   }
   previous=next;
  }
  if(!x&&!z)assert.ok(previous.every(foot=>foot.y<.09));
 }
});
