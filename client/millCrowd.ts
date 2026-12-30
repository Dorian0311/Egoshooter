import * as T from 'three';

const capacity=8;
const identity=new T.Matrix4(),unit=new T.Vector3(1,1,1);
type Stream={name:'position'|'normal';source:T.BufferAttribute;version:number};
type Part={mesh:T.SkinnedMesh;material:T.MeshStandardMaterial;index:T.BufferAttribute;position:T.BufferAttribute;streams:Stream[]};
type Rig={root:T.Object3D;parts:Part[];skeleton:T.Skeleton};

// Bind joints in this rig are translations. Compose each world matrix with
// its inverse bind directly into the GPU palette, retaining float64 arithmetic
// up to the same float32 write as Skeleton.update.
class MillPalette extends T.Skeleton{
 override update(){
  const dest=this.boneMatrices;
  for(let i=0;i<this.bones.length;i++){
   const world=this.bones[i].matrixWorld.elements,bind=this.boneInverses[i].elements;
   const offset=i*16,x=bind[12],y=bind[13],z=bind[14];
   dest[offset]=world[0];dest[offset+1]=world[1];dest[offset+2]=world[2];dest[offset+3]=0;
   dest[offset+4]=world[4];dest[offset+5]=world[5];dest[offset+6]=world[6];dest[offset+7]=0;
   dest[offset+8]=world[8];dest[offset+9]=world[9];dest[offset+10]=world[10];dest[offset+11]=0;
   dest[offset+12]=world[0]*x+world[4]*y+world[8]*z+world[12];
   dest[offset+13]=world[1]*x+world[5]*y+world[9]*z+world[13];
   dest[offset+14]=world[2]*x+world[6]*y+world[10]*z+world[14];
   dest[offset+15]=1;
  }
  if(this.boneTexture)this.boneTexture.needsUpdate=true;
 }
}

// The mill uniform has one indexed draw each for exposed skin, jacket and
// trousers. Keep all other rigs, detached pieces and accessories independent.
function inspect(root:T.Object3D):Rig|undefined{
 if(!root.userData.millKit)return;
 const parts:Part[]=[];
 for(const mesh of root.children){
  if(!(mesh instanceof T.SkinnedMesh))continue;
  const geometry=mesh.geometry,index=geometry.index,position=geometry.getAttribute('position');
  const group=geometry.groups[0];
  const material=Array.isArray(mesh.material)?mesh.material[group?.materialIndex??0]:mesh.material;
  if(!index||!(position instanceof T.BufferAttribute)||!(material instanceof T.MeshStandardMaterial)||
     material.transparent||material.clippingPlanes||!mesh.bindMatrix.equals(identity)||mesh.bindMode!==T.AttachedBindMode||
     mesh.children.length||mesh.layers.mask!==1||mesh.renderOrder!==0||
     !mesh.castShadow||!mesh.receiveShadow||geometry.groups.length>1||
     (group&&(group.start!==0||group.count!==index.count))||Object.keys(geometry.morphAttributes).length||
     !Object.values(geometry.attributes).every(a=>a instanceof T.BufferAttribute)||
     !(geometry.getAttribute('skinIndex')?.array instanceof Uint16Array))return;
  const normal=geometry.getAttribute('normal');
  const streams:Stream[]=[{name:'position',source:position,version:position.version}];
  if(normal instanceof T.BufferAttribute&&normal.usage===T.DynamicDrawUsage)
   streams.push({name:'normal',source:normal,version:normal.version});
  parts.push({mesh,material,index,position,streams});
 }
 if(parts.length!==3)return;
 const skeleton=parts[0].mesh.skeleton;
 if(skeleton.bones.length*capacity>65536||parts.some(p=>p.mesh.skeleton!==skeleton))return;
 const linear=new T.Matrix4();
 if(skeleton.boneInverses.some(m=>!linear.copy(m).setPosition(0,0,0).equals(identity)))return;
 return {root,parts,skeleton};
}

function sameSurface(a:T.MeshStandardMaterial,b:T.MeshStandardMaterial){
 return a.type===b.type&&a.customProgramCacheKey()===b.customProgramCacheKey()&&a.color.equals(b.color)&&
  a.map===b.map&&a.normalMap===b.normalMap&&a.normalScale.equals(b.normalScale)&&a.bumpMap===b.bumpMap&&
  a.roughnessMap===b.roughnessMap&&a.roughness===b.roughness&&a.metalness===b.metalness&&a.side===b.side;
}

function compatible(a:Rig,b:Rig){
 return a.skeleton.bones.length===b.skeleton.bones.length&&a.parts.every(({mesh,material,index},i)=>{
  const part=b.parts[i],attributes=part.mesh.geometry.attributes,base=mesh.geometry.attributes;
  return sameSurface(material,part.material)&&index.count===part.index.count&&
   Object.keys(base).length===Object.keys(attributes).length&&Object.entries(base).every(([key,v])=>{
    const alt=attributes[key];
    return alt&&alt.count===v.count&&alt.itemSize===v.itemSize&&alt.normalized===v.normalized&&alt.array.constructor===v.array.constructor;
   });
 });
}

function shown(rig:Rig,scene:T.Scene){
 const {root,parts}=rig,avatar=root.parent;
 if(!avatar?.visible||avatar.parent!==scene||!root.visible||avatar.userData.target?.injuries?.lost||
    !avatar.scale.equals(unit)||!root.scale.equals(unit))return false;
 for(const {mesh,material,index} of parts){
  const {drawRange,groups}=mesh.geometry;
  if(!mesh.visible||!material.visible||mesh.geometry.index!==index||!mesh.scale.equals(unit)||mesh.layers.mask!==1||
     !mesh.castShadow||!mesh.receiveShadow||mesh.renderOrder!==0||mesh.children.length||
     (Array.isArray(mesh.material)?mesh.material[groups[0]?.materialIndex??0]:mesh.material)!==material||
     drawRange.start!==0||drawRange.count<index.count||groups.length&&groups[0].count!==index.count)return false;
 }
 return true;
}

type Register=(object:T.Object3D)=>()=>void;
function createPage(scene:T.Scene,sample:Rig,register:Register){
 const joints=sample.skeleton.bones.length,dummy=new T.Bone();
 const skeleton=new MillPalette(Array<T.Bone>(capacity*joints).fill(dummy),Array<T.Matrix4>(capacity*joints).fill(identity));
 const slots=Array<Rig|undefined>(capacity);
 const order=new Uint8Array(capacity),layout=new Int8Array(capacity).fill(-1);
 const group=new T.Group(),bounds=new T.Box3(),centre=new T.Vector3();
 group.name='mill-workwear';group.visible=false;
 const draws=sample.parts.map(({mesh,material,index})=>{
  const geometry=new T.BufferGeometry();
  for(const [name,attribute] of Object.entries(mesh.geometry.attributes)){
   const source=attribute as T.BufferAttribute;
   const ArrayType=source.array.constructor as new(size:number)=>T.TypedArray;
   const dest=new T.BufferAttribute(new ArrayType(source.array.length*capacity),source.itemSize,source.normalized);
   dest.setUsage(source.usage);
   dest.onUpload(()=>dest.clearUpdateRanges());
   geometry.setAttribute(name,dest);
  }
  const indices=new Uint32Array(index.count*capacity);
  const buffer=new T.BufferAttribute(new Uint32Array(indices.length),1).setUsage(T.DynamicDrawUsage);
  buffer.onUpload(()=>buffer.clearUpdateRanges());
  geometry.setIndex(buffer);
  const combined=new T.SkinnedMesh(geometry,material);
  combined.name='mill-'+group.children.length;
  // The hall's depth pass runs at -100. Draw the workers next so distant
  // floor and wall fragments behind them can fail the early depth test.
  combined.renderOrder=-80;
  combined.bind(skeleton,identity);
  combined.frustumCulled=false;combined.castShadow=combined.receiveShadow=true;
  // A fixed sort centre avoids computing a skinned bounding sphere per frame.
  combined.boundingSphere=new T.Sphere(new T.Vector3(),1);
  combined.boundingBox=bounds;
  group.add(combined);
  return {combined,indices,buffer,count:index.count,geometry};
 });
 scene.add(group);
 const unregister=register(group);
 let mask=-1;
 function set(slot:number,rig:Rig|undefined){
  slots[slot]=rig;mask=-1;
  for(let i=0;i<joints;i++){
   const j=slot*joints+i;
   skeleton.bones[j]=rig?.skeleton.bones[i]??dummy;
   skeleton.boneInverses[j]=rig?.skeleton.boneInverses[i]??identity;
  }
  if(!rig)return;
  for(let j=0;j<capacity;j++)if(layout[j]===slot)layout[j]=-1;
  layout[slot]=slot;
  for(const [i,part] of rig.parts.entries()){
   const {geometry,indices,count,buffer}=draws[i];
   for(const [key,a] of Object.entries(part.mesh.geometry.attributes)){
    const dest=geometry.getAttribute(key) as T.BufferAttribute;
    const n=a.array.length,offset=slot*n;
    dest.array.set(a.array,offset);
    if(key==='skinIndex')for(let k=offset;k<offset+n;k++)dest.array[k]+=slot*joints;
    dest.addUpdateRange(offset,n);dest.needsUpdate=true;
   }
   const shift=slot*part.position.count;
   for(let j=0;j<count;j++)indices[slot*count+j]=shift+part.index.array[j];
   buffer.array.set(indices.subarray(slot*count,(slot+1)*count),slot*count);
   buffer.addUpdateRange(slot*count,count);buffer.needsUpdate=true;
  }
 }
 // Keep draw order stable. Entering the external camera normally just
 // extends one end of the range. For gaps, reuse as many blocks as possible.
 function selectIndices(active:number){
  let size=0;
  for(let s=0;s<capacity;s++)if((active>>s)&1)order[size++]=s;
  let start=0,moves=size;
  for(let offset=0;offset<=capacity-size&&moves;offset++){
   let n=0;
   for(let j=0;j<size;j++)if(layout[offset+j]!==order[j])n++;
   if(n<moves){moves=n;start=offset;}
  }
  for(const {geometry,indices,buffer,count} of draws){
   geometry.setDrawRange(start*count,size*count);
   if(!moves)continue;
   for(let j=0;j<size;j++){
    const slot=order[j];
    if(layout[start+j]===slot)continue;
    const dest=(start+j)*count;
    buffer.array.set(indices.subarray(slot*count,(slot+1)*count),dest);
    buffer.addUpdateRange(dest,count);
   }
   buffer.needsUpdate=true;
  }
  layout.set(order.subarray(0,size),start);
 }
 function restore(){
  if(!group.visible)return;
  group.visible=false;
  for(let s=0;s<capacity;s++)if((mask>>s)&1)for(const p of slots[s]!.parts)p.mesh.visible=true;
 }
 return {
  slots,set,restore,
  draw(){
   let active=0,first:Rig|undefined;
   bounds.makeEmpty();
   for(let s=0;s<capacity;s++){
    const rig=slots[s];
    if(rig&&shown(rig,scene)){
     active|=1<<s;first??=rig;
     centre.copy(rig.root.parent!.position);centre.y+=1;
     bounds.expandByPoint(centre);
    }
   }
   if(!first||!(active&(active-1)))return;
   bounds.expandByScalar(3.5); // Same conservative envelope as createActorDetails.
   if(active!==mask)selectIndices(active);
   for(let i=0;i<draws.length;i++){
    const {combined,geometry}=draws[i];
    combined.material=first.parts[i].material;
    // Both the eyelid and its moving highlight change on short strips.
    // Copy their current values even if the actor just came back into view.
    for(let s=0;s<capacity;s++)if((active>>s)&1)for(const stream of slots[s]!.parts[i].streams){
     const {name,source}=stream;
     if(source.version===stream.version)continue;
     const dest=geometry.getAttribute(name) as T.BufferAttribute;
     const offset=source.array.length*s;
     if(source.updateRanges.length){
      for(const {start,count:n} of source.updateRanges){
       dest.array.set(source.array.subarray(start,start+n),offset+start);dest.addUpdateRange(offset+start,n);
      }
     }else{
      dest.array.set(source.array,offset);dest.addUpdateRange(offset,source.array.length);
     }
     dest.needsUpdate=true;stream.version=source.version;
    }
   }
   mask=active;group.visible=true;
   for(let s=0;s<capacity;s++)if((active>>s)&1)for(const p of slots[s]!.parts)p.mesh.visible=false;
  },
  dispose(){
   restore();unregister();group.removeFromParent();skeleton.dispose();
   for(const {geometry} of draws)geometry.dispose();
  }
 };
}

// Original bones still drive every joint. With rigid actor transforms and an
// identity bind, model * bindInverse cancels, including in the shadow pass.
// Concatenate joint palettes once and retain each actor's exact vertex data.
export function millCrowd(scene:T.Scene,register:Register){
 const pages=new Set<ReturnType<typeof createPage>>();
 return {
  register(root:T.Object3D){
   const rig=inspect(root);
   if(!rig)return;
   let page:ReturnType<typeof createPage>|undefined;
   for(const p of pages){
    const sample=p.slots.find(Boolean);
    if(sample&&p.slots.includes(undefined)&&compatible(sample,rig)){page=p;break;}
   }
   if(!page){page=createPage(scene,rig,register);pages.add(page);}
   const slot=page.slots.findIndex(r=>!r);page.set(slot,rig);
   return ()=>{
    if(!pages.has(page)||page.slots[slot]!==rig)return;
    page.restore();page.set(slot,undefined);
    if(!page.slots.some(Boolean)){page.dispose();pages.delete(page);}
   };
  },
  begin(){for(const p of pages)p.draw();},
  end(){for(const p of pages)p.restore();},
  dispose(){for(const p of pages)p.dispose();pages.clear();}
 };
}
