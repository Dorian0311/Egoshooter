import * as T from 'three';
import {batchWeaponMeshes} from './batchWeaponMeshes';
import {ShotgunReload} from './shotgunReload';

type Section=[z:number,y:number,width:number,height:number];
const {sin,cos,PI}=Math;

// Seamless oval sections taper through the stock, palm swell and fore-end.
function carve(rings:Section[],n=32){
 const p:number[]=[],idx:number[]=[];
 for(const [z,y,w,h] of rings){
  const base=p.length/3;
  for(let i=0;i<n;i++){
   const a=2*PI*i/n;
   p.push(w*cos(a),y+h*sin(a),z);
   const j=base+i,k=base+(i+1)%n;
   if(base)idx.push(j-n,k-n,j,k-n,k,j);
  }
 }
 const end=p.length/3-n;
 for(let j=2;j<n;j++)idx.push(0,j,j-1,end,end+j-1,end+j);
 const geo=new T.BufferGeometry();
 geo.setAttribute('position',new T.Float32BufferAttribute(p,3));geo.setIndex(idx);geo.computeVertexNormals();
 return geo;
}
function walnut(){
 const m=new T.MeshStandardMaterial({color:0xffffff,roughness:.48,vertexColors:true});
 m.name='Figured walnut';
 m.customProgramCacheKey=()=> 'guss13-grain-v1';
 m.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec3 vTimber;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n vTimber=position;');
  shader.fragmentShader='varying vec3 vTimber;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
   vec3 timber=vTimber*vec3(215.,285.,17.);
   float rings=length(timber.xy+vec2(4.,2.*sin(timber.z*.8)+3.))+.37*sin(timber.z*2.7+timber.y);
   float phase=rings*7.+sin(rings*2.3)+.86*sin(timber.z*1.6+timber.x*4.);
   float pore=sin(phase)+.55*sin(phase*3.+1.2);
   float band=mix(.92,.9+.16*pore+.025*sin(phase*12.),1.-smoothstep(.7,3.8,fwidth(phase)));
   diffuseColor.rgb*=band*(1.+.14*sin(phase*.24))*vec3(1.,.96+.12*band,.91+.08*band);`);
 };
 return m;
}

export type ShotgunMotion=(progress:number,ammo:number)=>ShotgunReload;
export function createMillShotgun(){
 const root=new T.Group();root.name='guss13';
 const wood=walnut();
 const steel=new T.MeshStandardMaterial({color:0xffffff,vertexColors:true,metalness:.78,roughness:.305});
 const trim=new T.MeshStandardMaterial({color:0xffffff,vertexColors:true,metalness:.67,roughness:.36});
 const leather=new T.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.81});
 const iron=0x465059,bright=0x9ca6aa,black=0x15191d,gold=0xd7a861,oak=0x894627;
 function part(parent:T.Group,geometry:T.BufferGeometry,material:T.Material,color:number,x=0,y=0,z=0){
  const n=geometry.getAttribute('position').count,tint=new T.Color(color);
  const a=new T.BufferAttribute(new Float32Array(3*n),3);
  for(let i=0;i<n;i++)a.setXYZ(i,tint.r,tint.g,tint.b);
  geometry.setAttribute('color',a);
  geometry.deleteAttribute('uv');
  const mesh=new T.Mesh(geometry,material);mesh.castShadow=mesh.receiveShadow=true;
  mesh.position.set(x,y,z);parent.add(mesh);return mesh;
 }
 function tube(parent:T.Group,x:number,y:number,z:number,r:number,d:number,color:number,m:T.Material=steel){
  const rod=part(parent,new T.CylinderGeometry(r,r,d,32),m,color,x,y,z);
  rod.rotation.x=PI/2;return rod;
 }
 // Turn a radial profile (millimetres) around the bore. A hollow section
 // has an inner wall, so the rims never cover the chamber with a flat disc.
 function turn(parent:T.Group,x:number,y:number,profile:[number,number][],color:number,m:T.Material=trim){
  const shape=profile.map(([radius,z])=>new T.Vector2(radius*.001,z*.001));
  part(parent,new T.LatheGeometry(shape,48),m,color,x,y).rotation.x=PI/2;
 }
 function inlay(parent:T.Group,xyz:number[][],width:number,color:number,m:T.Material=trim){
  const line=new T.CatmullRomCurve3(xyz.map(p=>new T.Vector3(...p)));
  return part(parent,new T.TubeGeometry(line,Math.max(4,xyz.length*3),width,8,false),m,color);
 }
 part(root,carve([[-.288,-.043,.021,.059],[-.284,-.043,.024,.062],[-.273,-.043,.024,.062]]),leather,black);
 part(root,carve([[-.273,-.043,.0241,.062],[-.269,-.043,.0241,.062]]),trim,gold);
 part(root,carve([[-.269,-.043,.024,.062],[-.23,-.036,.025,.058],[-.176,-.026,.026,.051],
  [-.136,-.019,.024,.046],[-.115,-.019,.023,.042],[-.1,-.017,.021,.034],
  [-.078,-.01,.018,.029],[-.056,-.004,.019,.027],[-.026,.003,.021,.029],[-.013,.006,.02,.031]]),wood,oak);
 part(root,carve([[-.019,.006,.021,.032],[-.011,.012,.024,.033],[.01,.016,.028,.037],
  [.036,.024,.033,.039],[.052,.029,.035,.041],[.103,.029,.036,.041],[.142,.022,.035,.034]]),steel,iron);
 part(root,carve([[.027,.022,.032,.039],[.03,.022,.033,.039]]),trim,gold);
 for(const side of [-1,1]){
  const pin=tube(root,side*.034,.018,.118,.0095,.005,gold,trim);
  pin.rotation.set(0,PI/2,0);
  tube(root,side*.037,.018,.118,.005,.002,black).rotation.set(0,PI/2,0);
  inlay(root,[[side*.024,.025,-.002],[side*.031,.042,.034],[side*.034,.044,.065],
   [side*.035,.039,.096],[side*.035,.031,.086],[side*.035,.034,.078]],.0012,gold);
  for(let j=0;j<12;j++){
   const z=-.105+.0052*j;
   inlay(root,[[side*.014,-.029,z],[side*.019,-.009,z+.009],[side*.016,.007,z+.017]],.0006,0x552915,wood);
  }
 }
 inlay(root,[[0,-.013,-.012],[0,-.045,.002],[0,-.05,.043],[0,-.039,.072],[0,-.009,.081]],.0033,iron,steel);
 inlay(root,[[0,-.01,.031],[0,-.025,.022],[0,-.038,.033]],.003,gold);
 inlay(root,[[0,.064,.06],[-.003,.067,.017],[-.011,.051,-.015]],.006,black,steel);
 for(let i=0;i<6;i++)tube(root,-.011,.052+i*.001,-.012+i*.002,.002,.013,bright).rotation.set(0,PI/2,0);

 const hinge=new T.Group(),barrels=new T.Group();
 hinge.name='guss-hinge';hinge.position.set(0,.018,.141);hinge.userData.viewmodelMovingPart=true;
 barrels.position.copy(hinge.position).negate();root.add(hinge);hinge.add(barrels);
 for(const side of [-1,1]){
  const x=.0171*side;
  tube(barrels,x,.053,.492,.0167,.614,iron);
  turn(barrels,x,.053,[[14.2,165],[14.2,96],[14.4,93],[15.4,91],[16.9,91],[18,92.1],[18,140],[16.7,142],[16.7,185.1]],bright,steel);
  turn(barrels,x,.053,[[13.9,165],[13.9,107],[14.2,105],[14.3,105]],0x262b30,steel);
  tube(barrels,x,.053,.163,.0144,.002,0x080908);
  for(const z of [100,125,139])turn(barrels,x,.053,[[17.8,z-1.3],[18.2,z-1],[18.2,z+1],[17.8,z+1.3]],gold);
  for(const z of [.471,.747,.794])tube(barrels,x,.053,z,.0172,.0027,bright);
  tube(barrels,x,.053,.8,.0138,.002,0x07090a);
  const shell=new T.Group();shell.name=side<0?'guss-left':'guss-right';
  shell.userData.viewmodelMovingPart=true;barrels.add(shell);
  const hull=new T.CylinderGeometry(.012,.012,.048,96),vertices=hull.getAttribute('position');
  for(let i=0;i<vertices.count;i++){
   const x=vertices.getX(i),z=vertices.getZ(i),scale=.99+.01*Math.cos(48*Math.atan2(x,z));
   vertices.setXYZ(i,x*scale,vertices.getY(i),z*scale);
  }
  hull.computeVertexNormals();
  part(shell,hull,trim,0xbb2115,0,0,.041).rotation.x=PI/2;
  turn(shell,0,0,[[4.8,1],[4.8,-1.2],[5.3,-1.5],[11.7,-1.5],[12,-1.65],[13,-1.65],
   [13.4,-1.2],[13.4,.9],[12.35,1.5],[12.5,2.1],[12.5,16.9],[12.1,18],[11.5,18]],gold);
  turn(shell,0,0,[[5.9,-1.48],[6.1,-1.56],[6.28,-1.48]],0x74502e);
  turn(shell,0,0,[[10.9,-1.47],[11.1,-1.6],[11.4,-1.47]],0x966438);
  tube(shell,0,0,-.00095,.00495,.0006,0x4c3021,trim);
  turn(shell,0,0,[[0,-1.72],[3.2,-1.72],[3.8,-1.45],[4,-1.15]],0xc8bc9e);
  // Shallow, opposing "13" headstamps visible when the action breaks.
  for(const flip of [-1,1]){
   const mark=(x:number,y:number,w:number,h:number,tilt=0)=>{
    const stamp=part(shell,new T.BoxGeometry(w*.001,h*.001,.00011),trim,0x936838,x*.001*flip,(8.53+y)*.001*flip,-.00151);
    stamp.rotation.z=tilt;
   };
   mark(1.05,0,.54,3.38);mark(1.43,1.2,1.22,.47,-.61);mark(1.05,-1.47,1.63,.43);
   mark(-2.01,0,.52,3.13);
   for(const y of [-1.47,0,1.47])mark(-1.27,y,y===0?1.38:1.9,.45);
   tube(shell,.0084*flip,0,-.00152,.00061,.00008,0x966438,trim);
  }
  batchWeaponMeshes(shell);
 }
 part(barrels,new T.BoxGeometry(.012,.006,.706),steel,black,0,.068,.445);
 for(const x of [-.0055,.0055])tube(barrels,x,.071,.445,.0008,.706,bright);
 for(let i=0;i<58;i++)part(barrels,new T.BoxGeometry(.009,.0014,.0028),steel,iron,0,.071,.109+i*.0118);
 part(barrels,new T.SphereGeometry(.0048,16,12),trim,0xffbd63,0,.074,.774);
 part(barrels,carve([[.133,.019,.026,.021],[.151,.017,.031,.026],[.176,.017,.03,.027],
  [.225,.015,.029,.027],[.353,.016,.028,.026],[.396,.019,.029,.023],[.422,.024,.026,.018],[.435,.029,.019,.012]]),wood,0x914929);
 for(const z of [.155,.163,.39,.399]){
  part(barrels,carve([[z,.018,.031,.027],[z+.003,.018,.031,.027]]),trim,gold);
 }
 batchWeaponMeshes(barrels);
 batchWeaponMeshes(root);
 root.userData.muzzle=[0,.053,.802];root.userData.sightY=.081;
 return bindMotion(root);
}

function bindMotion(root:T.Group){
 const hinge=root.getObjectByName('guss-hinge')!;
 const sockets=[root.getObjectByName('guss-left')!,root.getObjectByName('guss-right')!];
 const pose=new ShotgunReload();
 const animate:ShotgunMotion=(progress,ammo)=>{
  pose.update(progress,ammo);
  hinge.rotation.x=pose.angle;
  for(let i=0;i<2;i++)pose.shell(sockets[i],i,progress,ammo);
  return pose;
 };
 root.userData.shotgunMotion=animate;animate(0,2);
 return root;
}

// Keep the immutable world geometry and linked materials resident from
// the offscreen warmup through the last actor. Only the small object
// hierarchy and its hinge and shell transforms belong to an individual.
let shared:{model:T.Group;users:number}|undefined;
export function acquireWorldShotgun(){
 const entry=shared??={model:createMillShotgun(),users:0};
 const object=bindMotion(entry.model.clone(true));
 object.rotation.y=Math.PI;object.position.x=-.016;
 entry.users++;
 let active=true;
 return {object,release(){
  if(!active)return;
  active=false;object.removeFromParent();
  if(--entry.users)return;
  shared=undefined;
  const materials=new Set<T.Material>();
  entry.model.traverse(o=>{
   if(!(o instanceof T.Mesh))return;
   o.geometry.dispose();
   for(const material of Array.isArray(o.material)?o.material:[o.material])materials.add(material);
  });
  for(const material of materials)material.dispose();
 }};
}
