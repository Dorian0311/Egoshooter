import * as T from 'three';
import type {BodyPart} from '../shared/injuries';

type Mark={part:BodyPart;x:number;y:number;side:1|-1};
type Contact={mesh:T.Mesh;ids:number[];weights:number[];depth:number};
const {clamp}=T.MathUtils;
// Reference coordinates on the garment. Re-project the same mark when the
// live skinned actor hands off to the baked body on the ground.
function reference(mark:Mark,frozen:boolean){
 const {part,x,y}=mark,sign=part.endsWith('L')?-1:1;
 if(part==='body')return [clamp(x,-.119,.119),clamp(y,.91,1.395)];
 if(part.startsWith('arm')){
  const h=clamp(y,1.14,1.39);
  return [sign*(frozen?.253:(.20+(1.42-h)*.83)),h];
 }
 return [sign*(frozen?.15:.12+.09*(.94-y)),clamp(y,.22,.825)];
}

// Remember only the triangles spanning a requested row. A new mask or a
// CPU cloth update invalidates both these rows and the depth profile.
export function surfaceState(g:T.BufferGeometry){
 const {position}=g.attributes;
 const stream=position instanceof T.BufferAttribute?position:position.data;
 return {stream,version:stream.version,index:g.index,revision:g.index?.version,...g.drawRange};
}
type Surface=ReturnType<typeof surfaceState>;
export function sameSurface(g:T.BufferGeometry,s:Surface,staticCuff=false){
 const p=g.attributes.position;
 return (p instanceof T.BufferAttribute?p:p.data)===s.stream&&(staticCuff||s.stream.version===s.version)&&
  g.index===s.index&&g.index?.version===s.revision&&g.drawRange.start===s.start&&g.drawRange.count===s.count;
}
const contactRows=new WeakMap<T.BufferGeometry,Map<number,Surface&{faces:T.BufferAttribute}>>();

// Intersect the actual indexed garment in the bind pose. Subsequent frames
// need only the skin weights of this triangle, even on a large uniform.
function project(root:T.Group,mark:Mark,frozen:boolean,prepare:boolean){
 const [x,y]=reference(mark,frozen),sign=mark.side;
 let best:Contact|undefined;
 root.traverseVisible(mesh=>{
  if(!(mesh instanceof T.Mesh)||mesh.userData.nonAnatomic||!frozen&&!(mesh instanceof T.SkinnedMesh))return;
  // The cut workwear model exposes only the head and hands here. A blink
  // changes its stream version, but cannot move it onto a torso mark.
  if(!frozen&&mark.part==='body'&&mesh.userData.exposedSkinOnly)return;
  const geo=mesh.geometry,position=geo.getAttribute('position');
  if(!position||position.count<70)return;
  const rows=contactRows.get(geo),saved=rows?.get(y);
  const row=saved&&sameSurface(geo,saved)?saved.faces:undefined;
  const index=row??geo.index,start=row?0:geo.drawRange.start;
  const count=row?row.count:Math.min(index?.count??position.count,start+geo.drawRange.count);
  const faces:number[]|undefined=prepare&&!row?[]:undefined;
  for(let i=start;i+2<count;i+=3){
   const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;
   const ay=position.getY(a)-y,by=position.getY(b)-y,cy=position.getY(c)-y;
   if(ay<0&&by<0&&cy<0||ay>0&&by>0&&cy>0)continue;
   faces?.push(a,b,c);
   const ax=position.getX(a)-x,bx=position.getX(b)-x,cx=position.getX(c)-x;
   const u=bx*cy-cx*by,v=cx*ay-ax*cy,w=ax*by-bx*ay,area=u+v+w;
   if(Math.abs(area)<1e-10||u*area<0||v*area<0||w*area<0)continue;
   const depth=(u*position.getZ(a)+v*position.getZ(b)+w*position.getZ(c))/area;
   if(mark.part==='body'&&Math.abs(depth)>.27||best&&depth*sign<=best.depth*sign)continue;
   best={mesh,ids:[a,b,c],weights:[u/area,v/area,w/area],depth};
  }
  if(faces){
   const next=rows??new Map<number,Surface&{faces:T.BufferAttribute}>();
   next.set(y,{...surfaceState(geo),faces:new T.Uint32BufferAttribute(faces,1)});
   contactRows.set(geo,next);
  }
 });
 return best;
}
export function attachClothMark(root:T.Group,mark:Mark,frozen=false,prepare=false){
 const contact=project(root,mark,frozen,prepare);
 if(!contact)return;
 const {mesh,ids,weights}=contact;
 const {position,skinWeight,skinIndex}=mesh.geometry.attributes;
 const point=new T.Vector3(),v=new T.Vector3(),z=new T.Vector3(0,0,mark.side);
 const up=new T.Vector3(0,1,0),x=new T.Vector3(),axis=new T.Vector3(),normal=new T.Vector3();
 const basis=new T.Matrix4(),localBasis=new T.Matrix4();
 const skin=mesh instanceof T.SkinnedMesh?mesh:undefined;
 const links=new Map<T.Bone,{weight:number;point:T.Vector3;inverse:T.Matrix4}>();
 for(let i=0;i<3;i++){
  const id=ids[i];
  v.fromBufferAttribute(position,id);
  if(!skin){point.addScaledVector(v,weights[i]);continue;}
  v.applyMatrix4(skin.bindMatrix);
  for(let j=0;j<4;j++){
   const weight=skinWeight.getComponent(id,j)*weights[i];
   if(weight<=0)continue;
   const n=skinIndex.getComponent(id,j),bone=skin.skeleton.bones[n];
   let link=links.get(bone);
   if(!link){link={weight:0,point:new T.Vector3(),inverse:skin.skeleton.boneInverses[n]};links.set(bone,link);}
   link.point.addScaledVector(v,weight);link.weight+=weight;
  }
 }
 for(const link of links.values())link.point.divideScalar(link.weight).applyMatrix4(link.inverse);
 // The weighted tangent frame follows the sleeve's twist. Do not copy
 // the host scale into the secondary motion solver.
 function place(group:T.Group){
  if(skin){
   point.set(0,0,0);axis.set(0,0,0);normal.set(0,0,0);
   for(const [bone,link] of links){
    bone.updateWorldMatrix(true,false);
    point.addScaledVector(v.copy(link.point).applyMatrix4(bone.matrixWorld),link.weight);
    localBasis.multiplyMatrices(bone.matrixWorld,link.inverse);
    axis.addScaledVector(v.copy(up).transformDirection(localBasis),link.weight);
    normal.addScaledVector(v.copy(z).transformDirection(localBasis),link.weight);
   }
   normal.normalize();group.position.copy(point);
  }else{
   mesh.updateWorldMatrix(true,false);
   group.position.copy(point).applyMatrix4(mesh.matrixWorld);
   axis.copy(up).transformDirection(mesh.matrixWorld);normal.copy(z).transformDirection(mesh.matrixWorld);
  }
  x.crossVectors(axis,normal).normalize();axis.crossVectors(normal,x);
  group.quaternion.setFromRotationMatrix(basis.makeBasis(x,axis,normal));
  group.position.addScaledVector(normal,.001);
 }
 return Object.assign(place,{fabric:mesh,depth:contact.depth});
}

// Rasterize the actual jacket front once in its reference frame. Both
// the moving garment and a new baked pose can have a different belt,
// pockets and side profile. Free ends may hang over the edge rather
// than being held up by an infinite plane at the centre of the chest.
const jacketFields=new WeakMap<T.BufferGeometry,Surface&{grid:Float32Array}>();
export function jacketSupport(mark:NonNullable<ReturnType<typeof attachClothMark>>,x:number,y:number){
 const g=mark.fabric.geometry,ids=g.index,p=g.getAttribute('position');
 const w=65,h=57,cx=32,base=74;
 const saved=jacketFields.get(g);
 let field=saved&&sameSurface(g,saved)?saved.grid:undefined;
 if(!field){
  field=new Float32Array(w*h).fill(-.1);
  const end=Math.min(ids?.count??p.count,g.drawRange.start+g.drawRange.count);
  for(let i=g.drawRange.start;i+2<end;i+=3){
   const ia=ids?ids.getX(i):i,ib=ids?ids.getX(i+1):i+1,ic=ids?ids.getX(i+2):i+2;
   const ay=p.getY(ia)*100-base,by=p.getY(ib)*100-base,cy=p.getY(ic)*100-base;
   const lo=Math.max(0,Math.ceil(Math.min(ay,by,cy))),hi=Math.min(h-1,Math.floor(Math.max(ay,by,cy)));
   if(lo>hi)continue;
   const ax=p.getX(ia)*100+cx,bx=p.getX(ib)*100+cx,dx=p.getX(ic)*100+cx;
   const left=Math.max(0,Math.ceil(Math.min(ax,bx,dx))),right=Math.min(w-1,Math.floor(Math.max(ax,bx,dx)));
   if(left>right)continue;
   const az=-p.getZ(ia),bz=-p.getZ(ib),cz=-p.getZ(ic);
   const area=(bx-ax)*(cy-ay)-(dx-ax)*(by-ay);
   if(Math.abs(area)<1e-8||Math.max(az,bz,cz)<-.08)continue;
   for(let v=lo;v<=hi;v++)for(let u=left;u<=right;u++){
    const a=((u-ax)*(cy-ay)-(dx-ax)*(v-ay))/area,b=((bx-ax)*(v-ay)-(u-ax)*(by-ay))/area;
    if(a<0||b<0||a+b>1)continue;
    const z=az+a*(bz-az)+b*(cz-az);
    if(z<.26&&z>field[v*w+u])field[v*w+u]=z;
   }
  }
  // Bridge thin seams while preserving the falloff at the flanks.
  for(let k=0;k<field.length;k++){
   if(k%w)field[k]=Math.max(field[k],field[k-1]-.015);
   if(k>=w)field[k]=Math.max(field[k],field[k-w]-.015);
  }
  for(let k=field.length-1;k>=0;k--){
   if(k%w<w-1)field[k]=Math.max(field[k],field[k+1]-.015);
   if(k<field.length-w)field[k]=Math.max(field[k],field[k+w]-.015);
  }
  jacketFields.set(g,{...surfaceState(g),grid:field});
 }
 const grid=field,origin=mark.depth-.001;
 return (lateral:number,vertical:number)=>{
  const u=clamp((x-lateral)*100+cx,0,w-1.0001),v=clamp((y+vertical)*100-base,0,h-1.0001);
  const i=Math.floor(u),j=Math.floor(v),t=u-i,s=v-j,k=j*w+i;
  const z=(1-s)*(grid[k]+t*(grid[k+1]-grid[k]))+s*(grid[k+w]+t*(grid[k+w+1]-grid[k+w]));
  return clamp(z+origin,-.177,.074);
 };
}
