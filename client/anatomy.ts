import * as T from 'three';
import {limbBits,type BodyPart} from '../shared/injuries';
import {acquireWoundMaterial,woundSurface,setWoundDetail} from './woundSurfaces';
import {fitLimbSocket,linkLimbRim,neckBoundary} from './millLimbSocket';
import {capturePart,prepareHairBounds,type PoseReader} from './limbGeometry';
import {captureCuff} from './passiveLimb';
import {acquireEdgeDye} from './millStains';
type Span={bit:number;indices:Uint32Array};
type Partition={mesh:T.Mesh;indices:Uint32Array;parts:BodyPart[];mask:number;hairCenter?:T.Vector3;
 groups:{start:number;count:number;materialIndex:number;spans:Span[]}[]};

// Keep material order and the original draw index. A change to one arm
// need not walk every triangle in the head, clothing and opposite arm.
function partition(geometry:T.BufferGeometry,indices:Uint32Array,parts:BodyPart[]){
 let mask=0;
 const source=geometry.groups.length?geometry.groups:[{start:0,count:indices.length,materialIndex:0}];
 const groups=source.map(({start,count,materialIndex})=>{
  const spans:Span[]=[];
  for(let n=start;n<start+count;){
   const first=n,part=parts[n/3],bit=limbBits[part];
   do{n+=3;}while(n<start+count&&parts[n/3]===part);
   mask|=bit;
   spans.push({bit,indices:indices.subarray(first,n)});
  }
  return {start,count,materialIndex:materialIndex??0,spans};
 });
 return {indices,parts,groups,mask};
}
// Only known templates have immutable skin bindings and original triangles.
// Keep their classification and region lookups across live and settled poses.
// Every actor still has its own index, cuts, skeleton and draw range.
const sharedPartitions=new WeakMap<object,Omit<Partition,'mesh'>>();
const severable:BodyPart[]=['head','armL','armR','legL','legR'];
const anchors:Record<string,[number,number,number]>={head:[0,1.53,0],armL:[-.23,1.4,0],armR:[.23,1.4,0],legL:[-.1,.86,0],legR:[.1,.86,0]};
const standardRoots={head:'head',armL:'upperarm01.L',armR:'upperarm01.R',legL:'upperleg01.L',legR:'upperleg01.R'};
// Three's Material.clone omits instance shader hooks, including the
// portrait and eye shaders. Keep the same program and uniform bindings.
function copyMaterial(source:T.Material){
 const material=source.clone();
 material.onBeforeCompile=source.onBeforeCompile;
 material.customProgramCacheKey=source.customProgramCacheKey;
 return material;
}
function copySurface(mesh:T.Mesh,geometry:T.BufferGeometry){
 const material=Array.isArray(mesh.material)?mesh.material.map(copyMaterial):copyMaterial(mesh.material);
 const result=new T.Mesh(geometry,material);
 result.name=mesh.name;result.castShadow=true;result.receiveShadow=mesh.receiveShadow;
 return result;
}
// Strand vertices are immutable. Share the CPU arrays, with private GPU
// attribute lifetimes so disposing a body cannot invalidate a live actor.
function rigidGeometry(mesh:T.Mesh){
 const source=mesh.geometry;
 if(mesh.name!=='foundry-hair'||!Object.values(source.attributes).every(a=>a instanceof T.BufferAttribute))return source.clone();
 const geometry=new T.BufferGeometry();
 for(const [key,a] of Object.entries(source.attributes)){
  geometry.setAttribute(key,new T.BufferAttribute(a.array,a.itemSize,a.normalized));
 }
 return geometry;
}
/** Partition only this instance's triangles. Bone scales never collapse attached skin into spikes. */
export function createAnatomy(root:T.Group){
 // The actor may already be translated and turned when its assets arrive.
 // SkinnedMesh refreshes bindMatrixInverse only in updateMatrixWorld.
 root.updateWorldMatrix(true,false);root.updateMatrixWorld(true);
 const inverse=root.matrixWorld.clone().invert(),v=new T.Vector3(),partitions:Partition[]=[],caps=new Map<BodyPart,T.Group>();
 const roots={...standardRoots,...root.userData.limbRoots} as Record<string,string>;
 const boneLabels=new WeakMap<T.Bone,BodyPart>(),vertexLabels=new WeakMap<T.Mesh,(BodyPart|undefined)[]>(),tags:BodyPart[]=['body','head','armL','armR','legL','legR'],scores=new Float32Array(6);
 const bonePart=(bone:T.Bone|undefined):BodyPart|undefined=>{if(!bone)return;const cached=boneLabels.get(bone);if(cached)return cached;for(let b:T.Object3D|undefined=bone;b&&b!==root;b=b.parent??undefined)for(const part of severable)if(b.name===roots[part]){boneLabels.set(bone,part);return part;}boneLabels.set(bone,'body');return 'body';};
 const tailored=!!(root.userData.workwear||root.userData.millKit||root.userData.fieldUniform);
 const classify=(mesh:T.Mesh,index:number):BodyPart=>{
  if(mesh.userData.bodyPart)return mesh.userData.bodyPart as BodyPart;
  let labels=vertexLabels.get(mesh);if(!labels){labels=[];vertexLabels.set(mesh,labels);}if(labels[index])return labels[index]!;
  if(mesh instanceof T.SkinnedMesh){
   const {skinIndex:skin,skinWeight:weights,position}=mesh.geometry.attributes;
   if(skin&&weights){
    scores.fill(0);
    for(let n=0;n<4;n++){
     const part=bonePart(mesh.skeleton.bones[skin.getComponent(index,n)]);
     if(part)scores[tags.indexOf(part)]+=weights.getComponent(index,n);
    }
    let best=0;
    for(let n=1;n<6;n++)if(scores[n]>scores[best])best=n;
    let selected=tags[best];
    if(tailored){
     // The three fitted outfits share a bind frame. Follow the slightly
     // sloping trouser rows below the hem, clear of the shared crotch.
     // Hip weights also animate the tunic and the equipment belt.
     if(selected==='legL'||selected==='legR'){
      if(position.getY(index)+.1*Math.abs(position.getX(index))>.6935)selected='body';
     }else if(selected==='armL'||selected==='armR'){
      // Project along the bind-pose upper arm to reach the first full
      // sleeve ring clear of the armpit and shoulder yoke.
      const along=.661*(Math.abs(position.getX(index))-.192)-.75*(position.getY(index)-1.425);
      if(along<(root.userData.workwear?.128:.124))selected='body';
     }
    }
    return labels[index]=selected;
   }
  }
  for(let p:T.Object3D|null=mesh.parent;p&&p!==root;p=p.parent)if(p instanceof T.Bone){const part=bonePart(p);if(part)return part;}
  v.fromBufferAttribute(mesh.geometry.getAttribute('position'),index).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
  if(v.y>1.53)return 'head';if(Math.abs(v.x)>.25&&v.y>.65)return v.x<0?'armL':'armR';if(v.y<.86&&Math.abs(v.x)>.025)return v.x<0?'legL':'legR';return 'body';
 };
 root.traverse(o=>{
  if(!(o instanceof T.Mesh)||!o.geometry.getAttribute('position'))return;
  for(let parent:T.Object3D|null=o;parent&&parent!==root;parent=parent.parent)if(parent.userData.nonAnatomic)return;
  const geometry=o.geometry;
  const hair=root.userData.workwear&&o.name==='foundry-hair';
  const skin=o instanceof T.SkinnedMesh?geometry.getAttribute('skinIndex'):undefined;
  const key=hair?geometry.getAttribute('position').array:
   root.userData.workwear?skin?.array:root.userData.fieldUniform?skin:undefined;
  const shared=key&&sharedPartitions.get(key);
  if(shared){partitions.push({mesh:o,...shared});return;}
  const source=geometry.index?.array??Array.from({length:geometry.getAttribute('position').count},(_,n)=>n),indices=Uint32Array.from(source),parts:BodyPart[]=[];
  // Keep the paired triangles of each garment panel on the same side.
  // The mixed shoulder and thigh rows stay with the torso. The neck row
  // follows the head, keeping the paired triangles of its collar intact.
  const fitted=tailored&&o instanceof T.SkinnedMesh;
  for(let n=0;n<indices.length;n+=3){
   const a=classify(o,indices[n]),b=classify(o,indices[n+1]);
   if(a===b&&(!fitted||a==='head')){parts.push(a);continue;}
   const c=classify(o,indices[n+2]);
   if(!fitted){parts.push(c===a||c===b?c:'body');continue;}
   if(a===b&&b===c)parts.push(a);
   else if(a==='head'||b==='head'||c==='head')parts.push('head');
   else parts.push('body');
  }
  const table:Omit<Partition,'mesh'>=partition(geometry,indices,parts);
  if(hair&&indices.length&&parts.every(label=>label==='head')){
   const pos=geometry.getAttribute('position'),center=new T.Vector3();
   prepareHairBounds(pos,indices);
   for(const i of indices){center.x+=pos.getX(i);center.y+=pos.getY(i);center.z+=pos.getZ(i);}
   table.hairCenter=center.divideScalar(indices.length);
  }
  if(key)sharedPartitions.set(key,table);
  partitions.push({mesh:o,...table});
 });
 const {material:woundMaterial,release}=acquireWoundMaterial();
 const dye=root.userData.workwear||root.userData.fieldUniform?acquireEdgeDye():undefined;
 let neckSkin:T.Mesh|undefined;
 for(const part of severable){const cap=new T.Group();cap.name=`wound-${part}`;cap.userData.nonAnatomic=true;cap.position.set(...anchors[part]);const joint=root.getObjectByName(roots[part]);if(joint){cap.position.copy(root.worldToLocal(joint.getWorldPosition(new T.Vector3())));if(part!=='head'){let endpoint:T.Vector3|undefined,nearest=Infinity;joint.traverse(child=>{if(child===joint||!(child instanceof T.Bone)&&!child.name.startsWith('static-lower'))return;const candidate=root.worldToLocal(child.getWorldPosition(new T.Vector3())),distance=candidate.distanceTo(cap.position);if(distance>.04&&distance<nearest){nearest=distance;endpoint=candidate;}});if(endpoint){const direction=endpoint.sub(cap.position).normalize();cap.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),direction);}}}
  // Head weights include hats, masks and wide collars; these are not neck diameter.
  const nominal=part.startsWith('arm')?.075:part==='head'?.055:.085;
  const size=joint&&fitLimbSocket(partitions,inverse,part,cap,nominal);
  const flesh=new T.Mesh(woundSurface(part),woundMaterial);
  if(size)flesh.scale.copy(size);else flesh.scale.setScalar(nominal);
  cap.userData.radius=Math.max(flesh.scale.x,flesh.scale.z);
  if(size&&part!=='head'&&dye){
   // The lining reaches the actual sleeve perimeter. Recess the central
   // surface below that silhouette and limit its depth independently.
   flesh.scale.x*=.84;flesh.scale.z*=.84;
   flesh.scale.y=Math.min(flesh.scale.y,part.startsWith('arm')?.083:.108);
  }
  if(part==='head'&&size&&joint instanceof T.Bone){
   neckSkin=neckBoundary(partitions,joint);
   // The moving skin carries the outside silhouette. Recess the shared
   // interior so its circular lip cannot protrude through the neck.
   if(neckSkin)flesh.scale.multiply(new T.Vector3(.76,.79,.76));
  }
  flesh.name=`tissue-${part}`;flesh.castShadow=flesh.receiveShadow=true;
  cap.add(flesh);cap.visible=false;root.add(cap);
  // On the fitted rigs a short section of the upper arm or thigh
  // remains. Its bone now carries the matching inner fold through the fall.
  if(joint){
   const pivot=!tailored&&part!=='head'&&size&&joint.parent instanceof T.Bone?joint.parent:joint;
   pivot.attach(cap);
  }
  caps.set(part,cap);
 }
 const linings=new Map<BodyPart,T.Mesh[]>();
 function releaseLining(part:BodyPart){
  for(const mesh of linings.get(part)??[]){
   mesh.removeFromParent();
   mesh.traverse(o=>{if(o instanceof T.Mesh)o.geometry.dispose();});
  }
  linings.delete(part);
 }
 let mask=-1,reduced=false;
 return {
  setLost(next:number,reducedGore=false){
   if(reduced!==reducedGore){
    reduced=reducedGore;
    for(const cap of caps.values())setWoundDetail(cap,reduced);
    for(const rims of linings.values())for(const rim of rims)setWoundDetail(rim,reduced);
   }
   if(next===mask)return;
   const firstIntact=mask===-1&&next===0,changed=mask===-1?-1:mask^next;
   mask=next;
   for(const p of partitions){
    if(changed!==-1&&!(changed&p.mask))continue;
    const geometry=p.mesh.geometry;
    // The usual intact primitive is already laid out in draw order. Keep its GPU index buffer clean.
    if(firstIntact&&p.groups.length===1&&p.groups[0].start===0&&p.groups[0].count===p.indices.length){
     if(!geometry.index)geometry.setIndex(new T.BufferAttribute(p.indices.slice(),1));
     if(p.indices.length&&!geometry.groups.length)geometry.addGroup(0,p.indices.length,p.groups[0].materialIndex);
     geometry.setDrawRange(0,p.indices.length);continue;
    }
    if(!geometry.index)geometry.setIndex(new T.BufferAttribute(p.indices.slice(),1));
    const kept=geometry.index!.array;
    let count=0;
    geometry.clearGroups();
    for(const group of p.groups){
     const start=count;
     for(const span of group.spans){
      if(next&span.bit)continue;
      kept.set(span.indices,count);count+=span.indices.length;
     }
     if(count>start)geometry.addGroup(start,count-start,group.materialIndex);
    }
    geometry.index!.needsUpdate=true;geometry.setDrawRange(0,count);
   }
   for(const [part,cap]of caps){
    cap.visible=!!(next&limbBits[part]);
    if(!(changed&limbBits[part]))continue;
    if(!cap.visible){releaseLining(part);continue;}
    const active:T.Mesh[]=[];
    for(const p of partitions)if(p.mask&limbBits[part]){
     if(part==='head'&&p.mesh!==neckSkin)continue;
     const mesh=linkLimbRim(p,part,cap,woundMaterial,false,dye?.material);
     if(mesh){if(reduced)setWoundDetail(mesh,true);active.push(mesh);}
    }
    linings.set(part,active);
   }
  },
  detach(part:BodyPart){
   // Refresh the attached skin's inverse as well as the object matrices.
   // A remote actor may move between the last render and the network cut.
   root.updateWorldMatrix(true,false);root.updateMatrixWorld(true);
   const result=new T.Group(),center=new T.Vector3();let vertexCount=0;
   const readers=new Map<T.Mesh,PoseReader>();
   for(const p of partitions){
    if(part!=='body'&&!(p.mask&limbBits[part]))continue;
    if(!(p.mesh instanceof T.SkinnedMesh)&&(p.hairCenter?part==='head':p.parts.every(label=>label===part))){
     const geometry=rigidGeometry(p.mesh);
     geometry.setIndex(new T.BufferAttribute(p.indices,1));
     geometry.setDrawRange(0,p.indices.length);geometry.clearGroups();
     for(const g of p.groups)geometry.addGroup(g.start,g.count,g.materialIndex);
     // Keep rigid hair, eyes and helmets in their original material space.
     // Transform one weighted centre and the mesh, not every strand.
     if(p.hairCenter)v.copy(p.hairCenter);
     else{
      const position=geometry.getAttribute('position');
      v.setScalar(0);
      for(const i of p.indices){v.x+=position.getX(i);v.y+=position.getY(i);v.z+=position.getZ(i);}
      v.divideScalar(p.indices.length);
     }
     center.addScaledVector(v.applyMatrix4(p.mesh.matrixWorld),p.indices.length);
     vertexCount+=p.indices.length;
     const surface=copySurface(p.mesh,geometry);
     if(!captureCuff(p.mesh,geometry))surface.applyMatrix4(p.mesh.matrixWorld);
     result.add(surface);
     continue;
    }
    const geometry=capturePart(p,part,center,readers);
    if(!geometry)continue;
    vertexCount+=geometry.index!.count;
    result.add(copySurface(p.mesh,geometry));
   }
   if(!vertexCount)return undefined;
   center.divideScalar(vertexCount);
   for(const child of result.children)child.position.sub(center);
   result.position.copy(center);
   const sourceCap=caps.get(part);
   if(sourceCap){
    const cap=sourceCap.clone(true);cap.visible=true;
    cap.traverse(o=>{if(o instanceof T.Mesh){
     o.geometry=o.geometry.clone();
     o.material=Array.isArray(o.material)?o.material.map(m=>m.clone()):o.material.clone();
    }});
    const local=new T.Matrix4().makeTranslation(-center.x,-center.y,-center.z).multiply(sourceCap.matrixWorld);
    local.decompose(cap.position,cap.quaternion,cap.scale);cap.rotateX(Math.PI);result.add(cap);
    for(const p of partitions)if(p.mask&limbBits[part]){
     if(part==='head'&&p.mesh!==neckSkin)continue;
     const material=(cap.children[0] as T.Mesh<T.BufferGeometry,T.Material>).material;
     const rim=linkLimbRim(p,part,sourceCap,material,true,dye?.material,readers.get(p.mesh));
     if(rim)cap.add(rim);
    }
    if(reduced)setWoundDetail(cap,true);
   }
   result.name=`severed-${part}`;result.userData.sourcePart=part;
   if(part!=='head'){
    const side=part.endsWith('L')?'L':'R';
    const joint=part.startsWith('arm')?root.userData.armChains?.[part]?.hand??root.getObjectByName('hand.'+side):root.getObjectByName('foot.'+side);
    if(joint)result.userData.gripPoint=joint.getWorldPosition(new T.Vector3()).sub(center).toArray();
   }
   return result;
  },
  dispose(){
   for(const part of linings.keys())releaseLining(part);
   for(const cap of caps.values())cap.removeFromParent();
   dye?.release();release();
  },
 };
}
