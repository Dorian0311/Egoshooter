import * as T from 'three';

const fitted=new WeakSet<T.BufferGeometry>();

// Both face meshes use the same jaw in bind space. Extend the existing
// skin primitive so a close shot, a blink, the crowd draw and a detached
// head all see the same mouth. Coordinates below are in millimetres.
export function fitMouth(geometry:T.BufferGeometry,joints:readonly {name:string}[],field=false){
 if(fitted.has(geometry)||!geometry.index)return;
 const head=joints.findIndex(b=>b.name==='head'),jaw=joints.findIndex(b=>b.name==='jaw');
 if(head<0||jaw<0)return;
 const groups=geometry.groups,last=groups[groups.length-1];
 if(last&&last.start+last.count!==geometry.index.count)return;
 const pos:number[]=[],tint:number[]=[],uv:number[]=[],portrait:number[]=[],ids:number[]=[],weights:number[]=[],triangles:number[]=[];
 const shade=new T.Color(),origin=field?-152.6:-154.2;
 function vertex(x:number,y:number,z:number,lower:number,rgb:number,light:number){
  pos.push(x*.001,y*.001,z*.001);
  shade.setHex(rgb).multiplyScalar(light);
  tint.push(shade.r,shade.g,shade.b);
  // A reserved coordinate bypasses exterior skin pigment and beard.
  uv.push(field?-.3+x*.0005:.45+x*.0006,.4+(y-1590)*.0004);
  portrait.push(2,0,0);
  ids.push(head,jaw,0,0);weights.push(1-lower,lower,0,0);
 }
 function quad(a:number,b:number,c:number,d:number,reverse=false){
  if(reverse)triangles.push(a,b,c,b,d,c);
  else triangles.push(a,c,b,b,c,d);
 }
 function patch(w:number,h:number,point:(u:number,v:number)=>void){
  const first=pos.length/3;
  for(let j=0;j<=h;j++)for(let i=0;i<=w;i++){
   point(i*2/w-1,j/h);
   const k=first+j*(w+1)+i;
   if(i<w&&j<h)quad(k,k+1,k+w+1,k+w+2);
  }
 }
 // Recessed palate and the soft inner walls. The lower edge follows
 // the mandible while the upper edge stays anchored to the cranium.
 patch(14,6,(u,v)=>{
  vertex(35*u,1576+34*v,-112-23*u*u-7*(2*v-1)**2,1-v,0x310f16,.31+.36*u*u);
 });
 // Tongue dorsum, central furrow and rounded tip. The tip lags the
 // rotation slightly, leaving a dark space behind the upper incisors.
 patch(12,5,(u,v)=>{
  const ridge=Math.sin(Math.PI*v),side=1-u*u;
  vertex(u*(21+5*v),1580+side*(9.6*ridge-.82*Math.exp(-32*u*u))+v*2,
   -129-10*ridge-2*v+9*u*u,.92-.17*v,0x87333a,.26+.35*ridge);
 });
 for(const upper of [true,false]){
  const dir=upper?1:-1,lower=upper?0:1,depth=origin+(upper?0:2.1);
  // Curved gum line. The front teeth and canines have different
  // widths, inclination and incisal edges, with no gaps into the skull.
  patch(18,3,(u,v)=>{
   const a=u*1.12;
   vertex(32*Math.sin(a),1592.1+dir*(5.6+(upper?v:1-v)*9),depth+2.7+32*(1-Math.cos(a)),
    lower,0x783438,.47-.12*u*u);
  });
  const widths=upper?[8.25,6.65,7.15,6.35]:[5.65,6.1,6.8,6.4];
  for(const sign of [-1,1]){
   let along=.05;
   for(const [number,width] of widths.entries()){
    const arc=(along+width*.5)*sign;
    const seed=number*4.68+sign*.94;
    const base=1592.25+dir*(.27+.29*Math.sin(seed)+(number===2?-.69:0));
    const length=(upper?9.8:8.6)-.48*number;
    const gain=(upper?.56:.4)*(1-number*.105),sides=10;
    const first=pos.length/3;
    const rings=[[0,.68,.21,.56],[.6,.93,.58,1],[length*.48,1,1,.93],[length,.79,.78,.37]];
    for(const [k,[height,span,thickness,value]] of rings.entries())for(let j=0;j<sides;j++){
     const phase=j*2*Math.PI/sides;
     const x=Math.cos(phase),z=Math.sin(phase);
     const angle=(arc+width*.495*span*Math.sign(x)*Math.pow(Math.abs(x),.72))/32;
     const lean=.18*height*Math.sin(seed)*.19;
     const r=32-2.15*(1+thickness*z)-.42*Math.cos(seed)-lean;
     vertex(r*Math.sin(angle),base+dir*(height+.17*x+.13*z),depth+32-r*Math.cos(angle),
      lower,0xcac0a6,gain*value*(1-.23*x*x));
     if(k){
      const a=first+(k-1)*sides+j,b=first+(k-1)*sides+(j+1)%sides;
      quad(a,b,a+sides,b+sides,!upper);
     }
    }
    for(let i=1;i<sides-1;i++){
     if(upper)triangles.push(first,first+i,first+i+1);
     else triangles.push(first,first+i+1,first+i);
    }
    along+=width+.11;
   }
  }
 }

 const surface=new T.BufferGeometry();
 surface.setAttribute('position',new T.Float32BufferAttribute(pos,3));
 surface.setIndex(triangles);surface.computeVertexNormals();
 const added:Record<string,ArrayLike<number>>={position:pos,normal:surface.attributes.normal.array,
  uv,color:tint,skinIndex:ids,skinWeight:weights,portrait};
 const before=geometry.attributes.position.count,count=pos.length/3;
 function append(attr:T.BufferAttribute|T.InterleavedBufferAttribute,values?:ArrayLike<number>){
  const ArrayType=attr.array.constructor as new(size:number)=>T.TypedArray;
  const array=new ArrayType((before+count)*attr.itemSize);
  array.set(attr.array);
  if(values)array.set(values,attr.array.length);
  return new T.BufferAttribute(array,attr.itemSize,attr.normalized);
 }
 for(const [key,attr] of Object.entries(geometry.attributes))geometry.setAttribute(key,append(attr,added[key]));
 // Relative blink offsets are exactly zero for the new vertices.
 for(const targets of Object.values(geometry.morphAttributes)){
  if(targets)for(let i=0;i<targets.length;i++)targets[i]=append(targets[i]);
 }
 const index=before+count<=65535?new Uint16Array(geometry.index.count+triangles.length):new Uint32Array(geometry.index.count+triangles.length);
 index.set(geometry.index.array);
 for(let i=0;i<triangles.length;i++)index[geometry.index.count+i]=before+triangles[i];
 geometry.setIndex(new T.BufferAttribute(index,1));
 if(last)last.count+=triangles.length;
 surface.dispose();fitted.add(geometry);
}
