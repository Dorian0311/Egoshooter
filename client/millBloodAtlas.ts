import * as T from 'three';

// Each 256px tile stores film thickness, the two slopes of the meniscus and
// coverage. All impressions share one texture sample, including the wet rim.
export function millBloodAtlas(){
 const n=256,size=n*4,pixels=new Uint8Array(size*size*4),height=new Float32Array(n*n);
 let state=0x9e734;
 const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 function oval(cx:number,cy:number,rx:number,ry:number,depth=1){
  const top=Math.min(n-4,cy+ry),right=Math.min(n-4,cx+rx);
  for(let y=Math.max(4,Math.ceil(cy-ry));y<=top;y++){
   const dy=(y-cy)/ry;
   for(let x=Math.max(4,Math.ceil(cx-rx));x<=right;x++){
    const dx=(x-cx)/rx,h=1-dx*dx-dy*dy;
    if(h>0)height[y*n+x]=Math.max(height[y*n+x],depth*Math.sqrt(h));
   }
  }
 }
 function stream(x:number,y:number,dx:number,dy:number,width:number,broken:boolean){
  const steps=Math.ceil(Math.hypot(dx,dy)),phase=random()*6,bow=(random()-.5)*Math.min(15,steps*.2);
  for(let i=0;i<steps;i++){
   const t=i/steps,r=width*(1-.83*t)*(.92+.17*Math.sin(phase+t*13));
   if(broken&&t>.47&&random()<.63)continue;
   oval(x+dx*t+Math.sin(Math.PI*t)*bow,y+dy*t,r,r,.7);
  }
  if(steps>0)oval(x+dx,y+dy,width*.81,width*(broken?.87:1.55));
 }
 for(let tile=0;tile<16;tile++){
  height.fill(0);
  if(tile<4){
   // A narrow source and several branches that break into suspended beads.
   const spread=.43+.19*tile;
   for(let i=0;i<19;i++){
    const theta=(random()-.5)*spread*2,d=48+random()*137;
    const dx=Math.sin(theta),dy=Math.cos(theta);
    stream(128+(random()-.5)*22,52,dx*d*.63,dy*d*.63,.85+random()**3*6,true);
    for(let j=0;j<20;j++){
     const t=random()*d+13,r=.66+random()**3*3.1;
     const x=128+dx*t+(random()-.5)*31,y=52+dy*t+(random()-.5)*32;
     oval(x,y,r,r*(1+random()*1.5));
     if(r>1.3){
      // Satellite drops and taper follow this branch of the spray.
      oval(x+dx*r,y+dy*r,r*.64,r*1.35);
      for(let k=0;k<4;k++){
       const slip=2+random()*r*3,drift=(random()-.5)*r*3;
       oval(x+dx*slip+drift,y+dy*slip,.65+random()*.42,.65+random()*.81,.38+random()*.54);
      }
     }
    }
   }
   oval(128,55,13,16);
  }else if(tile<8){
   // Vertical flow after impact. Upper spray and lower runs share one film.
   for(let i=0;i<11;i++){
    const x=128+(random()-.5)*93,y=167+(random()-.5)*29,w=1.2+random()**2*5;
    oval(x,y,w*1.6,w*1.9);
    stream(x,y,random()*4-2,-(16+random()**1.5*120),w,false);
   }
   for(let i=0;i<405;i++){
    const t=random()*Math.PI*2,d=random()**1.1,r=.66+random()**3*(1-d)*11;
    oval(128+Math.cos(t)*d*120,165+Math.sin(t)*d*80,r,r*(.53+random()));
   }
  }else if(tile<12){
   const phase=random()*6;
   for(let y=5;y<n-5;y++)for(let x=5;x<n-5;x++){
    const angle=Math.atan2(y-128,x-128),r=Math.sqrt((x-128)**2+(y-128)**2);
    const shore=87+11*Math.sin(3*angle+phase)+7*Math.cos(7*angle-phase)+4*Math.sin(angle*15+phase)
     +2*Math.sin(angle*31)+1.2*Math.sin(angle*55+phase)+1.4*random();
    if(r<shore)height[y*n+x]=.15+.81*Math.sqrt(1-r/shore);
   }
   for(let i=0;i<95;i++){
    const theta=random()*Math.PI*2,r=72+random()*47,w=.85+random()**3*(122-r)*.49;
    oval(128+r*Math.sin(theta),128+r*Math.cos(theta),w,w*(.5+random()));
   }
  }else if(tile<14){
   // A few detached, stretched spots rather than a miniature full splash.
   for(let i=0;i<32;i++){
    const d=random(),r=1.7+(1-d)*random()**3*18;
    oval(128+(random()-.5)*177*d,104+(random()-.39)*218*d,r,r*(1.1+random()));
   }
   oval(128,86,24+random()*12,39);
  }else{
   // Thin gaps follow the direction of travel through the dragged film.
   for(let i=0;i<42;i++){
    const x=128+(random()-.5)*178;
    stream(x,10+random()*63,random()*8-4,83+random()*98,1+random()**2*11,true);
   }
  }
  for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){
   const j=y*n+x,h=height[j],k=((tile>>2)*n*size+(tile%4)*n+y*size+x)*4;
   pixels[k]=Math.min(255,h*(240+15*random()));
   pixels[k+1]=T.MathUtils.clamp(128+185*(height[j-1]-height[j+1]),1,255);
   pixels[k+2]=T.MathUtils.clamp(128+185*(height[j-n]-height[j+n]),1,255);
   pixels[k+3]=Math.min(255,h*1350);
  }
 }
 const texture=new T.DataTexture(pixels,size,size);
 texture.generateMipmaps=true;texture.anisotropy=4;
 texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.needsUpdate=true;
 return texture;
}

export function millBloodMaterial(map:T.Texture,age={value:0},paving?:T.MeshStandardMaterial){
 const material=new T.MeshStandardMaterial({map,roughness:.28,envMapIntensity:.55,alphaTest:.16,
  transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
 const relief=paving?.normalMap,occlusion=paving?.aoMap;
 const ground=!!relief&&!!occlusion;
 material.customProgramCacheKey=()=>ground?'mill-blood-paving-v3':'mill-blood-film-v3';
 material.onBeforeCompile=shader=>{
  shader.uniforms.millElapsed=age;
  if(ground){
   shader.uniforms.millRelief={value:relief};
   shader.uniforms.millOcclusion={value:occlusion};
  }
  const varyings='varying vec4 vMillEdge; varying vec4 vMillTangent; varying vec3 vMillFilm,vMillSurface;\n';
  shader.vertexShader=varyings+'attribute vec4 millTile, millClip; attribute float millPlaced; uniform float millElapsed;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
   #include <begin_vertex>
   vec2 atlasCell=vec2(mod(millTile.x,4.),floor(millTile.x*.25));
   vMapUv=.25*(atlasCell+vec2(.5+position.x*millTile.y,uv.y));
   vec3 tangent=normalize(mat3(modelViewMatrix)*instanceMatrix[0].xyz);
   vMillTangent=vec4(tangent,millTile.y);
   vMillFilm=vec3(millTile.zw,max(0.,millElapsed-millPlaced));
   vec3 pos=(instanceMatrix*vec4(position,1.)).xyz;
   // Use horizontal world coordinates on the floor, tangent and height on walls.
   vec2 projected=abs(instanceMatrix[2].y)>.5?pos.xz:vec2(dot(pos,normalize(instanceMatrix[0].xyz)),pos.y);
   vMillSurface=vec3(projected,step(.99,instanceMatrix[2].y)*step(abs(pos.y),.01));
   vMillEdge=vec4(projected-millClip.xy,millClip.zw-projected);
  `);
  shader.fragmentShader=varyings+(ground?'uniform sampler2D millRelief,millOcclusion;\n':'')+`
   float millPores(vec2 p){
    vec2 a=floor(p),u=fract(p);
    vec4 s=dot(a,vec2(37.,113.))+vec4(0.,37.,113.,150.);
    s=fract(s*.1031);s*=s+33.33;s=fract(s*(s+s));
    u=u*u*(3.-2.*u);
    return mix(mix(s.x,s.y,u.x),mix(s.z,s.w,u.x),u.y)-.5;
   }
  `+shader.fragmentShader
   .replace('#include <map_fragment>',`
    vec4 film=texture2D(map,vMapUv);
    vec2 dxMill=dFdx(vMillSurface.xy),dyMill=dFdy(vMillSurface.xy);
    if(film.a<.14||any(lessThan(vMillEdge,vec4(0.))))discard;
    float grain=millPores(vMillSurface.xy*34.)+.52*millPores(vMillSurface.xy*117.);
    grain*=1.-smoothstep(.004,.023,length(abs(dxMill)+abs(dyMill)));
    vec3 reliefMill=vec3(0.);
    float seamMill=0.;
    ${ground?`
    // Same XZ projection as the paving. Retain the grooves through a
    // thin film while deeper fluid levels out across a joint.
    if(vMillSurface.z>.5){
     vec2 groundUv=vMillSurface.xy/3.;
     vec2 pebble=textureGrad(millRelief,groundUv,dxMill/3.,dyMill/3.).xy*2.-1.;
     seamMill=1.-textureGrad(millOcclusion,groundUv,dxMill/3.,dyMill/3.).r;
     reliefMill=mat3(viewMatrix)*vec3(pebble.x,0.,pebble.y);
    }`:''}
    float depth=clamp(film.r+.18*grain+.32*seamMill,0.,1.);
    float tint=smoothstep(.05,.81,depth);
    float dryMill=smoothstep(3.+8.*depth,19.+37.*depth,vMillFilm.z);
    diffuseColor.rgb=mix(vec3(.084,.0019,.003),vec3(.021,.00055,.0017),tint)*vMillFilm.x
     *(.91+.24*grain)*(1.-.72*seamMill)*mix(vec3(1.),vec3(.41,.72,.54),dryMill);
    diffuseColor.a*=film.a*(.58+.33*smoothstep(.04,.63,depth)+.10*grain);
   `)
   .replace('#include <roughnessmap_fragment>',`
    float roughnessFactor=mix(mix(.59,.245,smoothstep(.03,.67,depth)*vMillFilm.y),.74,dryMill)+.085*grain;
   `)
   .replace('#include <normal_fragment_maps>',`
    vec2 slope=(film.gb*255.-128.)*(.15/128.)+.027*grain;
    vec3 side=vMillTangent.xyz;
    normal=normalize(normal+side*(slope.x*vMillTangent.w)+cross(normal,side)*slope.y
     +reliefMill*(.55-.39*tint*(1.-dryMill)));
   `);
 };
 return material;
}
