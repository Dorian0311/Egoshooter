import * as T from 'three';
import type {World} from '../shared/world';

function generator(seed:number){
 return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
}

// RGB remains the existing floor bake. Alpha is a signed wear mask with
// 128 as neutral, carbon below it and exposed polished stone above it.
export function bakeMillWear(texture:T.DataTexture){
 const {data,width,height}=texture.image;
 if(!(data instanceof Uint8Array)||data.length!==width*height*4)throw Error('Expected RGBA8 mill floor');
 const rand=generator(657),ppm=width/75;
 for(let i=3;i<data.length;i+=4)data[i]=128;
 function dab(x:number,z:number,radius:number,value:number){
  const u=(x+37.5)*ppm-.5,v=(z+37.5)*ppm-.5,r=Math.max(radius*ppm,1);
  for(let j=Math.max(0,Math.ceil(v-r));j<=Math.min(height-1,v+r);j++){
   for(let i=Math.max(0,Math.ceil(u-r));i<=Math.min(width-1,u+r);i++){
    const d=((i-u)**2+(j-v)**2)/(r*r);
    if(d>=1)continue;
    const a=4*(i+j*width)+3,stroke=value*(1-d)*(.77+.23*rand());
    if(Math.abs(stroke)>Math.abs(data[a]-128))data[a]=128+Math.round(stroke);
   }
  }
 }
 for(const s of [-1,1]){
  // Cart paths run inside the tracks. Two turnouts follow the actual clear
  // aisles at x = ±12, instead of continuing underneath the bins.
  for(let i=-340;i<=340;i++){
   const x=i*.1,z=s*(.76+.06*Math.sin(x*.52)+.03*Math.sin(x*.77));
   const pressure=.72+.2*Math.sin(x*.85)+rand()*.23;
   dab(x,z,.233,-83*pressure);
   dab(x,z+s*.195,.152,73*pressure);
  }
  for(const wheel of [-1,1]){
   const radius=4.5+wheel*.736;
   for(let i=0;i<206;i++){
    const t=Math.max(0,i-123)/82*Math.PI*.5;
    const x=s*(16-radius*Math.cos(t)),z=s*(4.5-radius*Math.sin(t)+Math.max(0,123-i)*.063);
    dab(x,z,.201,-98*(.7+rand()*.3));
   }
  }
  // Frozen drips from the two lips of the overhead ladle, and the larger
  // sinuous oxide deposits directly beneath the individual furnace doors.
  dab(s*1.65,.02,.69,-117);
  for(let bay=-1;bay<=1;bay++){
   const reach=bay===0?5.4:bay*s===1?3.2:1.75;
   let bend=0;
   for(let i=0;i<=48;i++){
    const t=i/48,x=s*(35.86-t*reach);
    bend=bend*.94+(rand()-.49)*.185;
    const z=bay*4.6+bend+.29*Math.sin(t*7+bay);
    const r=(.29+rand()*.82)*(1-t*.76);
    dab(x,z+r,.32,87);
    dab(x,z,r,-122);
    dab(x+rand()-.5,z+(rand()-.5)*3,.14+rand()*.25,-103);
   }
  }
 }
 texture.needsUpdate=true;
}

type Finish='char'|'rust'|'bright'|'paint';
type Sheet={position:number[];indices:number[]};

// Small tapered marks are confined to actual surfaces. They use the existing
// opaque metal batches and inherit the hall's shadows, without decal overdraw.
export function millScuffs(world:World){
 const rand=generator(29413);
 const sheets=new Map<Finish,Sheet>();
 function surface(x:number,y:number,z:number,nx=0,nz=0){
  // u runs along the surface, v points up a wall or towards -Z on the floor.
  const floor=!nx&&!nz;
  return (finish:Finish,u:number,v:number,toU:number,toV:number,start:number,end:number)=>{
   let sheet=sheets.get(finish);
   if(!sheet){sheet={position:[],indices:[]};sheets.set(finish,sheet);}
   const {position,indices}=sheet,i=position.length/3;
   const length=Math.hypot(toU-u,toV-v);
   if(length<.0001)return;
   const du=(toV-v)/length,dv=(u-toU)/length;
   for(const sign of [1,-1]){
    const a=u+du*start*sign,b=v+dv*start*sign;
    const c=toU+du*end*sign,d=toV+dv*end*sign;
    if(floor)position.push(x+a,y,z-b,x+c,y,z-d);
    else position.push(x+nz*a,y+b,z-nx*a,x+nz*c,y+d,z-nx*c);
   }
   indices.push(i,i+1,i+3,i,i+3,i+2);
  };
 }
 for(const s of [-1,1]){
  // Worn traffic lines and isolated polished streaks along each rail head.
  const stripe=surface(0,.002,2.45*s),rail=surface(0,.041,1.42*s);
  for(let x=-35.95;x<35.5;){
   const next=Math.min(35.95,x+.23+rand()*1.04);
   stripe('paint',x,0,next,0,.031+rand()*.022,.028+rand()*.026);
   if(rand()<.43)rail('bright',x,-.013,next+.36,.009,.019,.004);
   x=next+.004+(rand()**8)*.16;
  }
  // A short sequence of tracked-in sand at opposite ends of the crossing.
  for(let i=0;i<9;i++){
   const foot=i%2?1:-1,heel=surface(s*(11.57+.26*i+foot*.12),.0025,s*(5.33-.58*i));
   const yaw=.41+(s<0?Math.PI:0)+.094*foot;
   const dx=Math.cos(yaw),dz=Math.sin(yaw);
   const leg=(u:number,v:number)=>[dx*u+dz*v,dx*v-dz*u] as const;
   for(let k=0;k<6;k++){
    if(rand()<.18)continue;
    const v=k<2?k*.037:.143+(k-2)*.034,w=k<2?.04:.053;
    heel('char',...leg(-w,v),...leg(-.004,v+.012),.009,.013);
    heel('char',...leg(.004,v+.012),...leg(w,v),.014,.007);
   }
  }
  // Fragments of scale where the metal solidifies. Most remain near the sill.
  for(let bay=-1;bay<=1;bay++)for(let i=0;i<35;i++){
   const x=s*(35.72-rand()**2*(bay===0?4.7:2.05)),z=4.6*bay+(rand()-.5)*1.75;
   surface(x,.0023,z)(i%6===0?'bright':i%3?'char':'rust',0,0,-s*(.04+rand()*.18),.06-rand()*.12,.008+rand()*.032,.002);
  }
 }
 for(const b of world.boxes){
  if(b.kind==='millWall'){
   const nx=-Math.sign(b.x),nz=-Math.sign(b.z);
   const wall=surface(-36.456*nx,2.329,-36.456*nz,nx,nz);
   for(let bay=-2;bay<=2;bay++){
    if(nx&&bay===0)continue;
    const seam=bay*12+rand()*2.75;
    for(let i=0;i<14;i++){
     const x=seam+rand()*.6;
     wall(i%3?'rust':'char',x,0,x+(rand()-.5)*.136,-.23-1.751*rand(),.013+rand()*.041,.004);
    }
   }
  }
  if(b.kind!=='cover')continue;
  const {x,z,w,d,h}=b;
  for(const s of [-1,1]){
   // Rust bleeds down from the lid latches. Forks expose the silvery substrate
   // along the bottom edges, and each bin has its own pattern of damage.
   const end=surface(x,0,z+s*(d/2-.036),0,s);
   for(const dir of [-1,1]){
    for(let i=0;i<6;i++){
     const u=dir*w*.23+(rand()-.5)*.167,y=h-.246;
     end(i%3?'rust':'char',u,y,u+rand()*.033,y-(.12+rand()*.38)*h,.006+rand()*.018,.0015);
    }
   }
   for(let k=0;k<11;k++){
    const u=(rand()-.5)*(w-1.11),v=.22+rand()*.188;
    end(k%3?'bright':'char',u,v,u+rand()*.39+.065,v+rand()*.072,.009,.0012);
   }
   const side=surface(x+s*(w/2+.003),0,z,s,0);
   for(let j=0;j<13;j++){
    const u=(rand()-.5)*(d-.79),v=rand()*.067;
    side(j%3?'bright':'rust',u,h-.035-v,u+.029+rand()*.24,h-.063-v,.007,.001);
   }
  }
 }
 const result=new Map<Finish,T.BufferGeometry>();
 for(const [finish,{position,indices}] of sheets){
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));
  geometry.setAttribute('uv',new T.BufferAttribute(new Float32Array(position.length/3*2),2));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  result.set(finish,geometry);
 }
 return result;
}
