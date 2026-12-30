import * as T from 'three';

const imageSources=new Map<string,Promise<T.Source>>();

function imageSource(name:string){
 let source=imageSources.get(name);
 if(!source){
  source=new T.ImageLoader().loadAsync('/shooter/materials/viewmodel/'+name+'.webp')
   .then(image=>new T.Source(image))
   .catch(error=>{imageSources.delete(name);throw error;});
  imageSources.set(name,source);
 }
 return source;
}

/** Independent handles keep the weapon-disposal paths safe. Three shares the
 * decoded image and the uploaded texture between handles with the same Source. */
function surfaceMap(material:T.MeshStandardMaterial,slot:'map'|'normalMap',name:string){
 if(typeof document==='undefined')return;
 const isColor=slot==='map';
 const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
 const ctx=canvas.getContext('2d')!;
 ctx.fillStyle=isColor?(name==='hand-skin'?'#b98c72':'#dadada'):'#8080ff';ctx.fillRect(0,0,1,1);
 const map=new T.Texture(canvas);map.colorSpace=isColor?T.SRGBColorSpace:T.NoColorSpace;
 map.anisotropy=4;map.needsUpdate=true;material[slot]=map;
 let alive=true;
 const release=()=>{alive=false;map.dispose();material.removeEventListener('dispose',release);};
 material.addEventListener('dispose',release);
 void imageSource(name).then(source=>{
  if(!alive)return;
  map.dispose();map.source=source;map.needsUpdate=true;
 }).catch(()=>{/* Keep the neutral base if a texture is unavailable. */});
}

// Opaque albedo alpha stores the local roughness reduction. Reading the
// existing map sample keeps both the texture count and fetch count unchanged.
function packedFinish(material:T.MeshStandardMaterial,workSleeve=false){
 material.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
#ifdef USE_MAP
 roughnessFactor=clamp(roughnessFactor+sampledDiffuseColor.a-1.0,0.04,1.0);
 diffuseColor.a=opacity;
#endif`);
  if(workSleeve)shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
   #ifdef USE_MAP
    // Both mirrored exports have the cuff at v=1 after the map transform.
    float u=vMapUv.x,arm=1.0-vMapUv.y;
    float edge=min(abs(arm-.025),abs(arm-.145));
    float thread=abs(edge-.009);
    float aa=max(fwidth(arm),.0001);
    float stitch=(1.-smoothstep(.0008,.0016+aa,thread))*smoothstep(-.4,.15,cos(502.6548*u));
    stitch*=1.-smoothstep(.0018,.005,aa);
    float seam=1.-smoothstep(.001,.007+aa,edge);
    float cuff=1.-smoothstep(.139,.15,arm);
    float soil=sin(23.*arm+sin(u*31.416))*cos(31.*arm+u*18.85);
    float dust=clamp(.05+.18*soil+.08*sin(147.*arm+u*69.115),0.,.21);
    vec3 fabric=diffuseColor.rgb*mix(vec3(1.),vec3(.62,.55,.49),cuff);
    fabric=mix(fabric,vec3(.185,.118,.074),dust);
    diffuseColor.rgb=mix(fabric*(1.-.55*seam),vec3(.31,.215,.132),.54*stitch);
   #endif`);
 };
 material.customProgramCacheKey=()=>workSleeve?'foundry-twill':'viewmodel-packed-roughness-v1';
}

// Both hands and all loaded weapons share the same hide grain. Use the wrist
// coordinates of projectGripSkin so the inset panel follows the gripping hand.
let hide:T.DataTexture|undefined;
function gloveTexture(){
 if(hide)return hide.clone();
 const size=512,pixels=new Uint8Array(size*size*4);
 let seed=910;
 for(let row=0;row<size;row++)for(let col=0;col<size;col++){
  const u=col/size-.5,v=row/size-.35;
  const grain=(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const bend=.008*Math.sin(27*u)+.003*Math.cos(38*v);
  const edge=Math.max(Math.abs(u)-.162,Math.abs(v-.136)-.178)+bend;
  const seam=Math.abs(edge)<.007||Math.abs(v+.102-bend)<.008;
  const stitch=Math.abs(edge+.017)<.004&&Math.cos(278*(u+v))>.02;
  const crease=Math.sin(165*(v+bend)+7*u)*Math.exp(-((v/.14)**2));
  const wear=22*grain+7*crease+6*Math.sin(54*u+21*v)+4*Math.cos(36*v);
  const shade=seam?27:stitch?153:(edge<0?62:42)+wear;
  pixels.set([shade,shade*.82,shade*.69,211+37*grain],(row*size+col)*4);
 }
 hide=new T.DataTexture(pixels,size,size);
 hide.name='foundry-glove';hide.colorSpace=T.SRGBColorSpace;
 hide.magFilter=T.LinearFilter;hide.minFilter=T.LinearMipMapLinearFilter;
 hide.anisotropy=4;hide.generateMipmaps=true;hide.needsUpdate=true;
 return hide.clone();
}

export function handSurface(gloved=false){
 const material=new T.MeshStandardMaterial({name:'viewmodel-skin',roughness:.68,envMapIntensity:.44,vertexColors:true});
 packedFinish(material);
 if(gloved){
  const leather=gloveTexture();
  material.name='viewmodel-work-glove';
  material.map=material.bumpMap=leather;material.bumpScale=.00085;
  material.addEventListener('dispose',()=>leather.dispose());
  return material;
 }
 surfaceMap(material,'map','hand-skin');surfaceMap(material,'normalMap','hand-skin-normal');material.normalScale.setScalar(.54);
 return material;
}

export function sleeveSurface(color:T.ColorRepresentation,geometry:T.BufferGeometry,workSleeve=false){
 const material=new T.MeshStandardMaterial({name:'viewmodel-sleeve',color,roughness:.94});
 packedFinish(material,workSleeve);
 surfaceMap(material,'map','jacket-twill');surfaceMap(material,'normalMap','jacket-twill-normal');material.normalScale.setScalar(.70);
 // GLBs exported for different weapon families orient their cuff at opposite ends.
 const position=geometry.getAttribute('position');geometry.computeBoundingBox();
 const bounds=geometry.boundingBox!;
 let top=0,bottom=0;
 for(let i=0;i<position.count;i++){
  const radius=Math.hypot(position.getX(i),position.getZ(i));
  if(position.getY(i)>bounds.max.y-.02)top=Math.max(top,radius);
  if(position.getY(i)<bounds.min.y+.02)bottom=Math.max(bottom,radius);
 }
 if(bottom<top)for(const map of [material.map,material.normalMap])if(map){map.repeat.y=-1;map.offset.y=1;}
 return material;
}

export function projectGripSkin(geometry:T.BufferGeometry){
 const positions=geometry.getAttribute('position'),normals=geometry.getAttribute('normal');
 const uvs=new Float32Array(positions.count*2),colors=new Float32Array(positions.count*3);
 const tint=new T.Color(),warm=new T.Color('#efd4cc'),palm=new T.Color('#fff4e9');
 for(let i=0;i<positions.count;i++){
  const x=positions.getX(i),y=positions.getY(i),z=positions.getZ(i);
  // Canonical wrist coordinates precede the left hand's mirrored scene transform.
  // Bend the projection around the thumb and palm to retain grain on the gripping surface.
  uvs[i*2]=(x+.10+.20*z)/.20;uvs[i*2+1]=(y+.09+.19*z)/.26;
  const underside=T.MathUtils.smoothstep(normals?.getZ(i)??0,-.35,.60);
  const distal=T.MathUtils.smoothstep(y,.043,.104);
  tint.copy(palm).lerp(warm,.32*underside+.35*distal).toArray(colors,i*3);
 }
 geometry.setAttribute('uv',new T.BufferAttribute(uvs,2));geometry.setAttribute('color',new T.BufferAttribute(colors,3));
}
