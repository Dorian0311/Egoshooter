import * as T from 'three';

// A single wet print in the open hand's bind pose. Dense smears on the
// knuckles break up into small, elongated drops towards the elbow.
export function bladeTransferMask(){
 const width=256,height=384,rgba=new Uint8Array(width*height*4);
 let state=0x519b13;
 const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 function daub(u:number,v:number,r:number,length:number,angle:number,amount:number){
  const x=u*width,y=v*height,c=Math.cos(angle),s=Math.sin(angle);
  const a=Math.abs(c*r)+Math.abs(s*length)+1,b=Math.abs(s*r)+Math.abs(c*length)+1;
  for(let j=Math.max(1,Math.floor(y-b));j<Math.min(height-1,y+b);j++){
   for(let i=Math.max(1,Math.floor(x-a));i<Math.min(width-1,x+a);i++){
    const dx=i+.5-x,dy=j+.5-y;
    const t=(dx*s+dy*c)/length;
    const k=(dx*c-dy*s)/(r*(1-.23*t));
    const d=Math.sqrt(t*t+k*k),rough=random();
    const alpha=amount*T.MathUtils.clamp((1-d+.18*(rough-.45))*Math.min(5,r*1.7),0,1);
    const index=4*(width*j+i);
    if(alpha*255<=rgba[index+3])continue;
    rgba[index]=223+22*rough;rgba[index+1]=170+40*rough;
    rgba[index+2]=185+32*rough;rgba[index+3]=255*alpha;
   }
  }
 }
 for(let i=0;i<32;i++){
  const t=random();
  daub(.52+.20*t+random()*.10,.69+.13*t+random()*.08,
   1.6+random()*5,6+random()*22,.24+random()*.62,.76+.24*random());
 }
 for(let i=0;i<230;i++){
  const v=.074+.87*Math.sqrt(random()),r=.84+(1.45+3.1*v)*random()**3;
  const u=.50+(random()-.5)*.66+.126*v;
  const angle=.29+.42*(u-.5)+random()*.56;
  daub(u,v,r,r*(1.16+1.94*random()),angle,.76+.24*random());
  if(r>2.8)daub(u-.032,v-.048,1.35,2.1,angle,.81);
 }
 const texture=new T.DataTexture(rgba,width,height);
 texture.name='blade-transfer';texture.colorSpace=T.SRGBColorSpace;
 texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;
 texture.generateMipmaps=true;texture.needsUpdate=true;
 return texture;
}

// The field and mill uniforms have different glove and cuff topology.
// Project both from the same three bind-pose landmarks. Copy only the
// affected triangles and retain all four weights, including cloth joints.
export function transferPatch(source:T.SkinnedMesh){
 const {geometry,skeleton}=source,ids=geometry.index;
 const {position,normal,skinIndex,skinWeight}=geometry.attributes;
 if(!normal||!position||!skinIndex||!skinWeight||!ids)return;
 function joint(name:string){
  const i=skeleton.bones.findIndex(b=>b.name===name+'.R');
  if(i<0)return;
  return new T.Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
 }
 const origin=joint('wrist'),axis=joint('finger3-1'),side=joint('finger2-1'),outer=joint('finger5-1');
 if(!origin||!axis||!side||!outer)return;
 axis.sub(origin).normalize();side.sub(outer);
 const top=axis.clone().cross(side).normalize();
 side.crossVectors(top,axis).normalize();
 const used=new Int32Array(position.count),delta=new T.Vector3(),n=new T.Vector3();
 let count=0;
 for(let i=0;i<position.count;i++){
  if(position.getX(i)<origin.x-.21)continue;
  delta.fromBufferAttribute(position,i).sub(origin);
  const d=delta.dot(axis);
  if(d<-.17||d>.216||Math.abs(delta.dot(side))>.112||Math.abs(delta.dot(top))>.113)continue;
  used[i]=-1;count++;
 }
 if(!count)return;
 const start=geometry.drawRange.start,end=Math.min(ids.count,start+geometry.drawRange.count);
 const index:number[]=[];
 for(let i=start;i+2<end;i+=3){
  const a=ids.getX(i),b=ids.getX(i+1),c=ids.getX(i+2);
  if(used[a]||used[b]||used[c])index.push(a,b,c);
 }
 if(!index.length)return;
 let next=0;
 for(let k=0;k<index.length;k++){
  const i=index[k];
  if(used[i]<=0)used[i]=++next;
  index[k]=used[i]-1;
 }
 const patch=new T.BufferGeometry();
 const selected=new Uint32Array(next);
 const p=new T.BufferAttribute(new Float32Array(next*3),3),uv=new T.BufferAttribute(new Float32Array(next*2),2);
 const normals=new T.BufferAttribute(new Float32Array(next*3),3);
 const tint=new T.BufferAttribute(new Float32Array(next*3),3),bones=new T.BufferAttribute(new Uint16Array(next*4),4);
 const weights=new T.BufferAttribute(new Float32Array(next*4),4);
 for(let i=0;i<used.length;i++){
  const k=used[i]-1;
  if(k<0)continue;
  selected[k]=i;
  n.fromBufferAttribute(normal,i);
  normals.setXYZ(k,n.x,n.y,n.z);
  delta.fromBufferAttribute(position,i);
  p.setXYZ(k,delta.x+n.x*.00048,delta.y+n.y*.00048,delta.z+n.z*.00048);
  delta.sub(origin);
  const height=delta.dot(top),across=delta.dot(side),along=delta.dot(axis);
  uv.setXY(k,.50+(across+.24*height)/.225,.43+along/.389);
  const soak=.77+.23*T.MathUtils.smoothstep(height,-.042,.006);
  tint.setXYZ(k,.71*soak,.11*soak,.15*soak);
  for(let j=0;j<4;j++){
   bones.setComponent(k,j,skinIndex.getComponent(i,j));weights.setComponent(k,j,skinWeight.getComponent(i,j));
  }
 }
 patch.setIndex(index);patch.setAttribute('position',p);patch.setAttribute('uv',uv);
 patch.setAttribute('normal',normals);
 patch.setAttribute('color',tint);patch.setAttribute('skinIndex',bones);patch.setAttribute('skinWeight',weights);
 return {patch,selected};
}
