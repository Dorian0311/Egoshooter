import * as T from 'three';
import {foundryCasterMaterials} from './foundryCasterMaterials';

// Three's PCFSoft kernel has separable weights [1-f, 1, 1, f] / 3.
// Two bilinear depth comparisons per axis cover those four texel centres.
// The standard packed colour attachment remains available to other materials.
const filter=/* glsl */`
 #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
 uniform highp sampler2DShadow hallDepth;
 uniform float hallTexel;
 float hallShadow(vec2 size,float strength,float bias,float radius,vec4 lightSpace){
  // The directional shadow camera is orthographic. World positions have
  // homogeneous w=1 and the normal offset has w=0.
  vec3 p=lightSpace.xyz;
  p.z+=bias;
  if(any(lessThan(p.xy,vec2(0.)))||any(greaterThan(p,vec3(1.))))return 1.;
  vec2 texel=p.xy*size+.5;
  vec2 f=fract(texel),base=floor(texel)-.5;
  vec2 a=(base-(1.-f)/(2.-f))*hallTexel;
  vec2 b=(base+1.+f/(1.+f))*hallTexel;
  vec2 w=(1.+f)/3.;
  float bottom=mix(texture(hallDepth,vec3(a,p.z)),texture(hallDepth,vec3(b.x,a.y,p.z)),w.x);
  float top=mix(texture(hallDepth,vec3(a.x,b.y,p.z)),texture(hallDepth,vec3(b,p.z)),w.x);
  return mix(1.,mix(bottom,top,w.y),strength);
 }
 #endif
`;

// Specialize the installed finite-radius guard locally, without changing
// Three's shared chunks or the falloff of lights with other decay exponents.
function hallLighting(source:string){
 const point='getPointLightInfo( pointLight, geometryPosition, directLight );';
 const guard='if (any(notEqual(pointLight.color,';
 if(source.includes('vec3 pointOffset =')&&source.includes(guard)&&source.includes(point)){
  source=source.replace(guard,`if (
   #ifndef USE_CLEARCOAT
    dot(geometryNormal,pointOffset)>0. &&
   #endif
    any(notEqual(pointLight.color,`).replace(point,`
    if(pointLight.decay==2.){
     float d2=dot(pointOffset,pointOffset);
     float attenuation=1./max(d2,.01);
     if(pointLight.distance>0.){
      float relative2=d2/(pointLight.distance*pointLight.distance);
      attenuation*=pow2(saturate(1.-relative2*relative2));
     }
     directLight.direction=normalize(pointOffset);
     directLight.color=pointLight.color*attenuation;
     directLight.visible=any(notEqual(directLight.color,vec3(0.)));
    }else{
     ${point}
    }`);
 }
 // In full shadow, or on back faces, every direct-light lobe is zero.
 // Skip the GGX and Lambert evaluations only after the actual PCF result.
 const dir=source.indexOf('getDirectionalLightInfo( directionalLight, directLight );');
 const direct=source.indexOf('RE_Direct( directLight,',dir);
 if(dir<0||direct<0)return source;
 return source.slice(0,direct)+`
   #ifndef USE_CLEARCOAT
    if(dot(geometryNormal,directLight.direction)>0. && any(notEqual(directLight.color,vec3(0.))))
   #endif
   `+source.slice(direct);
}

// PMREM uses the same face and the same direction on both sides of
// the mip blend. Resolve them once, preserving Three's Y > Z > X tie rule.
function sharedCubeProjection(chunk:string){
 const start=chunk.indexOf('float getFace(');
 const end=chunk.indexOf('float filterInt =',start);
 const first='vec3 color0 = bilinearCubeUV( envMap, sampleDir, mipInt );';
 const second='bilinearCubeUV( envMap, sampleDir, mipInt + 1.0 )';
 const uv='getUV( direction, face )';
 if(start<0||end<=start||![first,second,uv].every(token=>chunk.includes(token)))return chunk;
 const projection=/* glsl */`
 vec3 millProject(vec3 d){
  vec3 a=abs(d);
  bool useY=a.y>=max(a.x,a.z);
  bool useX=a.x>a.z;
  float axis=useY?d.y:(useX?d.x:d.z);
  float face=useY?1.:(useX?0.:2.);
  vec2 p=useY?vec2(-d.x,axis>0.?-d.z:d.z):
   (useX?vec2(axis>0.?d.z:-d.z,d.y):vec2(axis>0.?-d.x:d.x,d.y));
  return vec3(.5*(p/abs(axis)+1.),face+(axis>0.?0.:3.));
 }
 vec3 millSample(sampler2D envMap,vec3 projected,float mipInt){
  float face=projected.z;
 `;
 return chunk.slice(0,start)+projection+chunk.slice(end)
  .replace(uv,'projected.xy')
  .replace(first,'vec3 projected=millProject(sampleDir); vec3 color0=millSample(envMap,projected,mipInt);')
  .replace(second,'millSample(envMap,projected,mipInt+1.0)');
}

// Cube-UV divides the minor coordinates by the absolute major axis.
// Positive normalisation factors cancel exactly in that ratio. Keep both
// world and environment rotations and all PMREM samples.
function projectDirections(source:string){
 return source
  .replace('inverseTransformDirection( normal, viewMatrix )','normal * mat3(viewMatrix)')
  .replace('normalize( mix( reflectVec, normal, roughness * roughness) )','mix( reflectVec, normal, roughness * roughness)')
  .replace('inverseTransformDirection( reflectVec, viewMatrix )','reflectVec * mat3(viewMatrix)');
}

// Bind only the hall's existing opaque receivers. The remaining actors,
// translucent materials and the air pass still sample the standard shadow map.
export function foundryShadows(scene:T.Scene,sun:T.DirectionalLight){
 const lighting=T.ShaderChunk.lights_fragment_begin;
 const lookup='getShadow( directionalShadowMap[ i ],';
 if(!lighting.includes(lookup))return;
 const customized=hallLighting(lighting.replace(lookup,'hallShadow('));
 const cube=sharedCubeProjection(T.ShaderChunk.cube_uv_reflection_fragment);
 const env=projectDirections(T.ShaderChunk.envmap_physical_pars_fragment);
 const depth={value:null as T.DepthTexture|null};
 const texel={value:1};
 const applied=new Set<T.MeshStandardMaterial>();
 const restore:(()=>void)[]=[];
 scene.traverse(object=>{
  if(!(object instanceof T.Mesh)||!object.receiveShadow||object instanceof T.SkinnedMesh)return;
  for(const material of [object.material].flat()){
   if(!(material instanceof T.MeshStandardMaterial)||material.transparent||applied.has(material))continue;
   applied.add(material);
   const original=material.onBeforeCompile,key=material.customProgramCacheKey;
   const signature=key.call(material)+'-hall-shadow';
   material.onBeforeCompile=function(shader,renderer){
    original.call(this,shader,renderer);
    shader.uniforms.hallDepth=depth;
    shader.uniforms.hallTexel=texel;
    shader.fragmentShader=filter+shader.fragmentShader.replace('#include <lights_fragment_begin>',customized);
    shader.fragmentShader=shader.fragmentShader.replace('#include <cube_uv_reflection_fragment>',cube);
    shader.fragmentShader=shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>',env);
   };
   material.customProgramCacheKey=()=>signature;
   restore.push(()=>{material.onBeforeCompile=original;material.customProgramCacheKey=key;});
  }
 });
 const casters=foundryCasterMaterials();
 casters.registerCasters(scene);
 return {
  registerCasters:casters.registerCasters,
  resize(size:number){
   const current=sun.shadow.map;
   if(depth.value&&current?.depthTexture===depth.value&&current.width===size&&current.height===size)return;
   current?.dispose();
   const target=new T.WebGLRenderTarget(size,size,{minFilter:T.NearestFilter,magFilter:T.NearestFilter});
   const texture=new T.DepthTexture(size,size,T.UnsignedIntType);
   texture.compareFunction=T.LessEqualCompare;
   texture.magFilter=texture.minFilter=T.LinearFilter;
   target.depthTexture=texture;
   depth.value=texture;
   texel.value=1/size;
   sun.shadow.map=target;
  },
  dispose(){casters.dispose();for(const undo of restore)undo();depth.value=null;},
 };
}
