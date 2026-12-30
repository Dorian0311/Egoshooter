import * as T from 'three';
import type {World} from '../shared/world';

// Bake the hall's principal light sources once into the roughness-filtered
// environment. The capture origin is at standing height in the central aisle.
export function foundryEnvironment(pmrem:T.PMREMGenerator){
 const probe=new T.Scene(),geometry=new T.BoxGeometry();
 const finishes=new Map<string,T.MeshBasicMaterial>();
 function panel(x:number,y:number,z:number,w:number,h:number,d:number,tint:string,energy:number){
  const key=tint+energy;
  let finish=finishes.get(key);
  if(!finish){
   finish=new T.MeshBasicMaterial({color:new T.Color(tint).multiplyScalar(energy),toneMapped:false});
   finishes.set(key,finish);
  }
  const mesh=new T.Mesh(geometry,finish);
  mesh.position.set(x,y-1.6,z);mesh.scale.set(w,h,d);probe.add(mesh);
 }
 probe.background=new T.Color('#687b8f');
 panel(0,-.2,0,76,.4,76,'#585357',.72);
 panel(0,12,0,76,.3,26,'#596678',.9);
 for(const side of [-1,1]){
  panel(0,4.4,side*14.9,75,9,.35,'#655045',.86);
  panel(0,9.3,side*14.5,75,.86,.22,'#d7eaff',2.45);
  panel(37*side,5,0,.25,12,30,'#4e3933',.9);
  for(const z of [-4.6,0,4.6]){
   const height=z===0?4:z*side>0?2.45:1.04;
   panel(35.9*side,height/2,z,.2,height,3.54,'#ff9348',z===0?14:7);
  }
  for(const x of [-30,-18,-6,6,18,30]){
   panel(x,4.8,side*11.8,.56,10,.8,'#2c302f',1);
   panel(x,8.52,side*6,2.2,.06,.64,'#ffe5be',5.3);
  }
 }
 for(const x of [-27,-9,9,27])panel(x,10.64,0,5.75,.10,24,'#c7e1ff',2.82);
 panel(0,4,0,1.98,.12,1.98,'#ff8736',4.35);
 try{return pmrem.fromScene(probe,.025,.1,90);}
 finally{geometry.dispose();for(const material of finishes.values())material.dispose();}
}

// Store static contact darkening, reflected skylight and patchy dampness in
// one world-space texture. Concentrate work on the footprints of actual props.
export function bakeMillFloor(world:World,size=512){
 const pixels=new Uint8Array(size*size*4),metres=75/size;
 const {smoothstep,clamp}=T.MathUtils;
 let seed=135;
 const pattern=Float32Array.from({length:64*64},()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296));
 const sample=(x:number,z:number)=>pattern[(x&63)+64*(z&63)];
 function noise(x:number,z:number){
  const i=Math.floor(x),j=Math.floor(z);
  const a=smoothstep(x-i,0,1),b=smoothstep(z-j,0,1);
  return (sample(i,j)*(1-a)+sample(i+1,j)*a)*(1-b)+(sample(i,j+1)*(1-a)+sample(i+1,j+1)*a)*b;
 }
 for(let row=0;row<size;row++)for(let col=0;col<size;col++){
  const i=4*(row*size+col),x=(col+.5)*metres-37.5,z=(row+.5)*metres-37.5;
  const pools=noise(x*.48,z*.6)*.61+noise(x*1.14,z*1.56)*.27+noise(x*3.1,z*2.9)*.12;
  const soot=1-smoothstep(Math.abs(Math.abs(z)-1.42),.1,.63);
  const bay=Math.abs(x-Math.round((x-9)/18)*18-9);
  const window=(1-smoothstep(bay,1.2,5.1))*(1-smoothstep(Math.abs(z),9,15));
  pixels[i]=255-60*soot;
  pixels[i+1]=Math.round(255*window);
  pixels[i+2]=Math.round(255*smoothstep(pools+.097*soot,.405,.731));
  pixels[i+3]=255;
 }
 for(const {x,z,w,d,y,h,kind} of world.boxes){
  if(y-h*.5>.1||!['cover','girder','millWall','wall'].includes(kind??''))continue;
  const cx=(x+37.5)/metres,cy=(z+37.5)/metres;
  const reach=clamp(h*.54,.55,1.52);
  const hx=(w/2+reach)/metres,hz=(d/2+reach)/metres;
  for(let row=Math.max(0,Math.floor(cy-hz));row<Math.min(cy+hz,size);row++){
   for(let col=Math.max(0,Math.floor(cx-hx));col<Math.min(cx+hx,size);col++){
    const dx=Math.max(0,Math.abs((col+.5-cx)*metres)-w*.5);
    const dz=Math.max(0,Math.abs((row+.5-cy)*metres)-d*.5);
    const edge=Math.sqrt(dx*dx+dz*dz)/reach;
    const i=4*(row*size+col);
    pixels[i]=Math.min(pixels[i],Math.round(255*(1-.83*(1-clamp(edge,0,1))**3)));
   }
  }
 }
 const map=new T.DataTexture(pixels,size,size);
 map.name='mill-floor-lighting';
 map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipMapLinearFilter;map.generateMipmaps=true;
 map.needsUpdate=true;
 return map;
}
