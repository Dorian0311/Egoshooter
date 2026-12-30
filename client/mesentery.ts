import * as T from 'three';

// Start and end are the two arcs of each return bend on the simulated
// path. The short inner edge stretches between the turns, the free edge
// bows back into the curve. All dimensions below are in metres.
const turns=[[3.4,5.51,8.5,6.53],[14.56,16.58,20.23,17.55],[24.6,26.35,29.28,27.28]] as const;
const rows=10,cols=13,face=rows*cols;
export const membraneVertices=turns.length*face*2;

export function createMesentery(base:number,divisions:number,hand:number,phase:number,
 index:number[]|undefined,uv:T.BufferAttribute,tint:T.BufferAttribute){
 const start=new Float64Array(rows*turns.length),end=start.slice();
 const ridges=new Float32Array(turns.length*face),bow=ridges.slice();
 const at=(i:number,j:number,k:number)=>base+i*2*face+j*cols+k;
 for(const [i,[l0,l1,r0,r1]] of turns.entries())for(let j=0;j<rows;j++){
  const t=j/(rows-1),slot=i*rows+j;
  start[slot]=T.MathUtils.lerp(l0,l1,t)*divisions;
  end[slot]=T.MathUtils.lerp(r0,r1,t)*divisions;
  for(let k=0;k<cols;k++){
   const h=k/(cols-1),v=at(i,j,k),id=i*face+j*cols+k;
   const crease=Math.cos(28*h+phase+i+.6*Math.sin(t*5+h*8));
   const span=Math.sin(h*Math.PI);
   ridges[id]=span*(.0028*crease-.0045-.012*(1-t)**3);
   bow[id]=.3*span*(1-t)**3;
   const shade=(.73+.18*crease+.2*t)*(.44+.56*span);
   for(const a of [v,v+face]){
    tint.setXYZ(a,shade,shade*1.05,shade*.82);
    uv.setXY(a,i*.31+h*.64+.027*Math.sin(23*h+t),.25*t+.091*i+.033*crease);
    if(!index||!k||!j)continue;
    const b=a-cols,c=a-1,d=b-1;
    if((a===v)===(hand>0))index.push(d,c,b,b,c,a);
    else index.push(d,b,c,b,a,c);
   }
  }
 }
 const left=new T.Vector3(),right=new T.Vector3(),point=new T.Vector3(),across=new T.Vector3(),along=new T.Vector3();
 const temp=new T.Vector3(),normal=new T.Vector3();
 return function deform(centers:T.Vector3[],nodes:readonly {open:number}[],p:T.BufferAttribute,n:T.BufferAttribute,
  up:T.Vector3,height:number,contact?:((x:number,y:number)=>number)){
  for(let i=0;i<turns.length;i++){
   for(let j=0;j<rows;j++){
    const slot=i*rows+j,l=start[slot],r=end[slot],a=Math.floor(l),b=Math.floor(r);
    const deployed=T.MathUtils.smoothstep(Math.min(nodes[Math.round(l/divisions)].open,
     nodes[Math.round(r/divisions)].open),.4,.95);
    left.lerpVectors(centers[a],centers[a+1],l-a);
    right.lerpVectors(centers[b],centers[b+1],r-b);
    for(let k=0;k<cols;k++){
     const v=at(i,j,k),id=i*face+j*cols+k;
     point.lerpVectors(left,right,k/(cols-1));
     point.lerp(centers[Math.round((l+r)*.5)],bow[id]);
     point.z+=ridges[id];
     if(contact&&deployed)point.z+=deployed*Math.max(0,contact(point.x,point.y)+.001-point.z);
     const low=.0004-height-up.dot(point);
     if(low>0)point.addScaledVector(up,low);
     p.setXYZ(v,point.x,point.y,point.z);
    }
   }
   for(let j=0;j<rows;j++)for(let k=0;k<cols;k++){
    const v=at(i,j,k);
    across.fromBufferAttribute(p,k===cols-1?v:v+1).sub(temp.fromBufferAttribute(p,k?v-1:v));
    along.fromBufferAttribute(p,j===rows-1?v:v+cols).sub(temp.fromBufferAttribute(p,j?v-cols:v));
    normal.crossVectors(along,across);
    const length=normal.lengthSq();
    if(length>1e-16)normal.multiplyScalar(hand/Math.sqrt(length));else normal.set(0,0,1);
    n.setXYZ(v,normal.x,normal.y,normal.z);
    n.setXYZ(v+face,-normal.x,-normal.y,-normal.z);
    point.fromBufferAttribute(p,v).addScaledVector(normal,-.00024);
    p.setXYZ(v+face,point.x,point.y,point.z);
   }
  }
 };
}
