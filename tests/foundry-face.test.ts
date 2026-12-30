import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {createHuman} from '../client/humanoid';
import {createAnatomy} from '../client/anatomy';
import {foundryVariant} from '../client/foundryFighter';
import {eyeData} from '../client/millEyes';
import {makePlayer,weapons} from '../shared/game';

const data={
 ...JSON.parse(readFileSync('public/shooter/characters/humanoid.json','utf8')),
 motion:JSON.parse(readFileSync('public/shooter/animations/locomotion.json','utf8')),
 coat:[],
};
function fixture(id?:string){
 const p=makePlayer(id??'probe','Test','de');
 Object.assign(p,{x:0,z:0,yaw:0,grounded:true});
 const material=new T.MeshStandardMaterial();
 const human=createHuman(data,'de','foundry',material,'foundry-blue',false,id);
 material.dispose();
 const bone=(name:string)=>human.group.getObjectByName(name)!;
 const skin=human.group.children.find(o=>o instanceof T.SkinnedMesh) as T.SkinnedMesh;
 const positions=skin.geometry.getAttribute('position') as T.BufferAttribute;
 const inverse=new T.Matrix4(),point=new T.Vector3(),head=bone('head');
 // Read deformed vertices in the head's reference frame so running, aiming
 // or recoil cannot pass the test just by moving the entire character.
 function landmark(x:number,y:number,z:number){
  const at=new T.Vector3(x,y,z);
  let nearest=Infinity,index=0;
  for(let i=0;i<positions.count;i++){
   const distance=point.fromBufferAttribute(positions,i).distanceToSquared(at);
   if(distance<nearest){nearest=distance;index=i;}
  }
  assert.ok(nearest<.005**2);
  return ()=>skin.applyBoneTransform(index,point.fromBufferAttribute(positions,index)).applyMatrix4(inverse).y;
 }
 function frame(time:number,distance=1,dt=1/60){
  human.group.rotation.y=p.yaw;
  human.update(p,time,dt,time,distance);
  human.group.updateMatrixWorld(true);
  inverse.copy(head.matrixWorld).invert().multiply(skin.matrixWorld);
 }
 const rotation=()=>human.group.quaternion.clone().invert().multiply(head.getWorldQuaternion(new T.Quaternion()));
 const upper=landmark(.031,1.671,-.148),lower=landmark(.031,1.664,-.148);
 const lip=landmark(0,1.5933,-.1635),mouth=landmark(0,1.5953,-.1625);
 const tint=skin.geometry.getAttribute('color');
 return {p,bone,geometry:skin.geometry,positions,tint,frame,rotation,eyeGap:()=>upper()-lower(),lipGap:()=>mouth()-lip(),dispose:human.dispose};
}

test('the work jacket covers torso marks without querying blinking skin or gloves',()=>{
 for(const id of ['crew-0','crew-1','crew-2']){
  const f=fixture(id);
  try{
   const pos=f.positions,index=f.geometry.index!;
   f.frame(0);
   for(let j=0;j<index.count;j+=3){
    const a=index.getX(j),b=index.getX(j+1),c=index.getX(j+2);
    if(Math.min(pos.getY(a),pos.getY(b),pos.getY(c))>1.395||Math.max(pos.getY(a),pos.getY(b),pos.getY(c))<.91)continue;
    assert.ok(Math.max(pos.getX(a),pos.getX(b),pos.getX(c))<-.119||Math.min(pos.getX(a),pos.getX(b),pos.getX(c))>.119);
   }
  }finally{f.dispose();}
 }
});

test('both ears retain their folds with positive face areas on all three batched portraits',()=>{
 let reference:T.TypedArray|undefined;
 for(const id of ['crew-0','crew-1','crew-2']){
  const f=fixture(id);
  try{
   const {position,normal,skinIndex,color}=f.geometry.attributes,index=f.geometry.index!;
   if(reference){
    assert.equal(index.count,reference.length);
    assert.ok(reference.every((v,i)=>index.getX(i)===v));
   }
   else reference=index.array;
   const source=data.positions.length/3,ears=[0,0],contrast=[Infinity,0];
   const refined=new Set<number>();
   for(let k=source;k<position.count;k++){
    const x=position.getX(k),y=position.getY(k),z=position.getZ(k);
    if(Math.abs(x)<=.071||y<1.618||y>1.681||z<-.068||z>-.030)continue;
    assert.equal(data.bones[skinIndex.getX(k)].name,'head');
    ears[x<0?0:1]++;refined.add(k);
    const warmth=color.getX(k)/color.getY(k);
    contrast[0]=Math.min(contrast[0],warmth);contrast[1]=Math.max(contrast[1],warmth);
   }
   assert.equal(ears[0],ears[1]);assert.ok(ears[0]>225&&ears[0]<330);
   assert.ok(contrast[1]-contrast[0]>.16);
   const v=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3(),n=new T.Vector3();
   let faces=0;
   for(let i=0;i<index.count;i+=3){
    const x=index.getX(i),y=index.getX(i+1),z=index.getX(i+2);
    if(!refined.has(x)&&!refined.has(y)&&!refined.has(z))continue;
    v.fromBufferAttribute(position,x);
    a.fromBufferAttribute(position,y).sub(v);b.fromBufferAttribute(position,z).sub(v);
    n.fromBufferAttribute(normal,x).add(v.fromBufferAttribute(normal,y)).add(v.fromBufferAttribute(normal,z));
    assert.ok(a.cross(b).dot(n)>1e-8);
    faces++;
   }
   assert.ok(faces>1300);
  }finally{f.dispose();}
 }
});

test('facial landmarks stay on their atlas tile through a blink and the transition to remains',()=>{
 const png=readFileSync('public/shooter/characters/foundry-faces.png');
 assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[2172,724]);
 const material=new T.MeshStandardMaterial();
 const faceImage={width:2172,height:724} as HTMLImageElement;
 for(const id of ['crew-0','crew-1','crew-2']){
  const human=createHuman({...data,faceImage},'fr','foundry',material,'foundry-rust',false,id);
  const anatomy=createAnatomy(human.group);
  try{
   const skin=human.group.children.find(o=>o instanceof T.SkinnedMesh) as T.SkinnedMesh;
   const uv=skin.geometry.getAttribute('portrait'),pos=skin.geometry.getAttribute('position');
   const tile=foundryVariant(id);
   let samples=0,neck=0,flank=0,flankWeight=0;
   for(let i=0;i<uv.count;i++){
    const x=Math.abs(pos.getX(i)),y=pos.getY(i),z=pos.getZ(i);
    if(x>.047&&x<.067&&y>1.563&&y<1.625&&z<-.083&&z>-.114){
     flank++;flankWeight+=uv.getZ(i);
    }
    if(uv.getZ(i)<-.1){
     assert.equal(Math.floor(uv.getX(i)*3),tile);
     const row=(1-uv.getY(i))*724;
     assert.ok(row>88&&row<175);
     assert.ok(pos.getY(i)>1.46&&pos.getY(i)<1.54);
     neck++;
    }
    if(uv.getZ(i)>.1){
     assert.equal(Math.floor(uv.getX(i)*3),tile);
     assert.ok(uv.getY(i)>0&&uv.getY(i)<1);
     samples++;
    }
    if(Math.abs(Math.abs(pos.getX(i))-.031)<.008&&Math.abs(pos.getY(i)-1.667)<.004)assert.equal(uv.getZ(i),0);
   }
   assert.ok(samples>200);
   assert.ok(neck>45);
   assert.ok(flank>20&&flankWeight/flank>.4,'facial hair should wrap around the jaw');
   const before=uv.array.slice();
   human.update(makePlayer(id,'Test','fr'),3305,1/60);
   assert.deepEqual(uv.array,before);
   const head=anatomy.detach('head')!;
   const surface=head.children.find(o=>o instanceof T.Mesh&&o.geometry.hasAttribute('portrait')) as T.Mesh;
   const copy=surface.geometry.getAttribute('portrait');
   assert.equal(copy.count,surface.geometry.getAttribute('position').count);
   assert.ok(Array.isArray(surface.material)&&Array.isArray(skin.material));
   assert.equal(surface.material[1].customProgramCacheKey(),skin.material[1].customProgramCacheKey());
   assert.equal(surface.material[1].onBeforeCompile,skin.material[1].onBeforeCompile);
   const compile:T.Material['onBeforeCompile']=surface.material[1].onBeforeCompile;
   const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
   compile.call(surface.material[1],shader as Parameters<typeof compile>[0],{} as T.WebGLRenderer);
   assert.ok(shader.uniforms.faceAtlas.value instanceof T.Texture);
   assert.match(shader.fragmentShader,/roughnessFactor-gloss/);
   assert.match(shader.fragmentShader,/skinGrain\(patchUV/);
   assert.match(shader.vertexShader,/float orbit=float\(roots\.z/);
   assert.match(shader.fragmentShader,/float socket=vRoots\.w\*/);
   // The jaw and neck atlas tiles meet at an edge whose interpolated UVs
   // pass the eyelid. Only real socket vertices may receive the shadow.
   const roots=skin.geometry.attributes.roots;
   let lidVertices=0;
   for(let i=0;i<pos.count;i++){
    const active=roots.getZ(i)>900&&roots.getZ(i)<980&&uv.getY(i)>.49&&uv.getY(i)<.75;
    if(active)assert.ok(pos.getY(i)>1.61&&pos.getY(i)<1.72);
    if(Math.abs(Math.abs(pos.getX(i))-.032)<.012&&pos.getZ(i)<-.14&&Math.abs(pos.getY(i)-1.667)<.008){
     assert.ok(active);lidVertices++;
    }
   }
   assert.ok(lidVertices>80);
   assert.match(shader.fragmentShader,/perturbNormalArb\(-vViewPosition,normal,clamp\(relief/);
   for(let i=0;i<copy.count;i++)if(copy.getZ(i)>.1)assert.equal(Math.floor(copy.getX(i)*3),tile);
   head.traverse(o=>{if(o instanceof T.Mesh){
    o.geometry.dispose();
    for(const m of [o.material].flat())m.dispose();
   }});
  }finally{anatomy.dispose();human.dispose();}
 }
 material.dispose();
});

test('knit rows pass over the rolled lip with no change of normal across the wrap',()=>{
 const f=fixture();
 try{
  const {geometry:g,material}=f.bone('foundry-collar') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;
  const {position,uv,normal}=g.attributes;
  const stride=Array.from({length:uv.count},(_,i)=>i).find(i=>uv.getY(i)>0)!;
  assert.ok(stride>60&&uv.count%stride===0);
  const a=new T.Vector3(),b=new T.Vector3();
  for(let i=0;i<uv.count;i+=stride){
   const end=i+stride-1;
   for(const field of [position,normal]){
    a.fromBufferAttribute(field,i);b.fromBufferAttribute(field,end);
    assert.ok(a.distanceTo(b)<1e-6);
   }
   assert.equal(uv.getY(end),uv.getY(i));
   if(i)assert.ok(uv.getY(i)>uv.getY(i-stride));
   const span=uv.getX(end)-uv.getX(i);
   assert.ok(span>0&&span%2===0);
  }
  const copy=material.clone();
  assert.equal(copy.onBeforeCompile,material.onBeforeCompile);
  const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
  const compile=copy.onBeforeCompile;
  compile.call(copy,shader as Parameters<typeof compile>[0],{} as T.WebGLRenderer);
  assert.match(shader.vertexShader,/vKnit=uv/);
  assert.match(shader.fragmentShader,/fwidth\(vKnit\)/);
  copy.dispose();
 }finally{f.dispose();}
});

test('foundry portraits have distinct hairlines, crown heights and profiles in one opaque hair draw each',()=>{
 const origin=new T.Vector3().fromArray(data.bones.find((bone:{name:string})=>bone.name==='head').head);
 const material=new T.MeshStandardMaterial(),height:number[]=[],front:number[]=[],nose:number[]=[];
 const point=new T.Vector3();
 for(const id of ['crew-0','crew-1','crew-2']){
  const variant=foundryVariant(id);
  const actor=createHuman(data,'de','foundry',material,'foundry-blue',false,id);
  const copy=createHuman(data,'de','foundry',material,'foundry-blue',false,id);
  try{
   const hair=actor.group.getObjectByName('foundry-hair') as T.Mesh;
   const other=copy.group.getObjectByName('foundry-hair') as T.Mesh;
   assert.ok(hair.material instanceof T.MeshStandardMaterial&&!hair.material.transparent);
   assert.notEqual(hair.geometry,other.geometry);
   const strands=hair.geometry.getAttribute('position');
   assert.equal(strands.array,other.geometry.getAttribute('position').array);
   assert.ok(hair.geometry.index&&other.geometry.index);
   assert.notEqual(hair.geometry.index.array,other.geometry.index.array);
   assert.ok(strands.count<30000);
   height[variant]=-Infinity;front[variant]=Infinity;
   for(let i=0;i<strands.count;i++){
    point.fromBufferAttribute(strands,i).add(origin);
    height[variant]=Math.max(height[variant],point.y);
    if(point.y>1.675&&Math.abs(point.x)<.03&&point.z<-.134)front[variant]=Math.min(front[variant],point.y);
   }
   assert.ok(Number.isFinite(front[variant])&&Number.isFinite(height[variant]));
   const face=actor.group.children.find(o=>o instanceof T.SkinnedMesh) as T.SkinnedMesh;
   const skin=face.geometry.getAttribute('position'),tint=face.geometry.getAttribute('color');
   const roots=face.geometry.getAttribute('roots');
   assert.equal(roots.count,skin.count);
   assert.equal(roots.itemSize,3);
   let margin=0,crown=0;
   nose[variant]=0;
   for(let i=0;i<skin.count;i++){
    point.fromBufferAttribute(skin,i);
    if(point.y>1.623&&point.y<1.645)nose[variant]=Math.min(nose[variant],point.z);
    if(point.y>1.705&&point.y<1.724&&Math.abs(point.x)<.035&&point.z<-.12){
     assert.ok(tint.getX(i)>.42,'forehead skin should remain visible below the roots');
     assert.ok(roots.getY(i)/32-100<0,'root pigment below the hairline');
    }
    if(point.y>1.72&&Math.abs(point.x)<.039&&point.z<-.119){
     assert.ok(Math.abs(roots.getZ(i)-1000*(point.z+.65*point.y))<.0002);
     const depth=roots.getY(i)/32-100;
     if(depth>0&&depth<12)margin++;
     if(depth>=12)crown++;
    }
   }
   assert.ok(margin>0&&crown>0,'missing transition between forehead and dense scalp');
  }finally{actor.dispose();copy.dispose();}
 }
 material.dispose();
 assert.ok(height[0]>height[2]+.007&&height[2]>height[1]+.001);
 assert.ok(front[2]>front[1]+.007);
 assert.ok(nose[2]<nose[0]-.002&&nose[0]<nose[1]-.001);
});

test('individual hairs grow denser and longer behind the hairline and follow the ear rim',()=>{
 const origin=new T.Vector3().fromArray(data.bones.find((bone:{name:string})=>bone.name==='head').head);
 const material=new T.MeshStandardMaterial(),root=new T.Vector3(),right=new T.Vector3(),tip=new T.Vector3();
 for(const id of ['crew-0','crew-1','crew-2']){
  const actor=createHuman(data,'de','foundry',material,'foundry-blue',false,id);
  try{
   const hair=actor.group.getObjectByName('foundry-hair') as T.Mesh;
   const points=hair.geometry.getAttribute('position');
   const groom=hair.geometry.getAttribute('groom');
   assert.equal(groom.count,points.count);
   assert.equal((hair.material as T.Material).clone().onBeforeCompile,(hair.material as T.Material).onBeforeCompile);
   const fringe:{y:number;length:number}[]=[];
   let earHairs=0,sideburn=Infinity,beardHairs=0,arches=0;
   for(let i=0;i<points.count;i+=3){
    root.fromBufferAttribute(points,i);right.fromBufferAttribute(points,i+1);
    const width=root.distanceTo(right);
    if(groom.getZ(i)>240){
     const centres:T.Vector3[]=[];
     let previous=.00205;
     for(let j=0;j<4;j++){
      const a=i+2*j;
      assert.equal(groom.getY(a),j/4);
      const l=new T.Vector3().fromBufferAttribute(points,a),r=new T.Vector3().fromBufferAttribute(points,a+1);
      const span=l.distanceTo(r);
      assert.ok(span>0&&span<previous,'each section should narrow towards the tip');
      previous=span;
      centres.push(l.lerp(r,.5));
     }
     centres.push(new T.Vector3().fromBufferAttribute(points,i+8));
     assert.ok(centres[2].distanceTo(centres[0].clone().lerp(centres[4],.5))>.0005,'flat lock on crown');
     for(let j=1;j<4;j++){
      const chord=centres[j-1].clone().lerp(centres[j+1],.5);
      assert.ok(centres[j].distanceTo(chord)>.0001,'bend should be distributed along the strand');
     }
     assert.equal(groom.getY(i+8),1);
     arches++;
     i+=6;
     continue;
    }
    if(groom.getZ(i)<0){
     assert.ok(groom.getZ(i+2)<groom.getZ(i),'hair tips must be distinguishable from roots for shading');
     if(root.y+origin.y<1.62&&root.z+origin.z<-.09){
      beardHairs++;
      assert.ok(width<.0004,'individual beard fibres must not form stiff clumps');
     }
    }
    if(groom.getZ(i)<0&&root.y+origin.y>1.69)assert.ok(width<.00042,'thick clump at the hairline');
    if(width>.0021)continue; // Skip broad triangles of the underlying layer.
    root.lerp(right,.5);
    const length=root.distanceTo(tip.fromBufferAttribute(points,i+2));
    const {x,y,z}=root.add(origin),ax=Math.abs(x);
    const forehead=y>1.697&&ax<.03&&z<-.132;
    const temple=ax>.059&&z>-.106&&z<-.047&&y>1.655&&y<1.687;
    if(forehead||temple)assert.ok(length>3*width,'short locks should taper rather than form dots');
    if(forehead)fringe.push({y,length});
    if(ax>.059&&z>-.098&&z<-.071&&y>1.655&&y<1.687)sideburn=Math.min(sideburn,y);
    if(ax>.067&&z>-.065&&z<-.032&&y>1.678&&y<1.698)earHairs++;
   }
   const edge=Math.min(...fringe.map(h=>h.y));
   const sparse=fringe.filter(h=>h.y<edge+.005);
   const dense=fringe.filter(h=>h.y>=edge+.009&&h.y<edge+.014);
   const mean=(sample:typeof fringe)=>sample.reduce((sum,h)=>sum+h.length,0)/sample.length;
   assert.ok(sparse.length>=10&&dense.length>sparse.length*1.5);
   assert.ok(mean(sparse)<.002&&mean(dense)>mean(sparse)*2);
   assert.ok(earHairs>100&&sideburn>1.66&&sideburn<1.68);
   assert.ok(arches>200,'missing raised hair above the scalp');
   assert.equal(beardHairs>0,foundryVariant(id)!==1);
   // Count the first visible surface across the hairline, including the
   // actual depth of the forehead. Buried triangles must not count as hair.
   actor.group.updateMatrixWorld(true);
   const skin=actor.group.children.find(o=>o instanceof T.SkinnedMesh) as T.SkinnedMesh;
   const forehead=new T.Mesh(skin.geometry,material);
   const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,0,1));
   const line=[1.735,1.728,1.743][foundryVariant(id)];
   const coverage=(offset:number)=>{
    let visible=0;
    for(let i=-10;i<=10;i++){
     ray.ray.origin.set(i*.0025,line+offset,-.25);
     const first=ray.intersectObjects([hair,forehead],false)[0];
     assert.ok(first);
     if(first.object===hair)visible++;
    }
    return visible;
   };
   const fringeCoverage=coverage(.002);
   assert.ok(fringeCoverage>0&&fringeCoverage<13);
   assert.ok(coverage(.008)>=19,'gaps behind the fringe should be covered by the undercoat');
  }finally{actor.dispose();}
 }
 material.dispose();
});

test('all three portraits have darker lash roots and a warmer lower waterline',()=>{
 for(const id of ['crew-0','crew-1','crew-2']){
  const f=fixture(id);
  try{
   const {positions:p,tint}=f;
   let roots=0,top=0,rim=0,red=0,green=0;
   for(let i=0;i<p.count;i++){
    const x=Math.abs(p.getX(i)),y=p.getY(i);
    if(x<.024||x>.039||p.getZ(i)>-.145)continue;
    if(Math.abs(y-1.6709)<.0008){roots++;top+=tint.getX(i);}
    if(Math.abs(y-1.6634)<.0008){rim++;red+=tint.getX(i);green+=tint.getY(i);}
   }
   assert.ok(roots>20&&rim>20);
   assert.ok(top/roots<.52*red/rim&&red>1.42*green);
  }finally{f.dispose();}
 }
});

test('closing a lid rolls over the eye without collapsing or inverting exposed skin',()=>{
 for(const id of ['crew-0','crew-1','crew-2']){
  const f=fixture(id),twin=fixture(id);
  try{
   const pos=f.positions,normal=f.geometry.getAttribute('normal') as T.BufferAttribute;
   const index=f.geometry.index!.array,open=pos.array.slice(),light=normal.array.slice();
   const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
   function face(points:T.TypedArray,i:number,out:T.Vector3){
    a.fromArray(points,3*index[i]);
    b.fromArray(points,3*index[i+1]).sub(a);
    c.fromArray(points,3*index[i+2]).sub(a);
    return out.crossVectors(b,c);
   }
   f.p.hp=0;f.frame(3140);
   const from=new T.Vector3(),to=new T.Vector3();
   let corners=0,turned=0;
   for(let i=0;i<index.length;i+=3){
    const j=index[i];
    if(Math.abs(Math.abs(open[j*3])-.032)>.02||Math.abs(open[j*3+1]-1.666)>.014||open[j*3+2]>-.135)continue;
    face(open,i,from);face(pos.array,i,to);
    if(from.z>=0||from.lengthSq()<1e-20)continue;
    assert.ok(to.lengthSq()>from.lengthSq()*.0001&&from.dot(to)>0,id+' folded lid at triangle '+i/3);
    corners++;
    if(Math.abs(normal.getY(j)-light[3*j+1])>.07)turned++;
   }
   assert.ok(corners>300&&turned>50);
   assert.ok(Math.abs(f.eyeGap())<.0002);
   assert.deepEqual(normal.updateRanges,pos.updateRanges);
   assert.deepEqual(twin.positions.array,open);
   assert.deepEqual(twin.geometry.getAttribute('normal').array,light);
   f.p.hp=100;f.p.life++;f.frame(3600,35);
   assert.deepEqual(pos.array,open);assert.deepEqual(normal.array,light);
  }finally{f.dispose();twin.dispose();}
 }
});

test('foundry eyes share one continuous surface, blink shut and update only the lid regions',()=>{
 const f=fixture();
 try{
  const eye=f.bone('foundry-eyes') as T.Mesh;
  assert.ok(eye.receiveShadow);
  const normals=eye.geometry.getAttribute('normal'),uv=eye.geometry.getAttribute('uv');
  let poles=0;
  for(let i=0;i<normals.count;i++){
   const n=new T.Vector3().fromBufferAttribute(normals,i);
   assert.ok(Math.abs(n.lengthSq()-1)<1e-6);
   if(uv.getX(i)===0&&uv.getY(i)===0){
    poles++;
    assert.ok(n.z<-.999999,'the centre of each cornea must reflect as one smooth surface');
   }
  }
  assert.ok(poles>=2);
  assert.ok(eye.geometry.getAttribute('color').getX(0)<.01);
  f.frame(300);
  const gap=f.eyeGap();
  assert.ok(gap>.005&&gap<.009);
  f.frame(3305);
  assert.ok(Math.abs(f.eyeGap())<.0002);
  const written=f.positions.updateRanges.reduce((n,r)=>n+r.count,0);
  assert.ok(written>0&&written<f.positions.array.length*.1);
  f.frame(3600);
  assert.ok(Math.abs(f.eyeGap()-gap)<.00025);
  const version=f.positions.version;
  f.frame(6535,26);
  assert.ok(f.eyeGap()>.005);
  assert.equal(f.positions.version,version);
 }finally{f.dispose();}
});

test('eye movements and aiming change the iris direction while leaving both corneas in their sockets',()=>{
 const f=fixture();
 try{
  const eyes=f.bone('foundry-eyes') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;
  const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}};
  const compile=eyes.material.onBeforeCompile;
  compile.call(eyes.material,shader as Parameters<typeof compile>[0],{} as T.WebGLRenderer);
  const sight=(shader.uniforms as Record<string,T.IUniform>).sight.value as T.Vector2;
  assert.match(shader.fragmentShader,/diffuseColor.rgb\*=eyePigment/);
   assert.match(shader.fragmentShader,/roofReflection\(normal,normalize\(vViewPosition\)\)/);
   assert.match(shader.fragmentShader,/reflect\(-viewDir,n\)/);
  assert.match(shader.vertexShader,/vec2 cornea=uv-sight/);
  assert.match(shader.vertexShader,/objectNormal\.xy\+=cornea/);
  assert.equal(eyes.geometry.getAttribute('uv').count,eyes.geometry.getAttribute('position').count);
  f.frame(300);const rest=sight.clone();
  f.frame(900);assert.ok(Math.abs(sight.x-rest.x)>.7);
  f.p.pitch=.32;f.frame(920);assert.ok(sight.y>rest.y+.42);
  assert.deepEqual(eyes.parent!.position.toArray(),[0,0,0]);
  assert.ok(eyes.material.roughness<.25);
 }finally{f.dispose();}
});

test('both eyes converge on the reload before the chin follows, then return to the hall',()=>{
 for(const hz of [30,60,120]){
  const f=fixture('crew-2');
  try{
   const {sight,optics}=eyeData.get(f.bone('foundry-eyes'))!;
   const duration=weapons[f.p.weapon].reload;
   f.p.reloadAt=1000+duration;
   let start=0,eyeAt=Infinity,chinAt=Infinity,near=0,minPitch=Infinity;
   for(let i=0;i<=Math.ceil((f.p.reloadAt+640)*hz/1000);i++){
    const time=1000*i/hz;
    f.frame(time,1,1/hz);
    const pitch=new T.Euler().setFromQuaternion(f.rotation()).x;
    const progress=(time-1000)/duration;
    if(progress<0)start=optics.y;
    if(progress>0&&sight.y<-.93)eyeAt=Math.min(eyeAt,time);
    if(progress>0&&pitch<-.12)chinAt=Math.min(chinAt,time);
    if(progress>.5&&progress<.65){
     assert.ok(optics.x>.61&&optics.x<=.68);
     near=optics.y;minPitch=Math.min(minPitch,pitch);
    }
   }
   assert.ok(eyeAt<chinAt&&minPitch<-.14);
   assert.ok(near<start-.2);
   assert.ok(optics.x<.001&&Math.abs(start-optics.y)<.08);
  }finally{f.dispose();}
 }
});

test('idle breathing and glances stay smooth at 30 and 60 Hz with individual blink timing',()=>{
 function trace(fps:number,id?:string){
  const f=fixture(id),blinks:number[]=[],lips:number[]=[],yaw:number[]=[],pitch:number[]=[],roll:number[]=[];
  let closed=false,previous:T.Quaternion|undefined,peakSpeed=0;
  try{
   for(let i=0;i<fps*10;i++){
    const time=1000*i/fps;
    f.frame(time,1,1/fps);
    const gap=f.eyeGap(),q=f.rotation(),pose=new T.Euler().setFromQuaternion(q);
    if(previous)peakSpeed=Math.max(peakSpeed,previous.angleTo(q)*fps);
    previous=q;
    assert.ok(gap>-.0002&&gap<.008);
    if(gap<.00025&&!closed)blinks.push(time);
    closed=gap<.00025;
    lips.push(f.lipGap());yaw.push(pose.y);pitch.push(pose.x);roll.push(pose.z);
   }
   return {blinks,lips,yaw,pitch,roll,peakSpeed};
  }finally{f.dispose();}
 }
 const range=(values:number[])=>Math.max(...values)-Math.min(...values);
 const slow=trace(30),fast=trace(60);
 assert.ok(range(slow.lips)>.00035&&range(slow.lips)<.0015);
 assert.ok(range(slow.yaw)>.06&&range(slow.pitch)>.02&&range(slow.roll)>.01);
 assert.ok(slow.peakSpeed<.55&&Math.abs(fast.peakSpeed-slow.peakSpeed)<.035);
 assert.equal(slow.blinks.length,3);
 assert.equal(fast.blinks.length,slow.blinks.length);
 assert.ok(slow.blinks.every((at,i)=>Math.abs(at-fast.blinks[i])<34));
 assert.ok(Math.abs((slow.blinks[1]-slow.blinks[0])-(slow.blinks[2]-slow.blinks[1]))>150);
 const first=trace(30,'crew-12'),second=trace(30,'crew-21');
 assert.ok(Math.abs(first.blinks[0]-second.blinks[0])>150);
 assert.ok(first.yaw.some((at,i)=>Math.abs(at-second.yaw[i])>.035));
});

test('turns across the yaw wrap lead into steady focus without a sudden head reversal',()=>{
 const f=fixture(),step=1/30;
 try{
  let previous=new T.Quaternion(),maxRoll=0;
  for(let i=0;i<90;i++){
   const time=1000*i*step,heading=2.1+Math.min(i,44)*.057;
   f.p.yaw=Math.atan2(Math.sin(heading),Math.cos(heading));
   f.p.sprinting=i<45;
   if(f.p.sprinting)f.p.z-=step*5;
   else if(i%9===0)f.p.fireAt=time+weapons[f.p.weapon].interval;
   f.frame(time,1,step);
   const q=f.rotation(),pose=new T.Euler().setFromQuaternion(q);
   if(i>0)assert.ok(previous.angleTo(q)<.025);
   previous=q;
   maxRoll=Math.max(maxRoll,Math.abs(pose.z));
   if(i>70)assert.ok(Math.abs(pose.y)<.005&&Math.abs(pose.z)<.005);
  }
  assert.ok(maxRoll>.02&&maxRoll<.08);
 }finally{f.dispose();}
});

test('the two performances stay distinct through startle, tension and release at each display rate',()=>{
 for(const hz of [30,60,120]){
  const a=fixture('alpha'),b=fixture('beta');
  try{
   const take={source:a.p.id,target:b.p.id,sourceLife:a.p.life,targetLife:b.p.life,
    started:0,x:0,y:0,z:0,yaw:0,aside:.68,fromX:0,fromZ:1,fromPitch:0,fromYaw:0};
   a.p.takedown=take;b.p.takedown=take;
   a.frame(0);b.frame(0);
   const lip=b.lipGap(),brow=b.bone('oculi01.R').position.y;
   for(let frame=1;frame<hz*1.25;frame++){
    const ms=frame*1000/hz;
    a.frame(ms,1,1/hz);b.frame(ms,1,1/hz);
    if(frame===Math.round(hz*.63)){
     assert.ok(b.bone('oculi01.R').position.y>brow+.003);
     assert.ok(b.eyeGap()>.004);
    }
   }
   assert.ok(b.eyeGap()<.0015);
   assert.ok(b.lipGap()>lip+.005);
   assert.ok(b.bone('jaw').rotation.x<a.bone('jaw').rotation.x-.08);
   b.p.takedown=undefined;b.p.life++;b.frame(2510);
   assert.ok(Math.abs(b.lipGap()-lip)<.0001);
  }finally{a.dispose();b.dispose();}
 }
});

test('sprint breathing, firing and impact affect lips, eyelids and brows without uploading the body mesh',()=>{
 const f=fixture();
 try{
  f.frame(300);
  const lip=f.lipGap(),eye=f.eyeGap(),brow=f.bone('oculi01.R'),browY=brow.position.y;
  const version=f.positions.version;
  f.p.sprinting=true;f.p.stamina=0;
  for(let i=1;i<=70;i++)f.frame(300+16*i);
  assert.ok(f.lipGap()>lip+.0015);
  assert.ok(f.bone('jaw').rotation.x<-.018);
  f.p.sprinting=false;
  f.p.fireAt=1500+weapons[f.p.weapon].interval;
  f.frame(1500);
  assert.ok(f.eyeGap()<eye-.00065);
  f.p.injuries.lastDamageAt=1500;
  f.frame(1580);
  assert.ok(brow.position.y<browY-.002);
  assert.ok(f.lipGap()>lip+.003);
  assert.equal(f.positions.version,version);
  f.frame(1600,25);
  assert.ok(Math.abs(f.lipGap()-lip)<.0001);
  assert.equal(brow.position.y,browY);
 }finally{f.dispose();}
});
