import * as T from 'three';
import {batchWeaponMeshes} from './batchWeaponMeshes';

// Original prop. The edge, ground bevels, spine and recessed faces reflect
// different parts of the room even when the camera sees the blade end-on.
export function createMillKnife(){
 const group=new T.Group();group.name='mill-knife';group.userData.nonAnatomic=true;
 const handle=new T.MeshStandardMaterial({color:0x38221a,roughness:.65});
 const steel=new T.MeshStandardMaterial({color:0x818994,metalness:.8,roughness:.28});
 const brass=new T.MeshStandardMaterial({color:0xb28550,metalness:.7,roughness:.41});
 const edge=new T.MeshStandardMaterial({color:0xffffff,metalness:.87,roughness:.21,vertexColors:true,side:T.DoubleSide});
 function mesh(g:T.BufferGeometry,m:T.Material,y:number,name:string){
  const part=new T.Mesh(g,m);part.name=name;part.position.y=y;part.castShadow=part.receiveShadow=true;
  group.add(part);return part;
 }
 function oval(y:number,r:number,h:number,m:T.Material,scale=1){
  const item=mesh(new T.CylinderGeometry(r,r,h,18),m,y,'grip');
  item.scale.set(scale,1,.75);return item;
 }
 oval(.016,.017,.132,handle);
 for(let i=0;i<14;i++){
  const grip=oval(-.04+i*.0085,.018-.0014*Math.cos(i*.83),.0069,handle);
  grip.rotation.z=.17;
 }
 oval(-.049,.018,.009,steel);oval(.081,.019,.007,brass);
 oval(-.054,.015,.002,handle);oval(-.0552,.009,.0014,steel);
 oval(-.056,.004,.0012,brass);
 oval(.088,.018,.008,steel,2.1);oval(.093,.016,.005,brass,1.25);
 for(const y of [-.023,.055])mesh(new T.CylinderGeometry(.0036,.0036,.032,14),brass,y,'rivet').rotation.x=Math.PI/2;
 const pos:number[]=[],colors:number[]=[],idx:number[]=[];
 const levels=[
  [.092,-.018,.019],[.108,-.018,.019],[.113,-.020,.021],[.205,-.020,.021],
  [.23,-.020,.020],[.251,-.018,.016],[.269,-.013,.010],[.285,-.011,.001],[.30,-.009,-.0089],
 ];
 for(const s of [-1,1]){
  const start=pos.length/3;
  for(const [y,l,r] of levels){
   for(const [t,h,light] of [[0,0,1.22],[.19,.0031,.77],[.60,.0031,.69],[.64,.0024,.32],
    [.74,.0024,.41],[.79,.0031,.85],[.965,.0031,.61],[1,0,.98]]){
    const x=T.MathUtils.lerp(l,r,t);
    pos.push(x,y,s*h*Math.min(1,(r-l)*48));
    colors.push(.73*light,.81*light,.91*light);
   }
  }
  for(let i=0;i<levels.length-1;i++)for(let j=0;j<7;j++){
   const k=start+i*8+j;
   if(s>0)idx.push(k,k+1,k+8,k+8,k+1,k+9);
   else idx.push(k,k+8,k+1,k+8,k+9,k+1);
  }
 }
 const shape=new T.BufferGeometry();
 shape.setAttribute('position',new T.Float32BufferAttribute(pos,3));
 shape.setAttribute('color',new T.Float32BufferAttribute(colors,3));
 // Split the bevels. Averaging the normals across the groove made the
 // steel read as a single rounded surface when seen from the side.
 shape.setIndex(idx);
 const blade=shape.toNonIndexed();
 shape.dispose();blade.computeVertexNormals();
 mesh(blade,edge,0,'knife-blade');
 const wet={value:0};
 edge.onBeforeCompile=shader=>{
  shader.uniforms.millWet=wet;
  shader.vertexShader='varying vec3 vBlade;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n vBlade=position;');
  shader.fragmentShader='varying vec3 vBlade;uniform float millWet;\n'+shader.fragmentShader
   .replace('#include <color_fragment>',`#include <color_fragment>
    float grain=fract(sin(dot(floor(vBlade.xy*vec2(2100.,130.)),vec2(75.31,18.16)))*8922.8);
    float smear=sin(vBlade.x*622.+sin(vBlade.y*43.))*.012+sin(vBlade.x*235.)*.015;
    float scoring=.5+.5*cos(vBlade.x*1580.+sin(39.*vBlade.y));
    float runs=pow(scoring,6.)*smoothstep(.128,.185,vBlade.y);
    float blood=millWet*smoothstep(.136,.172,vBlade.y+smear+grain*.022-vBlade.x*.78+.027*runs);
    float film=clamp(.65+.26*grain-.26*runs+.13*sin(87.*vBlade.y+vBlade.x*314.),.19,1.);
    diffuseColor.rgb=mix(diffuseColor.rgb*(.76+.18*grain+.11*scoring),vec3(.14,.0018,.003)*film,blood);`)
   .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.15,blood);')
   .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\n metalnessFactor*=1.-blood;');
 };
 edge.customProgramCacheKey=()=> 'mill-knife-v2';
 batchWeaponMeshes(group);
 return {group,stain(amount:number){wet.value=amount;},dispose(){
  group.removeFromParent();group.traverse(o=>{if(o instanceof T.Mesh)o.geometry.dispose();});
  for(const m of [handle,steel,brass,edge])m.dispose();
 }};
}
