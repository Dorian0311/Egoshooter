import * as T from 'three';

// A leading drop and two lighter satellites use the same instance and
// contact test. The wake separates in velocity space and disappears on
// landing. Weld the azimuth seam to keep highlights off the triangle edges.
export function spraySurface(count:number){
 const geometry=new T.BufferGeometry(),p:number[]=[],lobe:number[]=[],triangles:number[]=[];
 function bead(id:number,sides:number,rings:number){
  const first=lobe.length;
  for(let i=0;i<=rings;i++){
   const angle=Math.PI*i/rings,z=-Math.cos(angle),width=Math.sin(angle);
   const taper=id?1+.13*z:.94+.27*z-.09*Math.sin(z*4.4+.9);
   for(let j=0;j<(i===0||i===rings?1:sides);j++){
    const a=2*Math.PI*j/sides,r=.009*width*taper;
    p.push(r*Math.cos(a)+.00068*width*width,r*Math.sin(a),z*.009);lobe.push(id);
   }
  }
  const last=lobe.length-1;
  for(let j=0;j<sides;j++){
   const k=(j+1)%sides;
   triangles.push(first,first+1+k,first+1+j);
   for(let i=1;i<rings-1;i++){
    const at=first+1+(i-1)*sides,a=at+j,b=at+k;
    triangles.push(a,b,a+sides,b,b+sides,a+sides);
   }
   triangles.push(last-sides+j,last-sides+k,last);
  }
 }
 bead(0,10,9);bead(1,6,4);bead(2,5,4);
 const flight=new T.InstancedBufferAttribute(new Float32Array(count*3),3).setUsage(T.DynamicDrawUsage);
 geometry.setAttribute('position',new T.Float32BufferAttribute(p,3));
 geometry.setAttribute('lobe',new T.Float32BufferAttribute(lobe,1));
 geometry.setAttribute('flight',flight);geometry.setIndex(triangles);geometry.computeVertexNormals();
 return {geometry,flight};
}

export function shadeSpray(shader:Parameters<T.Material['onBeforeCompile']>[0]){
 shader.vertexShader='attribute float lobe; attribute vec3 flight; varying float wetFilm;\n'+shader.vertexShader.replace(
  '#include <begin_vertex>',`#include <begin_vertex>
   float age=max(0.,flight.x);
   float mass=flight.y;
   float scatter=flight.z;
   wetFilm=mass;
   if(lobe>.5){
    float lag=clamp((age-.004*lobe)*9.,0.,1.);
    float pinch=smoothstep(.0,.68,lag);
    float fade=smoothstep(.17,.55,mass)*(1.-smoothstep(.15,.43,age))*step(0.,flight.x);
    float angle=scatter*lobe+2.7*lobe;
    float size=(lobe<1.5?.295:.168)+.072*sin(angle);
    float drift=(.1+lobe*.54)*lag+(.39+.23*lobe)*pinch;
    transformed*=fade*size;
    transformed.z*=1.-.39*pinch;
    transformed.xy+=vec2(cos(angle),sin(angle))*(.009*drift);
    transformed.z-=.009*(.68+lag*(.93+lobe*.79+sin(angle)*.34));
    wetFilm*=size;
   }else if(flight.x>=0.){
    float wobble=sin(scatter+age*73.)*exp(-age*9.);
    transformed.xy*=vec2(.68+.09*wobble,.68-.09*wobble);
    transformed.z*=.77+.08*wobble;
   }`);
 shader.fragmentShader='varying float wetFilm;\n'+shader.fragmentShader
  .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
   // Thinner edges let the warm transmitted colour show through.
   float film=smoothstep(.03,.93,wetFilm*max(0.,dot(normal,normalize(vViewPosition))));
   material.diffuseColor*=mix(vec3(1.38,.67,.55),vec3(.69,.46,.74),film);
   material.specularColor*=vec3(.48,.33,.32);`);
}
