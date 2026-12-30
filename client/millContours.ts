import * as T from 'three';

const {smoothstep}=T.MathUtils;

// The helix blocks some of the ambient light over the inner cartilage.
// Integrate nearby facing triangles once in bind space. Retain warmer
// transmitted light in the recesses and keep the original atlas UVs.
function auricle(geometry:T.BufferGeometry){
 const {position,normal,color}=geometry.attributes,index=geometry.index!;
 const marked=new Uint8Array(position.count),ears:number[][]=[[],[]];
 for(let i=0;i<position.count;i++){
  const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
  if(Math.abs(x)<=.071||y<=1.619||y>=1.68||z<=-.067||z>=-.031)continue;
  marked[i]=1;ears[x>0?1:0].push(i);
 }
 const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),n=new T.Vector3(),center=new T.Vector3();
 const faces:number[][]=[[],[]];
 for(let i=0;i<index.count;i+=3){
  const ia=index.getX(i),ib=index.getX(i+1),ic=index.getX(i+2);
  if(!marked[ia]&&!marked[ib]&&!marked[ic])continue;
  a.fromBufferAttribute(position,ia);b.fromBufferAttribute(position,ib);c.fromBufferAttribute(position,ic);
  center.copy(a).add(b).add(c).divideScalar(3);
  n.crossVectors(b.sub(a),c.sub(a));
  const area=n.length()*.5;
  if(area<1e-10)continue;
  n.normalize();
  faces[center.x>0?1:0].push(center.x,center.y,center.z,n.x,n.y,n.z,area);
 }
 for(let side=0;side<2;side++){
  const triangles=faces[side];
  for(const i of ears[side]){
   a.fromBufferAttribute(position,i);n.fromBufferAttribute(normal,i);
   let shade=0;
   for(let j=0;j<triangles.length;j+=7){
    const x=triangles[j]-a.x,y=triangles[j+1]-a.y,z=triangles[j+2]-a.z;
    const d=x*x+y*y+z*z;
    if(d>.018**2||d<1e-8)continue;
    const out=x*n.x+y*n.y+z*n.z;
    if(out<=0)continue;
    const back=-(x*triangles[j+3]+y*triangles[j+4]+z*triangles[j+5]);
    if(back<=0)continue;
    const area=triangles[j+6];
    shade+=out*back/d*area/(Math.PI*d+area)*(1-smoothstep(d,.010**2,.018**2));
   }
   const edge=smoothstep(Math.abs(a.x),.071,.078),depth=edge*Math.min(1,shade);
   color.setXYZ(i,color.getX(i)*(1-.39*depth),color.getY(i)*(1-.10*edge-.53*depth),color.getZ(i)*(1-.08*edge-.48*depth));
  }
 }
 return marked;
}

// Round the silhouette where a chord cuts across a knuckle or a cartilage fold.
// The cubic midpoint matches the tangent plane at both ends of the edge.
// Subdivide only edges shared by two faces. A UV border, a narrow crease
// or a joint with incompatible weights keeps its original topology.
export function refineContours(geometry:T.BufferGeometry,bones:readonly {name:string}[]){
 const index=geometry.index,group=geometry.groups[0];
 if(!index||geometry.groups.length!==1||group.start!==0||group.count!==index.count)return;
 const {position,normal,portrait,skinIndex,skinWeight}=geometry.attributes;
 const ears=auricle(geometry),head=bones.findIndex(b=>b.name==='head');
 const finger=bones.map(b=>b.name.startsWith('finger'));
 const count=position.count,edges=new Map<number,number>();
 const key=(a:number,b:number)=>a<b?a*count+b:b*count+a;
 const split:{a:number;b:number;lift:T.Vector3;skin:number[][]}[]=[];
 const d=new T.Vector3(),v=new T.Vector3(),n0=new T.Vector3(),n1=new T.Vector3(),lift=new T.Vector3();
 const weights=new Map<number,number>();
 function pair(a:number,b:number){
  const ear=!!(ears[a]&&ears[b]);
  if(ear){
   if(skinIndex.getX(a)!==head||skinIndex.getX(b)!==head)return;
  }else if(portrait.getX(a)>-.5||portrait.getX(b)>-.5||!finger[skinIndex.getX(a)]||!finger[skinIndex.getX(b)])return;
  if(Math.min(skinWeight.getX(a),skinWeight.getX(b))<.72)return;
  const id=key(a,b);
  if(!edges.has(id)){edges.set(id,-1);return;}
  if(edges.get(id)!>=0)return;
  d.fromBufferAttribute(position,b).sub(v.fromBufferAttribute(position,a));
  if(d.lengthSq()>.017**2)return;
  n0.fromBufferAttribute(normal,a);n1.fromBufferAttribute(normal,b);
  if(n0.dot(n1)<.1)return;
  lift.copy(n1).multiplyScalar(n1.dot(d)).addScaledVector(n0,-n0.dot(d)).multiplyScalar(.125);
  if(ear){
   if(lift.dot(n0)*lift.dot(n1)<=0||lift.lengthSq()<.00012**2)return;
  }else if(lift.dot(n0)<=0||lift.dot(n1)<=0||lift.lengthSq()<.00035**2)return;
  weights.clear();
  for(const i of [a,b])for(let k=0;k<4;k++){
   const w=skinWeight.getComponent(i,k),bone=skinIndex.getComponent(i,k);
   if(w>0)weights.set(bone,(weights.get(bone)??0)+.5*w);
  }
  if(weights.size>4)return;
  for(const [bone,w] of weights)if((ear?bone!==head:!finger[bone])&&w>.09)return;
  let variation=0;
  for(let k=0;k<4;k++)variation+=Math.max(0,skinWeight.getComponent(a,k)-(weights.get(skinIndex.getComponent(a,k))??0));
  if(variation>.21)return;
  edges.set(id,count+split.length);
  split.push({a,b,lift:lift.clone().clampLength(0,ear?.00067:.0007),skin:[...weights].sort((a,b)=>b[1]-a[1])});
 }
 for(let i=0;i<index.count;i+=3){
  const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
  pair(a,b);pair(b,c);pair(c,a);
 }
 if(!split.length)return;
 const size=count+split.length;
 for(const [name,source] of Object.entries(geometry.attributes)){
  const ArrayType=source.array.constructor as new(size:number)=>T.TypedArray;
  const array=new ArrayType(size*source.itemSize);
  array.set(source.array);
  const target=new T.BufferAttribute(array,source.itemSize,source.normalized);
  for(let i=0;i<split.length;i++){
   const {a,b,lift,skin}=split[i],m=count+i;
   if(name==='skinIndex'||name==='skinWeight'){
    for(let k=0;k<skin.length;k++)target.setComponent(m,k,skin[k][name==='skinIndex'?0:1]);
   }else if(name==='position'||name==='normal'){
    v.fromBufferAttribute(source,a).lerp(d.fromBufferAttribute(source,b),.5);
    if(name==='position')v.add(lift);else v.normalize();
    target.setXYZ(m,v.x,v.y,v.z);
   }else for(let k=0;k<source.itemSize;k++)target.setComponent(m,k,(source.getComponent(a,k)+source.getComponent(b,k))*.5);
  }
  geometry.setAttribute(name,target);
 }
 const triangles:number[]=[];
 const midpoint=(a:number,b:number)=>edges.get(key(a,b))??-1;
 function fan(a:number,b:number,c:number,ab:number,bc:number){
  triangles.push(a,ab,c);
  if(bc<0)triangles.push(ab,b,c);
  else triangles.push(ab,b,bc,ab,bc,c);
 }
 for(let i=0;i<index.count;i+=3){
  const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
  const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);
  if(ab>=0&&bc>=0&&ca>=0)triangles.push(a,ab,ca,ab,b,bc,ca,bc,c,ab,bc,ca);
  else if(ab>=0&&ca<0)fan(a,b,c,ab,bc);
  else if(bc>=0&&ab<0)fan(b,c,a,bc,ca);
  else if(ca>=0&&bc<0)fan(c,a,b,ca,ab);
  else triangles.push(a,b,c);
 }
 geometry.setIndex(triangles);
 group.count=triangles.length;
}
