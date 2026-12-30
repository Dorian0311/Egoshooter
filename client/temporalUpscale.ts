import * as T from 'three';
import {Pass, FullScreenQuad} from 'three/examples/jsm/postprocessing/Pass.js';
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js';

const vertexShader=/* glsl */`
 varying vec2 vUv;
 void main(){vUv=uv; gl_Position=vec4(position.xy,0.,1.);}
`;

// One of the four subpixels is measured directly each frame. Reproject the
// remaining samples, rejecting newly exposed surfaces by camera-space depth.
// A local colour box prevents the background sticking to animated silhouettes.
const reconstruction=/* glsl */`
 varying vec2 vUv;
 uniform sampler2D hdr, depthInput, previous;
 uniform mat4 toPrevious;
 uniform vec2 jitter, nearFar;
 uniform bool reuse;
 void main(){
  vec2 uv=vUv+jitter;
  vec3 now=texture2D(hdr,uv).rgb;
  float depth=texture2D(depthInput,uv).r*2.-1.;
  float distanceToEye=nearFar.y/(depth+nearFar.x);
  gl_FragColor=vec4(now,distanceToEye);
  if(!reuse)return;
  vec4 prevClip=toPrevious*vec4(vUv*2.-1.,depth,1.);
  vec2 prevUv=.5+.5*prevClip.xy/prevClip.w;
  if(prevClip.w<=0.||any(lessThanEqual(prevUv,vec2(0.)))||any(greaterThanEqual(prevUv,vec2(1.))))return;
  vec4 prior=texture2D(previous,prevUv);
  float expected=prevClip.w*distanceToEye;
  float diff=abs(expected-prior.a)/max(expected,.25);
  if(diff>.035)return;
  vec2 delta=1./vec2(textureSize(hdr,0));
  vec3 n=texture2D(hdr,uv+vec2(0.,delta.y)).rgb;
  vec3 s=texture2D(hdr,uv-vec2(0.,delta.y)).rgb;
  vec3 w=texture2D(hdr,uv-vec2(delta.x,0.)).rgb;
  vec3 e=texture2D(hdr,uv+vec2(delta.x,0.)).rgb;
  vec3 dark=min(now,min(min(n,s),min(w,e)));
  vec3 light=max(now,max(max(n,s),max(w,e)));
  vec3 clipped=clamp(prior.rgb,dark,light);
  vec2 subpixel=abs(fract(uv/delta)-.5);
  float exact=1.-step(.25,max(subpixel.x,subpixel.y));
  // Tighten the history when a moving surface or muzzle flash changes colour.
  vec3 error=abs(now-clipped)/(.045+light);
  float change=smoothstep(.22,.88,max(error.x,max(error.y,error.z)));
  float history=mix(.92,.24,exact)*(1.-smoothstep(.006,.035,diff))*(1.-change);
  // Recover texture contrast lost to resampling without ringing at hard edges.
  vec3 sharpened=clamp(now+.24*(now-.25*(n+s+w+e)),dark,light);
  gl_FragColor.rgb=mix(sharpened,clipped,history);
 }
`;

const offsets=[[.25,.25],[-.25,-.25],[-.25,.25],[.25,-.25]] as const;

/** Stable clip-to-clip transform excludes raster jitter and handles FOV changes. */
export function temporalTransform(destination:T.Matrix4,previous:T.Matrix4,camera:T.PerspectiveCamera){
 return destination.multiplyMatrices(previous,camera.matrixWorld).multiply(camera.projectionMatrixInverse);
}

export class TemporalUpscale extends Pass {
 private readonly history=[0,1].map(i=>{
  const target=new T.WebGLRenderTarget(1,1,{depthBuffer:false,type:T.HalfFloatType});
  target.texture.name='history-'+i;return target;
 });
 private readonly uniforms={
  hdr:{value:null as T.Texture|null},depthInput:{value:null as T.Texture|null},
  previous:{value:null as T.Texture|null},reuse:{value:false},
  toPrevious:{value:new T.Matrix4()},jitter:{value:new T.Vector2()},nearFar:{value:new T.Vector2()},
 };
 private readonly material=new T.ShaderMaterial({
  uniforms:this.uniforms,vertexShader,fragmentShader:reconstruction,blending:T.NoBlending,
  depthTest:false,depthWrite:false,toneMapped:false,
 });
 private readonly quad=new FullScreenQuad(this.material);
 private readonly oldProjection=new T.Matrix4();
 private readonly oldInverse=new T.Matrix4();
 private readonly previousClip=new T.Matrix4();
 private readonly previousPosition=new T.Vector3();
 private readonly previousRotation=new T.Quaternion();
 private readonly clearColor=new T.Color();
 private readonly result={value:null as T.Texture|null};
 private valid=false;
 private frame=0;
 private camera?:T.PerspectiveCamera;

 constructor(){super();this.needsSwap=false;}

 override setSize(width:number,height:number){
  for(const image of this.history)image.setSize(this.enabled?width*2:1,this.enabled?height*2:1);
  this.reset();
 }
 reset(){this.valid=false;this.frame=0;}

 begin(camera:T.PerspectiveCamera,world:T.WebGLRenderTarget,elapsed:number){
  this.camera=camera;
  const u=this.uniforms;
  this.oldProjection.copy(camera.projectionMatrix);
  this.oldInverse.copy(camera.projectionMatrixInverse);
  u.nearFar.value.set(this.oldProjection.elements[10],this.oldProjection.elements[14]);
  u.reuse.value=this.valid&&!!world.depthTexture&&elapsed<.16&&
   camera.position.distanceToSquared(this.previousPosition)<1.5**2&&
   Math.abs(camera.quaternion.dot(this.previousRotation))>.965;
  temporalTransform(u.toPrevious.value,this.previousClip,camera);
  const [x,y]=offsets[this.frame%4];
  u.jitter.value.set(world.depthTexture?x/world.width:0,world.depthTexture?y/world.height:0);
  camera.projectionMatrix.elements[8]-=2*u.jitter.value.x;
  camera.projectionMatrix.elements[9]-=2*u.jitter.value.y;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
 }
 end(){
  if(!this.camera)return;
  this.camera.projectionMatrix.copy(this.oldProjection);
  this.camera.projectionMatrixInverse.copy(this.oldInverse);
  this.camera=undefined;
 }

 override render(renderer:T.WebGLRenderer,_write:T.WebGLRenderTarget,read:T.WebGLRenderTarget){
  if(!this.camera)return;
  const target=this.history[this.frame%2],u=this.uniforms;
  u.hdr.value=read.texture;u.depthInput.value=read.depthTexture;
  u.previous.value=this.history[1-this.frame%2].texture;
  const autoClear=renderer.autoClear,alpha=renderer.getClearAlpha();
  renderer.getClearColor(this.clearColor);
  try{
   renderer.autoClear=false;
   renderer.setRenderTarget(target);this.quad.render(renderer);
   this.result.value=target.texture;
   this.previousClip.multiplyMatrices(this.oldProjection,this.camera.matrixWorldInverse);
   this.previousPosition.copy(this.camera.position);this.previousRotation.copy(this.camera.quaternion);
   this.valid=!!read.depthTexture;this.frame++;
   // Reuse the low-resolution buffer as a separate unjittered weapon layer.
   // Reloads, camera bob and the muzzle never enter the world history.
   renderer.setRenderTarget(read);
   renderer.setClearColor(0,0);renderer.clear(true,false,false);
  }finally{renderer.setClearColor(this.clearColor,alpha);renderer.autoClear=autoClear;}
 }

 output(){
  const pass=new ShaderPass({
   uniforms:{tDiffuse:{value:null},worldHdr:{value:null}},vertexShader,
   fragmentShader:/* glsl */`
    varying vec2 vUv;
    uniform sampler2D tDiffuse,worldHdr;
    void main(){
     vec4 weapon=texture2D(tDiffuse,vUv);
     vec3 world=texture2D(worldHdr,vUv).rgb;
     gl_FragColor=vec4(world*(1.-clamp(weapon.a,0.,1.))+weapon.rgb,1.);
     #include <tonemapping_fragment>
     #include <colorspace_fragment>
    }`,
  });
  pass.material.uniforms.worldHdr=this.result;
  pass.material.depthTest=pass.material.depthWrite=pass.needsSwap=false;
  pass.material.blending=T.NoBlending;
  return pass;
 }
 override dispose(){
  this.material.dispose();this.quad.dispose();
  for(const image of this.history)image.dispose();
 }
}
