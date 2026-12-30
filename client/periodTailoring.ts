import * as T from 'three';
import {fieldWebbing} from './periodWebbing';
import {periodDetail} from './periodDetail';

// All the cut panels on one bone share a draw. Keep the seams in cloth
// coordinates so the threads and their highlights turn with the wearer.
function tailor(name:string,detail?:T.Texture){
 const positions:number[]=[],colours:number[]=[],uv:number[]=[],index:number[]=[];
 const tint=new T.Color();
 function grid(columns:number,rows:number,colour:string,point:(u:number,v:number,row:number)=>[number,number,number,number]){
  const offset=positions.length/3;
  tint.set(colour);
  for(let j=0;j<=rows;j++)for(let i=0;i<=columns;i++){
   const [x,y,z,shade]=point(i/columns,j/rows,j);
   positions.push(x,y,z);colours.push(tint.r*shade,tint.g*shade,tint.b*shade);
   uv.push((x+.53*z)*.75,(y-.35*z)*.75);
   if(i&&j){
    const d=offset+j*(columns+1)+i,a=d-columns-2;
    index.push(a,a+1,d,a,d,d-1);
   }
  }
 }
 function cut(){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(index);g.computeVertexNormals();
  return g;
 }
 function finish(){
  const mesh=new T.Mesh(cut(),woolMaterial(detail));mesh.name=name;mesh.castShadow=mesh.receiveShadow=true;
  return mesh;
 }
 return {grid,finish,cut};
}

function woolMaterial(detail?:T.Texture){
 const cloth=new T.MeshStandardMaterial({roughness:.89,vertexColors:true,side:T.DoubleSide});
 if(detail)periodDetail(cloth,detail,false);
 return cloth;
}

export function fieldHeadwear(cap:boolean,detail?:T.Texture){
 const {grid,finish}=tailor(cap?'Feldmütze':'Tarte',detail);
 const wool=cap?'#343634':'#283040';
 // Cross sections in millimetres. The leather sweatband hugs the forehead,
 // the crown spreads over it, then rolls back onto the top seam.
 const profile=cap?[
  [79,111,-21,.48],[88,119,-21,.77],[90,121,-18,1.2],[89,120,-16,.67],
  [90,121,4,1],[92,123,6,1.36],[92,123,8,.62],[89,121,10,.66],
  [92,123,26,1],[97,128,48,1.05],[99,128,52,1.29],[97,126,56,.82],
  [86,114,64,1],[60,86,76,.94],[35,54,82,1],[0,0,85,1],
 ]:[
  [78,111,-18,.4],[86,118,-19,.8],[88,121,-17,1.14],[88,121,-9,.62],
  [94,125,-6,.62],[115,135,-11,.86],[141,146,-14,.85],[153,151,-7,1],
  [157,154,6,1.12],[152,150,22,1],[128,135,44,.94],[95,107,65,1],
  [56,70,78,.97],[29,40,82,1],[0,0,84,.87],
 ];
 grid(80,profile.length-1,wool,(u,v,j)=>{
  const [rx,rz,h,shade]=profile[j],angle=u*2*Math.PI,s=Math.sin(angle),c=Math.cos(angle);
  const fullness=Math.sin(v*Math.PI),folds=Math.sin(6*angle+.9*v)+.55*Math.cos(11*angle-1.6*v);
  const roll=fullness*(cap?1.8:4.6)*folds;
  const drift=cap?0:fullness*27;
  const rise=cap?c*(6+10*v):6*c-22*s*fullness;
  return [(s*(rx+roll)+drift)/1000,(h+rise*rx/95+roll)/1000,
   (-c*(rz+roll)-7)/1000,shade*(1+.07*folds*fullness)];
 });
 if(cap){
  // Arched peak with a folded edge and two rows of topstitching.
  const lips=[[0,0,.62],[.15,0,.92],[.66,0,.97],[.69,.2,1.45],[.72,0,.86],
   [.83,0,.98],[.86,.2,1.47],[.89,0,.92],[.98,0,1.18],[1,-1,.76],[1,-4,.56],[0,-4,.65]];
  grid(54,lips.length-1,'#2b2d2b',(u,v,j)=>{
   const [d,edge,shade]=lips[j],a=(u-.5)*2.46,c=Math.cos(a),s=Math.sin(a);
   return [s*(.086+.012*d),-.003-.021*d-.013*s*s+.001*edge,
    -.007-.109*c-d*(.009+.066*c*c),shade];
  });
  for(const side of [-1,1])grid(24,5,'#8e907e',(u,v)=>{
   const r=.005*Math.sin(v*Math.PI);
   return [side*.009+r*Math.cos(u*2*Math.PI),.007+r*Math.sin(u*2*Math.PI),-.131+.003*Math.cos(v*Math.PI),.75+.3*v];
  });
 }
 return finish();
}

let alpinePin:T.BufferGeometry|undefined;

// Emboss the hunting horn against the actual folds of the beret. A flat
// ring intersects the crown in front and floats at the ends of the brim.
function huntingHorn(crown:T.BufferGeometry){
 const ray=new T.Ray(new T.Vector3(),new T.Vector3(0,0,1)),hit=new T.Vector3();
 const positions=crown.getAttribute('position'),indices=crown.index!;
 const faces:T.Triangle[]=[];
 const triangle=new T.Triangle();
 for(let i=0;i<indices.count;i+=3){
  triangle.setFromAttributeAndIndices(positions,indices.getX(i),indices.getX(i+1),indices.getX(i+2));
  const {a,b,c}=triangle;
  if(Math.max(a.x,b.x,c.x)<.016||Math.min(a.x,b.x,c.x)>.077||Math.min(a.z,b.z,c.z)>-.12||
     Math.max(a.y,b.y,c.y)<.003||Math.min(a.y,b.y,c.y)>.05)continue;
  faces.push(triangle.clone());
 }
 function surface(x:number,y:number){
  ray.origin.set(x,y,-.25);
  let nearest=Infinity;
  for(const {a,b,c} of faces)if(ray.intersectTriangle(a,b,c,false,hit))nearest=Math.min(nearest,hit.z);
  return Number.isFinite(nearest)?nearest:-.158;
 }
 // Closed tubing with a rolled flare and a raised crossover. Distances
 // are in millimetres in the badge plane. Only the relief faces the camera.
 const path=new T.SplineCurve([[67,32],[61,29],[51,26],[38,21],[33,14],[39,8],
  [52,7],[61,12],[61,19],[53,25],[40,28],[33,30],[25,35]].map(([x,y])=>new T.Vector2(x,y)));
 const rings=96,sides=12,verts:number[]=[],colours:number[]=[],corners:number[]=[];
 const brass=new T.Color('#d4b775'),{smoothstep}=T.MathUtils;
 for(let n=0;n<=rings;n++){
  const t=n/rings,p=path.getPointAt(t),v=path.getTangentAt(t);
  const lip=Number(n===1||n===90||n===95),binding=Number(n===8||n===10||n===76||n===78);
  const flare=smoothstep(t,.85,1),cross=smoothstep(t,.63,.74)*(1-smoothstep(t,.76,.84));
  const radius=1.03+.77*t+4.1*flare+lip*.48+binding*.27;
  for(let i=0;i<sides;i++){
   const angle=i*2*Math.PI/sides,h=Math.sin(angle),across=radius*Math.cos(angle);
   const x=(p.x-v.y*across)*.001,y=(p.y+v.x*across)*.001;
   const lift=-.08+2.35*cross+(1+h)*(.72+.24*t+.28*lip+.18*binding+.41*flare);
   verts.push(x,y,surface(x,y)-lift*.001);
   const light=(.69+.38*h+.36*lip+.22*binding)*(n===0||n===rings?.45:1);
   colours.push(brass.r*light,brass.g*light,brass.b*light);
   if(n){
    const j=(n-1)*sides+i,k=(n-1)*sides+(i+1)%sides;
    corners.push(j,j+sides,k,k,j+sides,k+sides);
   }
  }
 }
 const end=rings*sides;
 for(let i=1;i<sides-1;i++)corners.push(0,i,i+1,end,end+i+1,end+i);
 const pin=new T.BufferGeometry();
 pin.setAttribute('position',new T.Float32BufferAttribute(verts,3));
 pin.setAttribute('color',new T.Float32BufferAttribute(colours,3));
 pin.setIndex(corners);pin.computeVertexNormals();
 return pin;
}

export function alpineBadge(beret:T.Mesh){
 alpinePin??=huntingHorn(beret.geometry);
 const metal=new T.MeshStandardMaterial({vertexColors:true,metalness:.63,roughness:.4});
 const badge=new T.Mesh(alpinePin.clone(),metal);
 badge.name='Jagdhorn';badge.castShadow=badge.receiveShadow=true;
 return badge;
}

const tunics=new WeakMap<object,Map<string,T.BufferGeometry>>();
export function fieldJacket(body:T.SkinnedMesh,colour:string,crew:boolean,alpine:boolean,detail?:T.Texture){
 const key=body.geometry.getAttribute('skinIndex').array,style=colour+Number(crew)+Number(alpine);
 let cache=tunics.get(key);
 if(!cache)tunics.set(key,cache=new Map());
 let template=cache.get(style);
 if(!template){
  template=cutJacket(body,colour,crew,alpine);
  cache.set(style,template);
 }
 const jacket=new T.SkinnedMesh(template.clone(),woolMaterial(detail));
 jacket.name='Feldbluse';jacket.userData.bodyPart='body';
 jacket.castShadow=jacket.receiveShadow=true;jacket.frustumCulled=false;
 jacket.bind(body.skeleton,body.bindMatrix);
 return jacket;
}

function cutJacket(body:T.SkinnedMesh,colour:string,crew:boolean,alpine:boolean){
 const {grid,cut}=tailor('Feldbluse');
 // A turned collar slopes down at the front. Lapels run from the throat
 // towards the breast; their outer seam stays raised above the chest.
 const collar=[[.122,.100,1.451,.78],[.109,.088,1.475,1],[.089,.078,1.516,1.18],
  [.086,.076,1.521,1.28],[.081,.071,1.521,.66],[.052,.049,1.502,.5]];
 grid(60,collar.length-1,colour,(u,v,j)=>{
  const [w,d,y,shade]=collar[j],a=u*2*Math.PI;
  return [w*Math.sin(a),y-.01*Math.cos(a),-.021-d*Math.cos(a),shade];
 });
 const facing=[[.106,.084,1.495,.63],[.101,.083,1.509,.85],[.092,.078,1.529,.96],
  [.085,.078,1.534,1.21],[.074,.070,1.534,.78],[.056,.054,1.516,.55]];
 grid(64,facing.length-1,crew?'#25252a':'#303844',(u,v,j)=>{
  const [w,d,y,shade]=facing[j],a=u*2*Math.PI,c=Math.cos(a);
  return [w*Math.sin(a),y-.023*c-.003*Math.sin(3*a),-.021-d*c,shade];
 });
 for(const side of [-1,1]){
  const lapel=[[.057,1.518,-.074,.044],[.062,1.491,-.088,.067],[.067,1.457,-.128,.089],
   [.062,1.419,-.163,.068],[.036,1.376,-.192,.036],[.008,1.322,-.203,.003]];
  grid(10,lapel.length-1,colour,(u,v,j)=>{
   const [x,y,z,w]=lapel[j],fold=Math.sin(u*Math.PI);
   const piping=crew&&u>.88&&u<1;
   return [side*(x+w*(u-.5)),y+.014*(u-.5),z-.009*fold+.012*(u-.5),
    piping?2.45:.84+.43*fold+(u===0?.34:0)];
  });
 }
 const bind=fieldWebbing(body,grid,colour,crew,alpine);
 const geometry=cut();
 bind(geometry);
 return geometry;
}

export function coatScarf(detail?:T.Texture){
 const {grid,finish}=tailor('Wollschal',detail);
 grid(72,32,'#62634e',(u,v)=>{
  const a=u*Math.PI*2,t=v*Math.PI*9+1.4*Math.sin(a*2+v*5)+.6*Math.cos(3*a);
  const edge=Math.sin(v*Math.PI),ridge=.004*Math.sin(t);
  const w=.103-.026*v+.015*edge+ridge,d=.157-.081*v+ridge;
  return [Math.sin(a)*w,1.373+v*.170-.01*Math.cos(a)-.008*Math.sin(3*a)*edge,
   -.024-d*Math.cos(a),.84+.23*Math.sin(t)+.05*Math.cos(t*2)];
 });
 return finish();
}

// The field GLBs and the body atlas share one bind pose (metres). Their
// original sleeve lips extend beyond the wrist. Ease them inside the new
// cuff before the cloth solver takes a copy, keeping the original topology.
export function fitPeriodSleeves(geometry:T.BufferGeometry,categories?:number[],rig?:T.Bone[],trim=false){
 const p=geometry.getAttribute('position'),point=new T.Vector3();
 // The GLB shares its original weights. Give only the fitted instance a
 // private copy so a twisted sleeve cannot pull through the turned hem.
 if(rig){
  for(const name of ['skinIndex','skinWeight'])geometry.setAttribute(name,geometry.getAttribute(name).clone());
 }
 const distal=rig?.map(b=>b.name);
 const left=distal?.indexOf('lowerarm02.L')??-1,right=distal?.indexOf('lowerarm02.R')??-1;
 const indices=geometry.getAttribute('skinIndex'),weights=geometry.getAttribute('skinWeight');
 const wrist=new T.Vector3(.49715,1.10126,-.2106),axis=new T.Vector3(.06769,-.06438,-.09551).normalize();
 for(let i=0;i<p.count;i++){
  if(categories&&categories[i]!==0)continue;
  const x=p.getX(i);
  if(Math.abs(x)<.34||p.getY(i)<.92||p.getY(i)>1.24)continue;
  point.set(Math.abs(x),p.getY(i),p.getZ(i)).sub(wrist);
  const d=point.dot(axis);
  if(d<(rig&&!trim?-.158:-.128)||d>.08)continue;
  point.addScaledVector(axis,-d);
  if(point.lengthSq()>.011)continue;
  if(trim&&rig){
   // Imported hands share a surface with straps and an old cylindrical
   // wrist insert. Only tuck the insert and forearm-weighted lining.
   // The lining shares triangles with the palm. On the imported cuffs
   // both forearm joints together carry >= .551 of the sleeve but <= .541
   // of the glove. Taking only the strongest joint pulls isolated leather
   // vertices through the hand when the wrist bends.
   let forearm=0;
   for(let j=0;j<4;j++)if(distal![indices.getComponent(i,j)]?.startsWith('lowerarm'))forearm+=weights.getComponent(i,j);
   if(forearm<.545){
    const radius=point.length(),depth=Math.abs(d);
    if(!(Math.abs(depth-.029)<.0008&&Math.abs(radius-.036)<.0008||
         Math.abs(depth-.0241)<.0008&&Math.abs(radius-.041)<.0008))continue;
    point.multiplyScalar(.42).addScaledVector(axis,d*.44).add(wrist);
    p.setXYZ(i,Math.sign(x)*point.x,point.y,point.z);
    continue;
   }
  }
  const factor=rig&&!trim?T.MathUtils.smoothstep(d,-.158,-.047):T.MathUtils.smoothstep(d,-.128,-.018);
  const joint=x<0?left:right;
  if(joint>=0&&d>-.082){
   indices.setXYZW(i,joint,0,0,0);weights.setXYZW(i,1,0,0,0);
  }
  point.multiplyScalar(1-.56*factor).addScaledVector(axis,d-(d+.061)*factor).add(wrist);
  p.setXYZ(i,Math.sign(x)*point.x,point.y,point.z);
 }
}

// A fixed sleeve and a flexible glove share one draw. The last rows turn
// with the hand after weapon IK. Rotating a section as a whole keeps its
// volume even when the wrist bends sharply around a rifle stock.
export function fieldCuffs(bones:Map<string,T.Bone>,colour:string,detail?:T.Texture){
 const pieces:{mesh:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>;bend:()=>void}[]=[];
 for(const side of ['L','R']){
  const wrist=bones.get('wrist.'+side),forearm=wrist?.parent;
  if(!wrist||!(forearm instanceof T.Bone))continue;
  const axis=wrist.position.clone(),span=axis.length();
  if(span<.06)continue;
  axis.normalize();
  const knuckle=(digit:number)=>{
   const p=new T.Vector3();
   for(let b:T.Object3D|undefined|null=bones.get('finger'+digit+'-1.'+side);b&&b!==wrist;b=b.parent)p.add(b.position);
   return p;
  };
  const across=knuckle(2).sub(knuckle(5));
  if(across.lengthSq()<1e-6)across.set(1,0,0);
  const back=across.clone().cross(axis).normalize();
  if(!back.lengthSq())back.set(0,0,1).cross(axis).normalize();
  across.crossVectors(axis,back).normalize();
  const {grid,finish}=tailor('Ärmelbund',detail);
  const mirror=side==='L'?-1:1;
  // Turned wool, the two pressed ridges of the seam and the darker lining.
  const rows=[[-.158,.04,.8],[-.131,.064,1],[-.102,.067,1.06],[-.081,.061,.9],
   [-.069,.064,1.1],[-.059,.061,.88],[-.055,.055,.65],[-.054,.058,.97],
   [-.051,.059,1.16],[-.048,.057,.96],[-.026,.054,.93],[-.019,.054,1.09],
   [-.018,.053,.73],[-.016,.054,1.08],[-.014,.053,.99],[-.012,.051,.77],
   [-.013,.044,.51],[-.019,.037,.39],[-.032,.032,.38]];
  function edge(a:number){return .004*Math.cos(2*a+.5)+.003*mirror*Math.sin(a);}
  grid(40,rows.length-1,colour,(u,v,i)=>{
   const a=2*Math.PI*u,[offset,r,shade]=rows[i];
   const fold=.004*Math.sin(5*a+v*5)+.003*Math.cos(3*a-v*4)+.002*Math.sin(9*a-v*2);
   const radius=r+fold*(1-v)+.005*(1-v);
   return [Math.sin(a)*radius,span+offset+edge(a),Math.cos(a)*radius*(.94-.08*v),shade+fold*9];
  });
  // Sewn strap with a rolled edge and a recessed four-hole button.
  const strap=[[-.052,.057,.66],[-.05,.061,1.12],[-.047,.062,.92],
   [-.027,.058,.89],[-.024,.058,1.12],[-.022,.054,.62]];
  const angle=mirror*2.35;
  grid(18,strap.length-1,colour,(u,v,i)=>{
   const [y,r,s]=strap[i],a=angle+mirror*(u*1.35-.37+.14*(2*v-1)**2);
   return [Math.sin(a)*r,span+y+edge(a),Math.cos(a)*r*.9,s*(u===0||u===1?.71:1)];
  });
  const button=[[.009,.055,.5],[.009,.058,.95],[.008,.059,1.48],[.007,.059,1.2],[.006,.058,.86],[0,.058,.84]];
  grid(20,button.length-1,'#595448',(u,v,i)=>{
   const [r,h,s]=button[i],x=r*Math.sin(u*Math.PI*2),y=r*Math.cos(u*Math.PI*2);
   return [Math.sin(angle)*h+Math.cos(angle)*x,span-.037+edge(angle)+y,Math.cos(angle)*h-Math.sin(angle)*x,s];
  });
  for(const x of [-.002,.002])for(const y of [-.002,.002])grid(8,1,'#231f1c',(u,v)=>{
   const a=u*Math.PI*2,d=x+v*.0013*Math.sin(a);
   return [Math.sin(angle)*.0582+Math.cos(angle)*d,span-.037+edge(angle)+y+v*.0013*Math.cos(a),
    Math.cos(angle)*.0582-Math.sin(angle)*d,1];
  });
  // Axial offset, half width, half thickness, occlusion, wrist influence.
  const fold=[[-.048,.036,.03,.5,0],[-.033,.043,.036,.69,.08],[-.022,.046,.039,.84,.19],
   [-.017,.043,.036,.73,.31],[-.013,.045,.038,1,.41],[-.009,.044,.036,1.12,.52],
   [-.005,.041,.034,.79,.64],[0,.04,.033,.96,.78],[.005,.039,.031,1.07,.88],
   [.008,.04,.032,1.2,.95],[.011,.038,.03,.84,1],[.018,.033,.025,.92,1],[.024,.022,.014,.69,1]];
  const columns=32;
  grid(columns,fold.length-1,'#513929',(u,v,i)=>{
   const [y,w,h,s]=fold[i],a=u*2*Math.PI;
   const crease=Math.sin(5*a+v*6)+.5*Math.cos(3*a-v*8);
   return [(w+crease*.001)*Math.sin(a),span+y+.002*Math.cos(3*a),(h+crease*.001)*Math.cos(a),s+.045*crease];
  });
  const mesh=finish();
  mesh.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(across,axis,back));
  forearm.add(mesh);
  const g=mesh.geometry,p=g.getAttribute('position') as T.BufferAttribute,n=g.getAttribute('normal') as T.BufferAttribute;
  const count=fold.length*(columns+1),start=p.count-count;
  // Keep the same wrist influence if a live cuff is captured in flight.
  mesh.userData.cuffRows={start,columns:columns+1,weights:fold.map(row=>row[4])};
  const points=p.array.slice(start*3),normals=n.array.slice(start*3);
  const hand=wrist.quaternion;
  const inverse=mesh.quaternion.clone().invert(),local=new T.Quaternion(),turn=new T.Quaternion();
  const last=new T.Quaternion(),vec=new T.Vector3();
  g.boundingSphere=new T.Sphere(new T.Vector3(0,span-.056,0),.145);
  p.setUsage(T.DynamicDrawUsage);n.setUsage(T.DynamicDrawUsage);
  function bend(){
   if(last.equals(hand))return;
   last.copy(hand);
   local.copy(inverse).multiply(last).multiply(mesh.quaternion);
   for(let row=1;row<fold.length;row++){
    turn.identity().slerp(local,fold[row][4]);
    for(let col=0;col<=columns;col++){
     const i=row*(columns+1)+col;
     vec.fromArray(points,i*3);vec.y-=span;vec.applyQuaternion(turn);
     p.setXYZ(start+i,vec.x,vec.y+span,vec.z);
     vec.fromArray(normals,i*3).applyQuaternion(turn);
     n.setXYZ(start+i,vec.x,vec.y,vec.z);
    }
   }
   for(const attribute of [p,n]){
    attribute.clearUpdateRanges();attribute.addUpdateRange(start*3,count*3);
    attribute.needsUpdate=true;
   }
  }
  pieces.push({mesh,bend});
 }
 return {
  update(){for(const piece of pieces)piece.bend();},
  dispose(){
   for(const {mesh} of pieces){
    mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
   }
   pieces.length=0;
  }
 };
}
