import * as T from 'three';
import {FullScreenQuad} from 'three/examples/jsm/postprocessing/Pass.js';

// Draw opaque geometry in front of the walls and floor it conceals. Explicit
// layer ordering and ties (coplanar panels, decals) follow the renderer.
type Draw={groupOrder:number;renderOrder:number;z:number;id:number;material:{id:number}};
export function frontToBack(a:Draw,b:Draw){
 return a.groupOrder-b.groupOrder||a.renderOrder-b.renderOrder||a.z-b.z||a.material.id-b.material.id||a.id-b.id;
}

// Smooth, tileable density field. Hardware trilinear filtering keeps the
// sampling cost independent of the number of particle systems in the hall.
function smokeDensity(){
 const n=32,data=new Uint8Array(n*n*n);
 let seed=87357;
 for(let i=0;i<data.length;i++){
  seed=Math.imul(seed,1664525)+1013904223>>>0;
  data[i]=seed>>>24;
 }
 const noise=new T.Data3DTexture(data,n,n,n);
 noise.format=T.RedFormat;noise.minFilter=noise.magFilter=T.LinearFilter;
 noise.wrapS=noise.wrapT=noise.wrapR=T.RepeatWrapping;
 noise.needsUpdate=true;
 return noise;
}

const scattering=/* glsl */`
 #include <packing>
 varying vec2 vUv;
 uniform sampler2D worldDepth,lightDepth;
 uniform highp sampler3D density;
 uniform mat4 inverseViewProjection,lightMatrix;
 uniform vec3 eye,lightDirection,daylight;
 uniform vec2 footprint;
 uniform float seconds;
 void main(){
  // Keep the low-resolution shaft behind thin foreground silhouettes.
  vec2 diagonal=vec2(footprint.x,-footprint.y);
  float depth=min(texture2D(worldDepth,vUv).r,min(
   min(texture2D(worldDepth,vUv+footprint).r,texture2D(worldDepth,vUv-footprint).r),
   min(texture2D(worldDepth,vUv+diagonal).r,texture2D(worldDepth,vUv-diagonal).r)));
  vec4 hit=inverseViewProjection*vec4(vUv*2.-1.,depth*2.-1.,1.);
  vec3 ray=hit.xyz/hit.w-eye;
  float reach=min(length(ray),43.);
  vec3 dir=normalize(ray);
  // Stop before the first visible surface. The light is orthographic,
  // so its texture coordinates increase linearly along the entire ray.
  const int count=20;
  float ds=reach/float(count);
  vec3 stride=dir*ds;
  float shift=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec3 sampleAt=eye+stride*shift;
  vec3 projected=(lightMatrix*vec4(sampleAt,1.)).xyz;
  vec3 stepLight=(lightMatrix*vec4(stride,0.)).xyz;
  float sun=0.,hot=0.;
  vec3 wind=seconds*vec3(.012,-.015,.004);
  for(int i=0;i<count;i++){
   float inside=(1.-smoothstep(9.,11.4,sampleAt.y))*(1.-smoothstep(11.9,14.4,abs(sampleAt.z)));
   // Keep the jittered sequence intact, including rays entering through a
   // doorway. Only a strictly zero contribution can bypass the lookups.
   if(inside>0.){
    float edge=max(abs(projected.x-.5),abs(projected.y-.5));
    float lit=0.;
    if(edge<.498){
     // Both inputs are single-level textures. Explicit LOD also avoids
     // implicit derivatives across divergent fragments.
     float shadow=unpackRGBAToDepth(textureLod(lightDepth,projected.xy,0.));
     lit=step(projected.z-.00004,shadow)*(1.-smoothstep(.41,.498,edge));
    }
    // The ellipsoids have disjoint support on X: radius 1/.42 at the
    // ladle and 1/.27 around each furnace. Bounds round outwards.
    float x=abs(sampleAt.x),heat=0.;
    if(x<2.39||x>31.29){
     vec3 offset=x<2.39?(sampleAt-vec3(0.,3.7,0.))*vec3(.42,.52,.52)
                       :vec3((x-35.)*.27,(sampleAt.y-2.6)*.31,sampleAt.z*.125);
     heat=max(0.,1.-dot(offset,offset));
    }
    if(lit+heat>0.){
     float field=textureLod(density,sampleAt*vec3(.027,.051,.035)+wind,0.).r;
     float haze=.33+1.85*field*field;
     float height=smoothstep(.15,6.,sampleAt.y);
     float distanceFade=1.-float(i)*ds*.017;
     float amount=ds*haze*inside*distanceFade;
     sun+=lit*amount*(.42+.85*height);
     hot+=amount*heat;
    }
   }
   sampleAt+=stride;projected+=stepLight;
  }
  float forward=max(0.,dot(dir,lightDirection));
  vec3 light=sun*daylight*(.0028+.009*forward*forward)+hot*vec3(.057,.014,.0021);
  gl_FragColor=vec4(light,1.);
 }
`;

// One low-resolution ray integral, composited during the existing occlusion
// blend. The weapon pass runs later and cannot acquire a halo from the fog.
export class FoundryAir{
 private readonly air=new T.WebGLRenderTarget(1,1,{depthBuffer:false,type:T.HalfFloatType});
 private readonly noise=smokeDensity();
 private readonly layer={value:null as T.Texture|null};
 private readonly active={value:false};
 private readonly uniforms={
  worldDepth:{value:null as T.Texture|null},lightDepth:{value:null as T.Texture|null},
  density:{value:this.noise},seconds:{value:0},
  footprint:{value:new T.Vector2()},
  inverseViewProjection:{value:new T.Matrix4()},lightMatrix:{value:new T.Matrix4()},
  eye:{value:new T.Vector3()},lightDirection:{value:new T.Vector3()},daylight:{value:new T.Color()},
 };
 private readonly material=new T.ShaderMaterial({
  uniforms:this.uniforms,vertexShader:'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader:scattering,blending:T.NoBlending,toneMapped:false,depthTest:false,depthWrite:false,
 });
 private readonly quad=new FullScreenQuad(this.material);
 constructor(composite:T.ShaderMaterial){
  this.layer.value=this.air.texture;
  composite.uniforms.airLight=this.layer;composite.uniforms.useAir=this.active;
  // Source RGB is scattered light, source alpha multiplies the world by
  // occlusion. Preserve destination alpha for the separate weapon layer.
  composite.blendSrc=T.OneFactor;composite.blendDst=T.SrcAlphaFactor;
  composite.blendSrcAlpha=T.ZeroFactor;composite.blendDstAlpha=T.OneFactor;
  composite.fragmentShader=/* glsl */`
   uniform sampler2D tDiffuse,airLight;
   uniform bool useAir;
   varying vec2 vUv;
   void main(){
    float visibility=texture2D(tDiffuse,vUv).r;
    gl_FragColor=vec4(useAir?texture2D(airLight,vUv).rgb:vec3(0.),visibility);
   }`;
 }
 render(renderer:T.WebGLRenderer,camera:T.PerspectiveCamera,sun:T.DirectionalLight,world:T.WebGLRenderTarget,seconds:number){
  const u=this.uniforms;
  this.active.value=false;
  if(!world.depthTexture||!sun.shadow.map||renderer.xr.isPresenting)return;
  const scale=Math.min(1/4,640/Math.max(world.width,world.height));
  this.air.setSize(Math.ceil(world.width*scale),Math.ceil(world.height*scale));
  u.footprint.value.set(.38/this.air.width,.38/this.air.height);
  u.worldDepth.value=world.depthTexture;
  u.lightDepth.value=sun.shadow.map.texture;
  u.lightMatrix.value.copy(sun.shadow.matrix);
  u.inverseViewProjection.value.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse);
  u.eye.value.setFromMatrixPosition(camera.matrixWorld);
  u.daylight.value.copy(sun.color).multiplyScalar(sun.intensity);
  u.lightDirection.value.subVectors(sun.position,sun.target.position).normalize();
  u.seconds.value=seconds;
  const previous=renderer.getRenderTarget(),clear=renderer.autoClear;
  try{
   renderer.autoClear=false;
   renderer.setRenderTarget(this.air);
   this.quad.render(renderer);
   this.active.value=true;
  }finally{renderer.setRenderTarget(previous);renderer.autoClear=clear;}
 }
 dispose(){this.air.dispose();this.noise.dispose();this.material.dispose();this.quad.dispose();}
}
