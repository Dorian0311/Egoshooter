// Append two optional index buffers to each skinned primitive. Unmodified
// glTF viewers still see the full model. No simplifier runs in the browser.
import {readFileSync} from 'node:fs';
import {MeshoptEncoder as encoder,MeshoptSimplifier as simplify} from 'meshoptimizer';

await Promise.all([encoder.ready,simplify.ready]);
const file=readFileSync(0);
const end=20+file.readUInt32LE(12);
const doc=JSON.parse(file.toString('utf8',20,end));
const data=file.subarray(end+8),chunks=[data];
let length=data.length;
function array(which){
 const a=doc.accessors[which],v=doc.bufferViews[a.bufferView];
 const Type=({5126:Float32Array,5123:Uint16Array,5125:Uint32Array})[a.componentType];
 return new Type(data.buffer,data.byteOffset+(v.byteOffset??0)+(a.byteOffset??0),a.count*(a.type==='VEC3'?3:1));
}
// Keep every oriented triangle and the exact vertex IDs used by the skin,
// morphs and injury partitions. Undo the encoder's vertex renumbering.
function reorder(input){
 const indices=Uint32Array.from(input);
 const [remap,unique]=encoder.reorderMesh(indices,true,false);
 const original=new Uint32Array(unique);
 for(let i=0;i<remap.length;i++)if(remap[i]!==0xffffffff)original[remap[i]]=i;
 for(let i=0;i<indices.length;i++)indices[i]=original[indices[i]];
 return indices;
}
function append(indices){
 const array=Uint16Array.from(indices),index=doc.bufferViews.length;
 doc.bufferViews.push({buffer:0,byteOffset:length,byteLength:array.byteLength,target:34963});
 const pad=(-array.byteLength)&3;
 chunks.push(Buffer.from(array.buffer),Buffer.alloc(pad));
 length+=array.byteLength+pad;
 return doc.accessors.push({bufferView:index,componentType:5123,count:indices.length,type:'SCALAR'})-1;
}

// Very small disconnected rivets and net strands have no edge collapses
// across their UV seams. Cull these by projected area before simplification.
function trim(indices,p,limit){
 const links=new Uint32Array(p.length/3).map((_,i)=>i);
 function root(i){
  while(links[i]!==i){links[i]=links[links[i]];i=links[i];}
  return i;
 }
 const area=new Float64Array(links.length);
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i],b=indices[i+1],c=indices[i+2];
  const lead=root(a);
  links[root(b)]=links[root(c)]=lead;
  const x=p[b*3]-p[a*3],y=p[b*3+1]-p[a*3+1],z=p[b*3+2]-p[a*3+2];
  const u=p[c*3]-p[a*3],v=p[c*3+1]-p[a*3+1],w=p[c*3+2]-p[a*3+2];
  area[a]+=.5*Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u);
 }
 const total=new Float64Array(links.length);
 for(let i=0;i<links.length;i++)total[root(i)]+=area[i];
 return indices.filter(i=>total[root(i)]>=limit);
}

for(const mesh of doc.meshes)for(const primitive of mesh.primitives){
 const name=doc.materials[primitive.material].name;
 if(name==='Insignia')continue;
 const indices=Uint32Array.from(array(primitive.indices)),pos=array(primitive.attributes.POSITION);
 if(pos.length/3>65535)throw Error('Field index exceeds uint16');
 const face=name==='Skin',kit=name==='Field finish',eye=name==='Eyes';
 const levels=[];
 for(const far of [false,true]){
  const ratio=face?(far?.055:.18):eye?(far?.08:.2):(far?.13:.36);
  const selected=kit?trim(indices,pos,far?.00145:.00031):indices;
  const target=3*Math.floor(Math.min(selected.length,indices.length*ratio)/3);
  const tolerance=(far?.009:.0035)/simplify.getScale(pos,3);
  const [reduced]=simplify.simplify(selected,pos,3,target,tolerance);
  if(!reduced.length||reduced.length%3)throw Error('Empty distance mesh '+name);
  levels.push(append(reorder(reduced)));
 }
 array(primitive.indices).set(reorder(indices));
 primitive.extras={...primitive.extras,fieldIndices:levels};
}
doc.buffers[0].byteLength=length;
const json=Buffer.from(JSON.stringify(doc)),padding=(-json.length)&3;
const header=Buffer.from(file.subarray(0,20)),binHeader=Buffer.from(file.subarray(end,end+8));
header.writeUInt32LE(28+json.length+padding+length,8);
header.writeUInt32LE(json.length+padding,12);
binHeader.writeUInt32LE(length,0);
process.stdout.write(Buffer.concat([header,json,Buffer.alloc(padding,32),binHeader,...chunks]));
