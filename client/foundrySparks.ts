import * as T from 'three';

// Ballistic paths use seconds and metres. For the falling stream the first
// impact starts a much shorter hop, followed by extinction on the floor.
const vertexShader=/* glsl */`
 uniform float seconds;
 attribute vec4 grain;
 attribute vec2 source;
 varying vec2 coord;
 varying vec3 heat;
 varying float coreLength;
 void main(){
  float side=source.x;
  bool pouring=source.y>1.5;
  float launch=grain.y;
  float vertical=pouring?-.25-launch:2.1+5.9*launch;
  float y0=pouring?4.43:.34;
  float impact=(vertical+sqrt(vertical*vertical+19.62*(y0-.05)))/9.81;
  float rebound=(9.81*impact-vertical)*(.09+grain.z*.12);
  float duration=impact+2.*rebound/9.81;
  float age=mod(seconds+grain.x*(duration+.3),duration+.3);
  float t=min(age,impact),hop=max(0.,age-impact);
  vec2 origin=pouring?vec2(1.69*side,.025):vec2(35.76*side,source.y*4.6+(grain.w-.5)*2.65);
  vec2 lateral=pouring?vec2(side*(.15+.62*grain.w),(grain.z-.5)*1.36)
                      :vec2(-side*(.4+2.9*grain.z),(grain.x-.5)*2.6);
  vec2 spread=vec2(2.6*grain.z-1.3,3.8*grain.w-1.9);
  vec2 across=origin+lateral*age+spread*hop;
  float height=hop>0.?.05+hop*(rebound-4.905*hop):y0+t*(vertical-4.905*t);
  float speed=hop>0.?rebound-9.81*hop:vertical-9.81*t;
  vec2 xz=hop>0.?lateral+spread:lateral;
  vec3 velocity=mat3(modelViewMatrix)*vec3(xz.x,speed,xz.y);
  vec4 center=modelViewMatrix*vec4(across.x,height,across.y,1.);
  vec2 path=velocity.xy-velocity.z*center.xy/min(-.1,center.z);
  float width=clamp(-center.z*.0015,.008,.052)*(.64+.46*grain.x);
  float trail=min(length(path)*.005,.047);
  vec2 axis=path/max(.001,length(path));
  vec2 corner=position.xy;
  center.xy+=axis*corner.x*(trail+width)+vec2(-axis.y,axis.x)*corner.y*width;
  gl_Position=projectionMatrix*center;
  coord=corner;coreLength=trail/(width+trail);
  float fade=smoothstep(.0,.04,age)*(1.-smoothstep(.68*duration,duration,age));
  float energy=fade*(1.9+3.1*grain.y)*(1.-.52*step(.0001,hop));
  heat=mix(vec3(1.,.34,.056),vec3(1.,.059,.008),age/duration)*energy;
 }
`;
const fragmentShader=/* glsl */`
 varying vec2 coord;
 varying vec3 heat;
 varying float coreLength;
 void main(){
  float x=max(0.,abs(coord.x)-coreLength)/max(.001,1.-coreLength);
  float d2=x*x+coord.y*coord.y;
  float radial=max(0.,1.-d2);
  float core=radial*radial;
  gl_FragColor=vec4(heat*core*(.14+core*core*core),1.);
 }
`;

export function foundrySparks(){
 const count=436,geometry=new T.InstancedBufferGeometry();
 geometry.setIndex([0,1,2,2,3,0]);
 geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
 const grain=new Float32Array(count*4),source=new Float32Array(count*2);
 let seed=315;
 for(let i=0;i<grain.length;i++){
  seed=Math.imul(seed,1664525)+1013904223>>>0;
  grain[i]=seed/4294967296;
 }
 for(let i=0;i<count;i++){
  source[i*2]=i%2?1:-1;
  source[i*2+1]=i<112?2:Math.floor(i/2)%3-1;
 }
 geometry.setAttribute('grain',new T.InstancedBufferAttribute(grain,4));
 geometry.setAttribute('source',new T.InstancedBufferAttribute(source,2));
 geometry.instanceCount=count;
 const seconds={value:0};
 const material=new T.ShaderMaterial({uniforms:{seconds},vertexShader,fragmentShader,
  depthWrite:false,transparent:true,blending:T.AdditiveBlending,toneMapped:false});
 const mesh=new T.Mesh(geometry,material);
 mesh.name='foundry-embers';mesh.frustumCulled=false;
 return {mesh,seconds,dispose(){mesh.removeFromParent();geometry.dispose();material.dispose();}};
}
