// Particle contacts in the deformed cloth. Across a fold, rest-space
// neighbours are sewn together, while unrelated patches can slide freely.
// A cell is twice the contact diameter, so an inflated point touches at
// most eight cells. Insert only the centre and test each pair once.
const gap=.011,cell=gap*2,neighbour=.026;

export function clothSeparation(rest:Float32Array,freedom:Float32Array){
 const count=freedom.length;
 // Hash the unwrapped integer coordinates linearly so the eight keys
 // differ by fixed offsets, including at a grid boundary. The 16 KiB
 // table can alias distant cells. Exact distances reject those pairs.
 const buckets=new Int32Array(16*16*16),link=new Int32Array(count);
 const stencil=new Int32Array([0,1,16,17,256,257,272,273]);
 return (xyz:Float64Array,changed:Uint8Array)=>{
  buckets.fill(-1);
  let contacts=0;
  for(let i=0;i<count;i++){
   const a=3*i,x=xyz[a],y=xyz[a+1],z=xyz[a+2];
   const u=x/cell,v=y/cell,w=z/cell;
   const base=Math.floor(u-.5)+(Math.floor(v-.5)<<4)+(Math.floor(w-.5)<<8);
   let px=x,py=y,pz=z;
   for(let cellIndex=0;cellIndex<8;cellIndex++){
    const key=(base+stencil[cellIndex])&4095;
    for(let j=buckets[key];j!==-1;j=link[j]){
     const b=3*j;
     let dx=px-xyz[b],dy=py-xyz[b+1],dz=pz-xyz[b+2];
     const d2=dx*dx+dy*dy+dz*dz;
     if(d2>=gap*gap)continue;
     const rx=rest[a]-rest[b],ry=rest[a+1]-rest[b+1],rz=rest[a+2]-rest[b+2];
     const r2=rx*rx+ry*ry+rz*rz;
     if(r2<neighbour*neighbour)continue;
     const total=freedom[i]+freedom[j];
     if(!total)continue;
     const d=Math.sqrt(d2);
     if(d<1e-8){dx=rx;dy=ry;dz=rz;}
     const scale=(gap-d)/((d<1e-8?Math.sqrt(r2):d)*total);
     const moveA=scale*freedom[i],moveB=scale*freedom[j];
     px+=dx*moveA;py+=dy*moveA;pz+=dz*moveA;
     xyz[b]-=dx*moveB;xyz[b+1]-=dy*moveB;xyz[b+2]-=dz*moveB;
     changed[i]=changed[j]=1;
     contacts++;
    }
   }
   xyz[a]=px;xyz[a+1]=py;xyz[a+2]=pz;
   const key=(Math.floor(u)+(Math.floor(v)<<4)+(Math.floor(w)<<8))&4095;
   link[i]=buckets[key];buckets[key]=i;
  }
  return contacts;
 };
}
