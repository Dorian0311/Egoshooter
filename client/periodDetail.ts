import * as T from 'three';

// The leather on the GLB and the atlas body uses the same bind-space
// grain. The stitches follow the metacarpals rather than sliding in screen space.
function gloveFinish(shader:Parameters<T.Material['onBeforeCompile']>[0]){
 shader.vertexShader='varying vec3 hidePoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
  vec3 fromWrist=vec3(abs(position.x),position.yz)-vec3(.49715,1.10126,-.2106);
  hidePoint=vec3(dot(fromWrist,vec3(-.62357,.36779,-.68985)),
   dot(fromWrist,vec3(.5067,-.4819,-.7149)),dot(fromWrist,vec3(-.59536,-.79531,.11415)));
 `);
 shader.fragmentShader='varying vec3 hidePoint;\n'+shader.fragmentShader
  .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
   if(dot(hidePoint,hidePoint)<.065 && hidePoint.y>-.064){
    vec2 leatherUv=vec2(hidePoint.x+.5*hidePoint.z,hidePoint.y-.38*hidePoint.z);
    float grain=texture2D(periodSurface,leatherUv*2.7).a-.5;
    float along=hidePoint.y;
    float knuckle=1.-smoothstep(.002,.016,abs(along-.11+.18*hidePoint.x));
    float spacing=.013+.063*clamp(along,.02,.1);
    float track=abs(fract(hidePoint.x/spacing+.5)-.5)*spacing;
    float aa=max(.00025,fwidth(track));
    float panels=smoothstep(.031,.047,along)*(1.-smoothstep(.092,.106,along))
       *(1.-smoothstep(.021,.028,abs(hidePoint.x)))*smoothstep(.001,.009,abs(hidePoint.z));
    float thread=(1.-smoothstep(.00045,.00045+aa,track))*panels;
    float seam=(1.-smoothstep(.0013,.0013+aa,track))*panels;
    float stitch=smoothstep(-.45,.2,cos(1450.*along))*(1.-smoothstep(.0004,.002,aa));
    vec3 hide=vec3(.071,.040,.026)*(.94+.31*knuckle+.72*grain-.34*seam+.86*thread*stitch);
    diffuseColor.rgb=mix(hide,diffuseColor.rgb,.16);
    roughnessFactor=clamp(.65-.11*knuckle-.25*grain+.08*thread,.38,.84);
   }
  `);
}

// Both channels are linear height data, independent of the uniform colour.
// The small-scale normal follows deformed triangles and their existing UVs.
export function periodDetail(material:T.MeshStandardMaterial,texture:T.Texture,skin:boolean){
 const hands=skin&&material.name!=='Skin'||material.name==='Field finish';
 const uv=material.map?'vMapUv':'periodUv';
 const before=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.customProgramCacheKey=()=>key+(skin?'-period-skin-1':'-period-cloth-1')+(hands?'-glove':'');
 material.onBeforeCompile=function(shader,renderer){
  before.call(this,shader,renderer);
  if(uv==='periodUv'){
   shader.vertexShader='varying vec2 periodUv;\n'+shader.vertexShader
    .replace('#include <uv_vertex>','#include <uv_vertex>\nperiodUv=uv;');
   shader.fragmentShader='varying vec2 periodUv;\n'+shader.fragmentShader;
  }
  shader.uniforms.periodSurface={value:texture};
  if(hands)gloveFinish(shader);
  shader.fragmentShader='uniform sampler2D periodSurface;\n'+shader.fragmentShader
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
    float periodHeight=texture2D(periodSurface,${uv} * ${skin?'1.0':'1.65'}).${skin?'a':'r'} - .502;
    diffuseColor.rgb*=1.0 + periodHeight * ${skin?'.14':'.29'};
    roughnessFactor=clamp(roughnessFactor + periodHeight * ${skin?'-.13':'.19'},.06,1.);
   `)
   .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
    {
     vec3 surfaceDx=dFdx(-vViewPosition),surfaceDy=dFdy(-vViewPosition);
     vec3 axisU=cross(surfaceDy,normal),axisV=cross(normal,surfaceDx);
     float areaUV=dot(surfaceDx,axisU);
     vec3 slopeUV=axisU*dFdx(periodHeight)+axisV*dFdy(periodHeight);
     normal=normalize(normal-sign(areaUV)*slopeUV*${skin?'.000065':'.00019'}/max(abs(areaUV),1.e-10));
    }
   `);
 };
 material.needsUpdate=true;
}

// The GLB template is also used in the mill. Share its original maps and
// skinning hooks, but keep the historical finish local to these instances.
const finishes=new WeakMap<T.MeshStandardMaterial,{material:T.MeshStandardMaterial;users:number}>();
export function dressFieldRig(root:T.Group,texture:T.Texture){
 const used:T.MeshStandardMaterial[]=[];
 root.traverse(mesh=>{
  if(!(mesh instanceof T.SkinnedMesh)||!(mesh.material instanceof T.MeshStandardMaterial))return;
  const source=mesh.material;
  if(!['Skin','blouse','breeches','Field finish'].includes(source.name))return;
  let entry=finishes.get(source);
  if(!entry){
   const material=source.clone();
   material.onBeforeCompile=source.onBeforeCompile;
   material.customProgramCacheKey=source.customProgramCacheKey;
   periodDetail(material,texture,source.name==='Skin');
   entry={material,users:0};finishes.set(source,entry);
  }
  entry.users++;used.push(source);mesh.material=entry.material;
 });
 return ()=>{
  for(const source of used){
   const entry=finishes.get(source);
   if(entry&&--entry.users===0){entry.material.dispose();finishes.delete(source);}
  }
  used.length=0;
 };
}
