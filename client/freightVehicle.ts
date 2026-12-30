import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {freightRoutes,freightX,type Freight,type FreightRoute} from '../shared/freight';
import type {MapId} from '../shared/world';

// One atlas, with inset gutters around each surface. Dirt, raised edges,
// chipped enamel, wood grain and the load plate get independent UV islands.
const tiles={
 paint:[0,0,512,512],wood:[512,0,512,512],plate:[0,512,768,192],
 stripe:[0,704,768,96],warning:[0,800,640,160],iron:[768,512,256,256],
 steel:[768,768,256,256],
} as const;
type Finish=keyof typeof tiles;
function freightPaint(line:FreightRoute,modern:boolean){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=1024;
 const c=canvas.getContext('2d')!;
 let seed=4141;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 c.fillStyle='#dedad0';c.fillRect(0,0,1024,1024);
 for(const tile of ['paint','wood','iron','steel'] as const){
  const [x,y,w,h]=tiles[tile];c.save();c.beginPath();c.rect(x,y,w,h);c.clip();
  const g=c.createLinearGradient(x,y,x,y+h);
  g.addColorStop(0,'#969389');g.addColorStop(.025,'#fffdf7');g.addColorStop(.6,'#e7e5df');g.addColorStop(1,'#afa89a');c.fillStyle=g;c.fillRect(x,y,w,h);
  const wood=tile==='wood';
  for(let i=0;i<1900;i++){
   const a=x+rand()*w,b=y+rand()*h;
   c.strokeStyle=rand()<.5?'rgba(33,23,17,.091)':'rgba(255,255,255,.19)';
   c.lineWidth=rand()*(wood?3:1.2);c.beginPath();c.moveTo(a,b);
   c.bezierCurveTo(a+30,b-2,a+95,b+3,a+rand()*(wood?310:58),b+rand()*3);
   c.stroke();
  }
  for(let i=0;i<68;i++){
   const a=x+rand()*w,b=y+rand()*h;
   const dirt=c.createRadialGradient(a,b,0,a,b,7+rand()*45);
   dirt.addColorStop(0,'rgba(61,41,20,.17)');dirt.addColorStop(1,'rgba(61,44,21,0)');
   c.fillStyle=dirt;c.fillRect(a-55,b-55,110,110);
  }
  if(tile!=='steel')for(let i=0;i<900;i++){
   const a=x+rand()*w,b=y+(rand()<.5?1-rand()**5:rand()**5)*h;
   c.fillStyle=rand()<.75?'rgba(72,41,21,.58)':'rgba(247,237,221,.9)';
   c.fillRect(a,b,rand()*8,rand()*3);
  }
  c.restore();
 }
 const plate=(key:'plate'|'warning',text:string,bg:string,ink:string)=>{
  const [x,y,w,h]=tiles[key];c.fillStyle=bg;c.fillRect(x,y,w,h);c.lineWidth=6;c.strokeStyle=ink;c.strokeRect(x+14,y+14,w-28,h-28);
  c.fillStyle=ink;c.font='900 '+Math.round(h*.66)+'px Arial';c.textAlign='center';c.textBaseline='middle';c.fillText(text,x+w*.5,y+h*.54,w-86);
  for(const a of [x+29,x+w-29])for(const b of [y+27,y+h-27]){c.beginPath();c.arc(a,b,6,0,Math.PI*2);c.fill();}
 };
 plate('plate',line.label,'#213136','#faf0cb');
 plate('warning',modern?'04   /   12 T':'M   /   15 T','#e4c185','#2a261c');
 c.fillStyle=modern?'#e4e6d8':'#f7b64f';c.fillRect(0,704,768,96);
 for(let i=-1;i<10;i++){
  c.fillStyle=modern?'#9c3829':'#24221c';c.beginPath();c.moveTo(i*96,707);c.lineTo(i*96+47,707);c.lineTo(i*96+98,797);c.lineTo(i*96+51,797);c.fill();
 }
 const data=c.getImageData(0,0,1024,1024);
 for(let i=0;i<data.data.length;i+=4){
  const f=.925+.15*rand();
  data.data[i]*=f;data.data[i+1]*=f;data.data[i+2]*=f;
 }
 c.putImageData(data,0,0);
 const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=8;
 tex.name='Freight enamel and load plate';
 return tex;
}

// Pack the rigid chassis into a single vertex-coloured buffer, with one
// second geometry shared by all four rotating wheel assemblies.
class Parts{
 private pos:number[]=[];private norm:number[]=[];private uv:number[]=[];
 private colour:number[]=[];private indices:number[]=[];
 add(g:T.BufferGeometry,x:number,y:number,z:number,colour:string,tile:Finish='paint',rx=0,ry=0,rz=0){
  if(rx||ry||rz)g.rotateX(rx).rotateY(ry).rotateZ(rz);
  const p=g.getAttribute('position'),n=g.getAttribute('normal'),uv=g.getAttribute('uv');
  const base=this.pos.length/3,ink=new T.Color(colour),[u,v,w,h]=tiles[tile];
  for(let i=0;i<p.count;i++){
   this.pos.push(x+p.getX(i),y+p.getY(i),z+p.getZ(i));
   this.norm.push(n.getX(i),n.getY(i),n.getZ(i));
   this.colour.push(ink.r,ink.g,ink.b);
   this.uv.push((u+4+(w-8)*uv.getX(i))/1024,1-(v+4+(h-8)*(1-uv.getY(i)))/1024);
  }
  if(g.index)for(let i=0;i<g.index.count;i++)this.indices.push(base+g.index.getX(i));
  else for(let i=0;i<p.count;i++)this.indices.push(base+i);
  g.dispose();
 }
 box(x:number,y:number,z:number,w:number,h:number,d:number,colour:string,tile:Finish='paint',bevel=0,rz=0){
  this.add(bevel?new RoundedBoxGeometry(w,h,d,1,bevel):new T.BoxGeometry(w,h,d),x,y,z,colour,tile,0,0,rz);
 }
 cylinder(x:number,y:number,z:number,r:number,length:number,colour:string,tile:Finish='iron',detail=12,axis:'x'|'y'|'z'='z'){
  this.add(new T.CylinderGeometry(r,r,length,detail),x,y,z,colour,tile,axis==='z'?Math.PI/2:0,0,axis==='x'?Math.PI/2:0);
 }
 finish(){
  const g=new T.BufferGeometry();
  for(const [name,data,size] of [['position',this.pos,3],['normal',this.norm,3],['color',this.colour,3],['uv',this.uv,2]] as const)
   g.setAttribute(name,new T.Float32BufferAttribute(data,size));
  g.setIndex(this.indices);g.computeBoundingBox();g.computeBoundingSphere();return g;
 }
}
const black='#292831',iron='#575a56',edge='#b1aca1',rust='#89432c',white='#ffffff';
function chassis(route:FreightRoute,id:MapId){
 const industrial=id==='foundry',modern=id==='storm',w=route.width/2,d=route.depth/2,h=route.height;
 const y=route.railTop+.49;
 const paint=industrial?'#ca7a31':modern?'#307078':id==='alpine'?'#747957':'#775440';
 const a=new Parts(),lamp=new Parts();
 a.box(0,y-.172,0,w*2-.38,.32,d*2-.5,black,'iron',.026);
 a.box(0,y+.021,0,w*2-.02,.155,d*2-.02,paint,'paint',.022);
 a.box(0,y+.12,0,w*2-.06,.064,d*2-.05,edge,'steel',.012);
 const label=(x:number,cy:number,z:number,width:number,rotation:number,tile:Finish)=>{
  const size=tile==='stripe'?8:4;
  a.add(new T.PlaneGeometry(width,width/size),x,cy,z,white,tile,0,rotation);
 };
 for(const sign of [-1,1]){
  const rz=sign*d,rx=sign*w;
  a.box(0,y-.09,rz-sign*.082,w*2-.11,.19,.139,iron,'iron');
  a.box(rx-sign*.085,y-.09,0,.139,.23,d*2-.12,black,'iron');
  for(const i of [-1,1]){
   const x=i*(w-.41);
   a.box(x,y-.07,sign*(d-.18),.24,.32,.28,paint,'paint',.019);
   a.cylinder(x,y-.074,sign*(d-.04),.069,.072,black,'iron',16);
   a.cylinder(x,y-.074,sign*(d-.01),.035,.035,edge,'steel',6);
   a.cylinder(rx-sign*.08,y-.124,i*(d-.41),.112,.15,iron,'iron',16,'x');
   a.cylinder(rx-sign*.018,y-.124,i*(d-.41),.136,.032,black,'iron',20,'x');
   for(let j=0;j<4;j++)a.box(x,y-.135-j*.017,sign*(route.gauge-.095),.96-j*.14,.021,.12,iron,'steel');
  }
  label(0,y-.062,rz,1.42,sign===1?0:Math.PI,'stripe');
  label(rx,y-.055,0,1.4,sign*Math.PI*.5,'stripe');
  a.cylinder(sign*(w-.64),y-.22,0,.079,2*route.gauge,iron,'iron',12);
  for(let j=0;j<9;j++)a.cylinder((j-4)*.282,y+.009,sign*(d-.011),.016,.031,edge,'steel',6);
  for(const i of [-1,1]){
   const px=sign*(w-.17),pz=i*(d-.17);
   a.box(px,(y+.15+h)*.5,pz,.19,h-y-.15,.19,paint,'paint',.014);
   for(const at of [y+.26,h-.17]){
    a.box(px,at,pz,.25,.19,.245,iron,'iron',.012);
    a.cylinder(px,at,pz+i*.122,.032,.035,edge,'steel',6);
   }
   a.cylinder(px,h-.023,pz,.111,.05,iron,'iron',16,'y');
   lamp.cylinder(px,h+.03,pz,.072,.088,white,'steel',20,'y');
   a.cylinder(px,h+.083,pz,.09,.024,iron,'iron',16,'y');
  }
 }
 const bottom=y+.16,loadH=h-bottom-.11;
 if(industrial){
  // Laminated slab load held by forged uprights and four separate steel bands.
  for(let i=0;i<5;i++){
   const thickness=loadH/5,cy=bottom+(i+.5)*thickness;
   a.box(0,cy,0,2*w-.45,thickness-.011,2*d-.57,i%2?'#736256':'#685f57','iron',.034);
   a.box(0,cy-thickness*.5+.019,0,2*w-.48,.031,2*d-.54,rust,'paint');
  }
  for(const x of [-1.46,-.72,.72,1.46])a.box(x,bottom+loadH*.5,0,.126,loadH+.046,2*d-.47,'#41474a','steel',.022);
 }else{
  const side=w-.29,boxW=side-.036,boxD=d*2-.54;
  const wood=modern?'#527f79':id==='alpine'?'#847358':'#ad835a';
  for(const i of [-1,1]){
   const x=i*side/2;
   a.box(x,bottom+loadH*.5,0,boxW-.01,loadH,boxD-.02,black,'iron');
   for(let n=0;n<8;n++){
    const dy=loadH/8;
    a.box(x,bottom+(n+.5)*dy,0,boxW,dy-.006,boxD,wood,modern?'paint':'wood');
   }
   for(const s of [-1,1]){
    a.box(x+s*(boxW*.5-.19),bottom+loadH*.5,0,.073,loadH+.035,boxD+.054,iron,'iron',.014);
    a.box(x,bottom+loadH*.5,s*(boxD/2+.011),.36,.097,.022,black,'iron');
    a.cylinder(x,bottom+loadH*.5,s*(boxD/2+.049),.018,.31,edge,'steel',12,'x');
   }
   a.box(x,h-.087,0,boxW+.018,.062,boxD+.026,wood,modern?'iron':'wood',.018);
   if(id==='alpine'){
    // A soft broken lip of snow over the lid, with clear strips at the straps.
    a.box(x,h-.044,0,boxW-.09,.042,boxD-.02,'#f1f5fa','paint',.021);
    for(let n=0;n<6;n++){
     const px=x+(n-2.5)*boxW/6;
     a.box(px,h-.062,Math.sin(n*2+i)*.021,boxW*.17,.037+.014*Math.sin(n+i),boxD+.025,'#e3eaef','paint',.012);
    }
   }
  }
 }
 for(const sign of [-1,1]){
  const z=sign*(d-.113),x=sign*(w-.11);
  for(const cy of [bottom+.083,h-.165]){
   a.box(0,cy,z,w*2-.44,.107,.081,paint,'paint',.009);
   a.box(x,cy,0,.079,.107,d*2-.45,paint,'paint',.009);
  }
  for(const j of [-1,1]){
   const k=j*(w-.69);
   a.box(k,bottom+loadH*.5,z,.086,loadH,.09,paint,'paint',.012);
   for(const cy of [bottom+.08,h-.17])a.cylinder(k,cy,z+sign*.057,.019,.017,edge,'steel',6);
   a.box(x,bottom+loadH*.5,j*(d-.48),.09,loadH,.078,paint,'paint',.008);
  }
  const cy=bottom+loadH*.52;
  a.box(0,cy,z,1.71,.454,.079,edge,'iron',.01);
  label(0,cy,z+sign*.043,1.655,sign>0?0:Math.PI,'plate');
  a.box(x,cy,0,.08,.28,.98,iron,'iron',.009);
  label(x+sign*.043,cy,0,.95,sign*Math.PI*.5,'warning');
 }
 return {body:a.finish(),lamps:lamp.finish()};
}

const radius=.235;
function wheelGeometry(modern:boolean){
 const a=new Parts();
 a.cylinder(0,0,0,radius,.16,modern?'#242629':edge,'iron',28);
 if(!modern)a.cylinder(0,0,-.076,radius+.014,.025,iron,'steel',28);
 a.cylinder(0,0,.076,.188,.021,black,'iron',24);
 a.cylinder(0,0,.08,.105,.043,iron,'iron',20);
 for(let i=0;i<8;i++){
  const t=Math.PI*.25*i;
  a.cylinder(.072*Math.cos(t),.072*Math.sin(t),.106,.013,.018,edge,'steel',6);
  a.box(.142*Math.cos(t),.142*Math.sin(t),.09,.109,.032,.011,iron,'iron',0,t);
 }
 a.cylinder(0,0,.11,.041,.046,edge,'steel',12);
 return a.finish();
}

function alpineRails(line:FreightRoute,material:T.Material){
 const a=new Parts(),length=line.right-line.left+line.width+1,mid=(line.right+line.left)*.5;
 const top=line.railTop;
 for(let x=mid-length*.5+.32;x<mid+length*.5;x+=.74){
  a.box(x,.021,line.z,.175,.043,line.depth+.17,'#614531','wood');
  for(const s of [-1,1]){
   a.box(x,.048,line.z+s*line.gauge,.208,.012,.265,iron,'iron');
   a.box(x,.044,line.z+s*.994,.174,.017+.009*Math.sin(x*5+s),.33,'#e6ecef','paint');
  }
 }
 for(const s of [-1,1]){
  const rail=line.z+s*line.gauge;
  a.box(mid,top-.026,rail,length,.028,.122,iron,'iron');
  a.box(mid,top-.006,rail,length,.012,.062,edge,'steel');
  for(const end of [-1,1]){
   const x=mid+end*(length*.5-.19);
   a.box(x,top+.036,rail,.34,.077,.135,'#873f28','iron');
   a.box(x+end*.08,top+.128,rail,.157,.129,.15,'#daa653','paint',.01);
   a.cylinder(x,top+.043,rail,.024,.155,edge,'steel',6);
  }
 }
 const mesh=new T.Mesh(a.finish(),material);mesh.receiveShadow=true;return mesh;
}

function contactPatch(line:FreightRoute){
 const data=new Uint8Array(128*128*4);
 for(let y=0;y<128;y++)for(let x=0;x<128;x++){
  const a=Math.max(0,1-Math.pow(Math.abs(x-63.5)/64,5))*Math.max(0,1-Math.pow(Math.abs(y-63.5)/64,5));
  data[(y*128+x)*4+3]=Math.round(132*a*a);
 }
 const map=new T.DataTexture(data,128,128);map.magFilter=map.minFilter=T.LinearFilter;map.needsUpdate=true;
 const mesh=new T.Mesh(new T.PlaneGeometry(line.width+.69,line.depth+.63),new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
 mesh.rotation.x=-Math.PI*.5;mesh.position.y=Math.min(.0565,line.railTop+.002);mesh.renderOrder=1;return mesh;
}

export function createFreightVehicle(scene:T.Scene,id:MapId){
 const line=freightRoutes[id],modern=id==='storm',atlas=freightPaint(line,modern);
 const surface=new T.MeshStandardMaterial({map:atlas,metalness:modern||id==='foundry'?.46:.28,roughness:.65,vertexColors:true});
 const group=new T.Group();group.name='Materialtransport · '+line.label;group.position.z=line.z;
 const {body,lamps}=chassis(line,id);
 const hull=new T.Mesh(body,surface);hull.name='Ladung und Fahrgestell';hull.castShadow=hull.receiveShadow=true;
 const light=new T.MeshBasicMaterial({color:'#e77327'}),beacons=new T.Mesh(lamps,light);
 const wheels=new T.InstancedMesh(wheelGeometry(modern),surface,4);
 wheels.castShadow=wheels.receiveShadow=true;wheels.instanceMatrix.setUsage(T.DynamicDrawUsage);
 const m=new T.Matrix4(),axis=new T.Matrix4().makeRotationY(Math.PI);
 let lastX=NaN;
 const base=line.railTop+radius,axle=line.width*.5-.64;
 function locate(x:number){
  group.position.x=x;
  if(lastX===x)return;
  lastX=x;
  // Roll by actual travelled metres. Reversing or pausing never causes slip.
  const roll=(line.left-x)/radius;
  for(let i=0;i<4;i++){
   m.makeRotationZ(roll);
   if(i<2)m.multiply(axis);
   m.setPosition(i%2?-axle:axle,base,i<2?-line.gauge:line.gauge);wheels.setMatrixAt(i,m);
  }
  wheels.instanceMatrix.needsUpdate=true;
 }
 locate(line.left);
 group.add(hull,wheels,beacons,contactPatch(line));
 group.visible=false;scene.add(group);
 if(id==='alpine')scene.add(alpineRails(line,surface));
 function update(car:Freight|null|undefined,now:number,snapshotTime:number){
  group.visible=!!car;if(!car)return;
  locate(freightX(line,car,now-snapshotTime));
  const pulse=(now-car.since)%750;
  const flash=car.phase==='warning'||car.phase==='blocked';
  const power=flash?(pulse<125||pulse>201&&pulse<310?6.6:.39):car.phase==='moving'?1.65:.11;
  light.color.setRGB(power,(car.phase==='blocked'?.052:.38)*power,power*.026);
 }
 return {group,update};
}
