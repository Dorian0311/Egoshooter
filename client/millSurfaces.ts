import * as T from 'three';

// Only the fixed, opaque JPEG surfaces of the hall have spare alpha.
// Normal RGB + roughness G, base colour RGB + ambient occlusion R.
// The alpha channel of an sRGB texture stays linear through mip generation.
export function insertScalar(rgb:Uint8ClampedArray,scalar:Uint8ClampedArray,channel:0|1){
 if(rgb.length!==scalar.length||rgb.length%4)throw Error('Mismatched surface channels');
 for(let i=0;i<rgb.length;i+=4)rgb[i+3]=scalar[i+channel];
}

const fetchNormal='texture2D( normalMap, vNormalMapUv )';
const fetchOcclusion='texture2D( aoMap, vAoMapUv ).r';
const multiply='diffuseColor *= sampledDiffuseColor;';
export function singleSurfaceRead(source:string){
 return source.replace('#include <roughnessmap_fragment>',`
  vec4 millNormalRoughness=${fetchNormal};
  float roughnessFactor=roughness*millNormalRoughness.a;`)
  .replace('#include <normal_fragment_maps>',T.ShaderChunk.normal_fragment_maps.replaceAll(fetchNormal,'millNormalRoughness'));
}

export function singleColourRead(source:string){
 return source.replace('#include <map_fragment>',T.ShaderChunk.map_fragment.replace(multiply,'diffuseColor.rgb *= sampledDiffuseColor.rgb;'))
  .replace('#include <aomap_fragment>',T.ShaderChunk.aomap_fragment.replace(fetchOcclusion,'sampledDiffuseColor.a'));
}

function sameSampling(a:T.Texture,b:T.Texture){
 a.updateMatrix();b.updateMatrix();
 return a.channel===b.channel&&a.flipY===b.flipY&&a.matrix.equals(b.matrix)&&a.wrapS===b.wrapS&&a.wrapT===b.wrapT&&
  a.magFilter===b.magFilter&&a.minFilter===b.minFilter&&a.anisotropy===b.anisotropy&&a.generateMipmaps===b.generateMipmaps&&
  b.colorSpace===T.NoColorSpace&&!a.premultiplyAlpha&&!b.premultiplyAlpha;
}

function pack(rgb:HTMLImageElement,scalar:HTMLImageElement,channel:0|1){
 const {width:w,height:h}=rgb;
 if(w!==scalar.width||h!==scalar.height)return;
 const scratch=document.createElement('canvas');
 scratch.width=w;scratch.height=h;
 const ctx=scratch.getContext('2d',{willReadFrequently:true});
 if(!ctx)return;
 try{
  ctx.drawImage(rgb,0,0);
  const rgba=ctx.getImageData(0,0,w,h);
  ctx.drawImage(scalar,0,0);
  insertScalar(rgba.data,ctx.getImageData(0,0,w,h).data,channel);
  return rgba;
 }finally{scratch.width=scratch.height=1;}
}

type Pair={scalar:T.Texture;channel:0|1;packed:T.Texture;active:boolean;users:Set<T.MeshStandardMaterial>};

// Refresh once per pair of images when the material library switches
// quality. Keep the two original samplers as a fallback for failed loads.
export function millSurfaces(root:T.Object3D){
 const releases:(()=>void)[]=[],refresh:(()=>void)[]=[];
 const pairs=new Map<T.Texture,Pair>(),seen=new Set<T.MeshStandardMaterial>();
 const normals=T.ShaderChunk.normal_fragment_maps.includes(fetchNormal);
 const colours=T.ShaderChunk.aomap_fragment.includes(fetchOcclusion)&&T.ShaderChunk.map_fragment.includes(multiply);
 function bind(material:T.MeshStandardMaterial,base:T.Texture|null,scalar:T.Texture|null,channel:0|1){
  if(!base||!scalar||!sameSampling(base,scalar))return;
  let pair=pairs.get(base);
  if(!pair){
   const packed=base.clone();
   packed.source=new T.Source(null);
   pair={scalar,channel,packed,active:false,users:new Set()};
   pairs.set(base,pair);
  }
  if(pair.scalar!==scalar||pair.channel!==channel)return;
  pair.users.add(material);
  return pair;
 }
 for(const mesh of root.children){
  if(!(mesh instanceof T.Mesh)||!(mesh.material instanceof T.MeshStandardMaterial))continue;
  const material=mesh.material;
  if(seen.has(material)||material.transparent||material.alphaTest||material.alphaHash)continue;
  seen.add(material);
  const normal=normals&&bind(material,material.normalMap,material.roughnessMap,1);
  const colour=colours&&bind(material,material.map,material.aoMap,0);
  if(!normal&&!colour)continue;
  const compile=material.onBeforeCompile,key=material.customProgramCacheKey,originalKey=key.call(material);
  material.customProgramCacheKey=()=>originalKey+(normal&&normal.active?'/mill-nr':'')+(colour&&colour.active?'/mill-ca':'');
  material.onBeforeCompile=function(shader,renderer){
   compile.call(this,shader,renderer);
   if(normal&&normal.active)shader.fragmentShader=singleSurfaceRead(shader.fragmentShader);
   if(colour&&colour.active)shader.fragmentShader=singleColourRead(shader.fragmentShader);
  };
  releases.push(()=>{material.onBeforeCompile=compile;material.customProgramCacheKey=key;});
 }
 for(const [base,pair] of pairs){
  const {scalar,channel,packed,users}=pair;
  let n=-1,r=-1;
  function select(enabled:boolean){
   if(pair.active===enabled)return;
   pair.active=enabled;
   for(const material of users){
    if(channel===1)material.normalMap=enabled?packed:base;
    else material.map=enabled?packed:base;
    material.needsUpdate=true;
   }
  }
  refresh.push(()=>{
   if(n===base.version&&r===scalar.version)return;
   n=base.version;r=scalar.version;
   const a=base.image,b=scalar.image;
   if(!(a instanceof HTMLImageElement&&b instanceof HTMLImageElement))return select(false);
   let image:ImageData|undefined;
   try{image=pack(a,b,channel);}catch{return select(false);}
   if(!image)return select(false);
   packed.dispose();packed.image=image;packed.needsUpdate=true;
   select(true);
  });
  releases.push(()=>{select(false);packed.dispose();});
 }
 return {update(){for(const f of refresh)f();},dispose(){for(const f of releases)f();}};
}
