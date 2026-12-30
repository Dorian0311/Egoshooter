import {
 ClampToEdgeWrapping,HalfFloatType,NearestFilter,NoBlending,RGFormat,
 ShaderMaterial,WebGLRenderTarget,type DepthTexture,
} from 'three';

const tile=4;
// Each projected AO sample still refers to its original D24 pixel. A
// tile can only decide the result if all 16 possible pixels agree.
// Use nearest lookups on both grids so tile boundaries coincide.
const reduce=/* glsl */ `
 uniform highp sampler2D tDepth;
 uniform float cameraNear,cameraFar;
 void main(){
  ivec2 origin=ivec2(gl_FragCoord.xy)*${tile};
  float low=1.,high=0.;
  for(int y=0;y<${tile};y++)for(int x=0;x<${tile};x++){
   float z=texelFetch(tDepth,origin+ivec2(x,y),0).r;
   low=min(low,z); high=max(high,z);
  }
  vec2 bounds=(cameraNear*cameraFar)/(vec2(low,high)*(cameraFar-cameraNear)-cameraFar);
  gl_FragColor=vec4(bounds,0.,1.);
 }
`;

const direct='float delta = getViewZ(texture2D(tDepth,samplePointUv).x) - samplePoint.z;';
const bounded=/* glsl */ `
 // Nearest sampling can round on either side of a tile boundary.
 // Resolve that narrow strip (1/250 of a tile) from the full-size texture.
 vec2 edge=abs(fract(samplePointUv*vec2(textureSize(tileDepth,0)))-.5);
 bool inside=max(edge.x,edge.y)<.496;
 // Negative view Z. Round the half-float endpoints outwards.
 vec2 bounds=textureLod(tileDepth,samplePointUv,0.).rg*vec2(.996,1.004);
 vec2 gap=bounds-vec2(samplePoint.z);
 if(inside&&(gap.x<=range.x || gap.y>=range.y))continue;
 float delta;
 if(inside&&gap.y>range.x && gap.x<range.y)delta=gap.x;
 else delta=getViewZ(textureLod(tDepth,samplePointUv,0.).r)-samplePoint.z;
`;

export function depthRanges(reference:ShaderMaterial){
 if(!reference.fragmentShader.includes(direct))return;
 const buffer=new WebGLRenderTarget(1,1,{depthBuffer:false,format:RGFormat,type:HalfFloatType,
  minFilter:NearestFilter,magFilter:NearestFilter,generateMipmaps:false});
 buffer.texture.name='AO depth intervals';
 const {tDepth,cameraNear,cameraFar}=reference.uniforms;
 const prepass=new ShaderMaterial({
  uniforms:{tDepth,cameraNear,cameraFar},vertexShader:reference.vertexShader,fragmentShader:reduce,
  blending:NoBlending,depthTest:false,depthWrite:false,
 });
 const sample=new ShaderMaterial({
  defines:{...reference.defines},uniforms:{...reference.uniforms,tileDepth:{value:buffer.texture}},
  vertexShader:reference.vertexShader,fragmentShader:'uniform highp sampler2D tileDepth;\n'+reference.fragmentShader.replace(direct,bounded),
  blending:reference.blending,depthTest:reference.depthTest,depthWrite:reference.depthWrite,
 });
 return {
  prepass,sample,buffer,
  prepare(depth:DepthTexture,w:number,h:number){
   if(w%tile||h%tile||depth.minFilter!==NearestFilter||depth.magFilter!==NearestFilter||
      depth.wrapS!==ClampToEdgeWrapping||depth.wrapT!==ClampToEdgeWrapping||
      cameraNear.value<.01||cameraFar.value>2048||cameraFar.value>cameraNear.value*16000)return false;
   buffer.setSize(w/tile,h/tile);
   return true;
  },
  dispose(){prepass.dispose();sample.dispose();buffer.dispose();},
 };
}
