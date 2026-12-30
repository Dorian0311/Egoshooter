import * as T from 'three';
import {Pass,FullScreenQuad} from 'three/examples/jsm/postprocessing/Pass.js';
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js';

const vertexShader=/* glsl */`
 varying vec2 vUv;
 void main(){
  vUv=uv;
  gl_Position=vec4(position.xy,0.,1.);
 }
`;

// A soft luminance threshold lets sub-pixel sparks enter the lens gradually.
// The four bilinear taps cover the whole 4x4 source footprint at the first level.
const downsample=/* glsl */`
 varying vec2 vUv;
 uniform sampler2D source;
 uniform vec2 pitch;
 uniform float threshold;
 vec3 sampleLight(vec2 uv){
  vec3 light=texture2D(source,uv).rgb;
  if(threshold<=0.)return light;
  float luminance=dot(light,vec3(.2126,.7152,.0722));
  float knee=smoothstep(threshold*.76,threshold*1.24,luminance);
  return light*knee;
 }
 void main(){
  vec3 sum=sampleLight(vUv+pitch)+sampleLight(vUv-pitch);
  sum+=sampleLight(vUv+vec2(pitch.x,-pitch.y))+sampleLight(vUv+vec2(-pitch.x,pitch.y));
  gl_FragColor=vec4(.25*sum,1.);
 }
`;

// Tent reconstruction softens the higher frequency bands first. Accumulate in
// the small HDR buffers only, leaving the full-size image and depth untouched.
const upsample=/* glsl */`
 varying vec2 vUv;
 uniform sampler2D source;
 uniform vec2 pitch;
 uniform float gain;
 void main(){
  vec3 sum=texture2D(source,vUv+pitch).rgb+texture2D(source,vUv-pitch).rgb;
  sum+=texture2D(source,vUv+vec2(pitch.x,-pitch.y)).rgb+texture2D(source,vUv+vec2(-pitch.x,pitch.y)).rgb;
  gl_FragColor=vec4(sum*(.25*gain),1.);
 }
`;

const bands=[.27,.68,.81,.62,.40,.22];

export class UhdBloom extends Pass{
 private readonly levels=bands.map((_,i)=>{
  const rt=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
  rt.texture.name='lens-bloom-'+i;
  return rt;
 });
 private readonly reduce=new T.ShaderMaterial({
  uniforms:{source:{value:null},pitch:{value:new T.Vector2()},threshold:{value:0}},
  vertexShader,fragmentShader:downsample,depthTest:false,depthWrite:false,blending:T.NoBlending,toneMapped:false,
 });
 private readonly spread=new T.ShaderMaterial({
  uniforms:{source:{value:null},pitch:{value:new T.Vector2()},gain:{value:0}},
  vertexShader,fragmentShader:upsample,depthTest:false,depthWrite:false,transparent:true,
  blending:T.AdditiveBlending,toneMapped:false,
 });
 private readonly quad=new FullScreenQuad();
 readonly texture=this.levels[0].texture;
 readonly gain={value:0};
 threshold=1.65;
 constructor(){super();this.needsSwap=false;}
 setStrength(strength:number){this.gain.value=strength*bands[0];}
 override setSize(width:number,height:number){
  for(const [i,target] of this.levels.entries()){
   const divisor=1<<(i+2);
   target.setSize(Math.max(1,Math.ceil(width/divisor)),Math.max(1,Math.ceil(height/divisor)));
  }
 }
 override render(renderer:T.WebGLRenderer,_write:T.WebGLRenderTarget,read:T.WebGLRenderTarget){
  const clear=renderer.autoClear;
  renderer.autoClear=false;
  try{
   this.quad.material=this.reduce;
   for(let i=0;i<this.levels.length;i++){
    const source=i?this.levels[i-1]:read;
    const uniforms=this.reduce.uniforms;
    uniforms.source.value=source.texture;
    uniforms.threshold.value=i?0:this.threshold;
    uniforms.pitch.value.set((i?.72:1)/source.width,(i?.72:1)/source.height);
    renderer.setRenderTarget(this.levels[i]);
    this.quad.render(renderer);
   }
   this.quad.material=this.spread;
   for(let i=this.levels.length-1;i>0;i--){
    const source=this.levels[i],uniforms=this.spread.uniforms;
    uniforms.source.value=source.texture;
    uniforms.pitch.value.set(.82/source.width,.82/source.height);
    // Telescoping ratios restore each band's energy in the final output.
    uniforms.gain.value=bands[i]/bands[i-1];
    renderer.setRenderTarget(this.levels[i-1]);
    this.quad.render(renderer);
   }
  }finally{renderer.autoClear=clear;}
 }
 // Both output paths add the lens response in scene-linear space before ACES.
 attach(material:T.ShaderMaterial){
  material.uniforms.lensGlow={value:this.texture};
  material.uniforms.lensGain=this.gain;
  material.fragmentShader='uniform sampler2D lensGlow;\nuniform float lensGain;\n'+
   material.fragmentShader.replace('#include <tonemapping_fragment>',`
    if(lensGain>0.)gl_FragColor.rgb+=texture2D(lensGlow,vUv).rgb*lensGain;
    #include <tonemapping_fragment>`);
 }
 output(){
  const pass=new ShaderPass({
   uniforms:{tDiffuse:{value:null}},vertexShader,
   fragmentShader:`
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    void main(){
     gl_FragColor=texture2D(tDiffuse,vUv);
     #include <tonemapping_fragment>
     #include <colorspace_fragment>
    }`,
  });
  this.attach(pass.material);
  pass.material.depthTest=pass.material.depthWrite=pass.needsSwap=false;
  pass.material.blending=T.NoBlending;
  return pass;
 }
 override dispose(){
  for(const target of this.levels)target.dispose();
  this.reduce.dispose();this.spread.dispose();this.quad.dispose();
 }
}
