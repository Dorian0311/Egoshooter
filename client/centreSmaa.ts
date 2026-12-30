import type {SMAAPass} from 'three/examples/jsm/postprocessing/SMAAPass.js';
import {NearestFilter} from 'three';

// The initial edge test and the final blend weights are read only at exact
// pixel centres. Avoid tiny interpolation errors turning a zero weight into
// a costly neighbourhood search. Crossing-edge searches remain bilinear.
export function centreSmaa(pass:Pick<SMAAPass,'weightsRT'|'materialWeights'|'materialEdges'|'materialBlend'>){
 pass.weightsRT.texture.magFilter=pass.weightsRT.texture.minFilter=NearestFilter;
 pass.materialWeights.fragmentShader=pass.materialWeights.fragmentShader.replace(
  'texture2D( edgesTex, texcoord ).rg','texelFetch(edgesTex,ivec2(gl_FragCoord.xy),0).rg');
 const source=pass.materialEdges.fragmentShader;
 const centre='texture2D( colorTex, texcoord )';
 if(!source.includes(centre))return false;
 let shader=source.replace('vec3 C = '+centre,`ivec2 p=ivec2(gl_FragCoord.xy),last=textureSize(colorTex,0)-1;
   vec3 C = texelFetch(colorTex,p,0)`);
 for(const [i,[a,b]] of [[-1,1],[1,-1],[-2,2]].entries()){
  shader=shader.replace('texture2D( colorTex, offset['+i+'].xy )',
   'texelFetch(colorTex,clamp(p+ivec2('+a+',0),ivec2(0),last),0)')
   .replace('texture2D( colorTex, offset['+i+'].zw )',
   'texelFetch(colorTex,clamp(p+ivec2(0,'+b+'),ivec2(0),last),0)');
 }
 pass.materialEdges.fragmentShader=shader;
 // Blend reads are exactly one pixel apart, even when the frame covers
 // several thousand pixels. Clamp the integer neighbour at the image edge.
 const original=pass.materialBlend.fragmentShader;
 const reads=[
  ['vec4 a;',`ivec2 pixel=ivec2(gl_FragCoord.xy),last=textureSize(colorTex,0)-1;
    vec4 centre=texelFetch(colorTex,pixel,0);
    vec4 a;`],
  ['texture2D( blendTex, texcoord ).xz','texelFetch(blendTex,pixel,0).xz'],
  ['texture2D( blendTex, offset[ 1 ].zw ).g','texelFetch(blendTex,max(pixel-ivec2(0,1),ivec2(0)),0).g'],
  ['texture2D( blendTex, offset[ 1 ].xy ).a','texelFetch(blendTex,min(pixel+ivec2(1,0),last),0).a'],
  ['return texture2D( colorTex, texcoord, 0.0 );','return centre;'],
  ['vec4 C = texture2D( colorTex, texcoord, 0.0 );','vec4 C = centre;'],
  ['vec4 Cop = texture2D( colorTex, texcoord, 0.0 );','vec4 Cop=texelFetch(colorTex,clamp(pixel+ivec2(sign(offset)),ivec2(0),last),0);'],
 ];
 if(reads.every(([token])=>original.includes(token))){
  pass.materialBlend.fragmentShader=reads.reduce((code,[from,to])=>code.replace(from,to),original);
 }
 // When both flags are zero the two searches would leave a zero vector.
 // Tell the clear pass it must initialize the weights before this discard.
 const first='if ( e.g > 0.0 )';
 if(!pass.materialWeights.fragmentShader.includes(first))return false;
 pass.materialWeights.fragmentShader=pass.materialWeights.fragmentShader.replace(first,'if(e.r+e.g==0.)discard; '+first);
 return true;
}
