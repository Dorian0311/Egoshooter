import * as T from 'three';

type Seam=(columns:number,rows:number,colour:string,point:(u:number,v:number,row:number)=>[number,number,number,number])=>void;
type Binding={point:T.Vector3,indices:number[],weights:number[]};
const circle=Math.PI*2;
const round=(x:number)=>Math.sign(x)*Math.sqrt(Math.abs(x));

// Transfer the barycentric weights of the actual tunic to the overlying
// webbing in bind space. Do this once, before the rig starts to move.
function tunic(body:T.SkinnedMesh){
 const {position,skinWeight,skinIndex}=body.geometry.attributes,index=body.geometry.index!;
 type Face={ids:number[],triangle:T.Triangle,box:T.Box3};
 const points:T.Vector3[]=[],byX=new Map<number,Face[]>(),byY=new Map<number,Face[]>();
 function insert(bins:Map<number,Face[]>,axis:'x'|'y',face:Face){
  const {min,max}=face.box;
  for(let i=Math.floor(64*min[axis]);i<=Math.floor(64*max[axis]);i++){
   const list=bins.get(i);
   if(list)list.push(face);else bins.set(i,[face]);
  }
 }
 const vertex=(i:number)=>points[i]??=new T.Vector3().fromBufferAttribute(position,i);
 for(let i=0;i<index.count;i+=3){
  const ia=index.getX(i),ib=index.getX(i+1),ic=index.getX(i+2);
  if(position.getY(ia)<.72||position.getY(ia)>1.59||Math.abs(position.getX(ia))>.29)continue;
  const a=vertex(ia),b=vertex(ib),c=vertex(ic);
  const box=new T.Box3().setFromPoints([a,b,c]).expandByScalar(.00001);
  const face={ids:[ia,ib,ic],triangle:new T.Triangle(a,b,c),box};
  insert(byX,'x',face);insert(byY,'y',face);
 }
 const ray=new T.Ray(),hit=new T.Vector3(),weights=new T.Vector3(),blend=new Map<number,number>();
 const spine=body.skeleton.bones.findIndex(b=>b.name==='spine01');
 function cast(x:number,y:number,z:number,dx:number,dy:number,dz:number):Binding{
  const point=new T.Vector3(x,y,z);
  ray.direction.set(-dx,-dy,-dz).normalize();
  ray.origin.copy(point).addScaledVector(ray.direction,-.32);
  let nearest=Infinity,chosen:Face|undefined;
  // The straps lie in constant-x sections and the belt in constant-y ones.
  const faces=dx===0?byX.get(Math.floor(64*x)):byY.get(Math.floor(64*y));
  for(const face of faces??[]){
   const {box,triangle:t}=face;
   if(!ray.intersectsBox(box)||!ray.intersectTriangle(t.a,t.b,t.c,false,hit))continue;
   const d=hit.distanceToSquared(ray.origin);
   if(d<nearest){chosen=face;nearest=d;point.copy(hit);}
  }
  if(!chosen||!chosen.triangle.getBarycoord(point,weights))
   return {point,indices:[spine,0,0,0],weights:[1,0,0,0]};
  blend.clear();
  for(let i=0;i<3;i++)for(let j=0;j<4;j++){
   const k=chosen.ids[i],joint=skinIndex.getComponent(k,j);
   const w=Math.max(0,weights.getComponent(i))*skinWeight.getComponent(k,j);
   if(w>0)blend.set(joint,(blend.get(joint)??0)+w);
  }
  const slots=[...blend].sort((a,b)=>b[1]-a[1]).slice(0,4);
  while(slots.length<4)slots.push([0,0]);
  const sum=slots.reduce((s,p)=>s+p[1],0);
  return {point,indices:slots.map(p=>p[0]),weights:slots.map(p=>p[1]/sum)};
 }
 return {cast,spine};
}

export function fieldWebbing(body:T.SkinnedMesh,grid:Seam,colour:string,crew:boolean,alpine:boolean){
 const {cast,spine}=tunic(body),indices:number[]=[],weights:number[]=[];
 const web=crew?'#443a31':'#797159',brass=crew?'#888777':'#9d8862';
 function sew(anchor:Binding,x:number,y:number,z:number,shade:number):[number,number,number,number]{
  indices.push(...anchor.indices);weights.push(...anchor.weights);
  return [x,y,z,shade];
 }
 const front=(x:number,y:number)=>cast(x,y,-.15,0,0,-1);
 const back=(x:number,y:number)=>cast(x,y,.1,0,0,1);

 // Use a continuous path over the shoulder. The row direction rolls
 // through the top of the sleeve, so a pitched clavicle carries both edges.
 const path:number[][]=[];
 for(let i=0;i<=12;i++)path.push([.101+.017*i/12,.985+.355*i/12,-.02,0,-1]);
 for(let i=1;i<=16;i++){
  const a=i*Math.PI/16;
  path.push([.118+.006*Math.sin(a),1.34,-.02,Math.sin(a),-Math.cos(a)]);
 }
 for(let i=1;i<=12;i++)path.push([.118-.033*i/12,1.34-.355*i/12,-.02,0,1]);
 for(const side of [-1,1]){
  grid(10,path.length-1,web,(u,v,j)=>{
   const [cx,y,z,dy,dz]=path[j],x=side*cx+(u-.5)*(crew?.033:.041);
   const anchor=cast(x,y,z,0,dy,dz),p=anchor.point;
   const edge=Math.min(u,1-u),rim=edge<.012?.001:edge<.13?.0042:.003;
   const lift=rim+.0015*Math.sin(Math.PI*u)+.0013*Math.sin(Math.PI*v);
   return sew(anchor,p.x,p.y+dy*lift,p.z+dz*lift,edge<.012?.43:edge<.13?1.57:1);
  });
  // The reinforced shoulder tab crosses under the webbing. The stud
  // follows the shoulder instead of staying fixed to the upper chest.
  const top=(x:number,z:number,rise:number,shade:number)=>{
   const anchor=cast(side*x,1.44,z,0,1,0),p=anchor.point;
   return sew(anchor,p.x,p.y+rise,p.z,shade);
  };
  grid(10,8,colour,(u,v)=>{
   const edge=Math.abs(2*v-1),taper=(1-u)**5;
   return top(.092+.087*u+.005*taper*edge,-.015+.018*(2*v-1)*(1-.32*taper),
    .001+.0018*Math.sin(v*Math.PI),edge>.96?.55:edge>.73?1.38:1);
  });
  grid(16,3,brass,(u,v)=>top(.099+.0055*(.1+.9*v)*Math.cos(circle*u),
   -.015+.0055*(.1+.9*v)*Math.sin(circle*u),.0058-.003*v*v,1.22-.57*v));
 }
 // Belt, with dark turned edges under the cartridge pouches.
 grid(72,6,'#4a3e2b',(u,v,j)=>{
  const x=Math.sin(circle*u),z=-Math.cos(circle*u);
  const anchor=cast(0,.944+.043*v,-.022,x,0,z),p=anchor.point;
  const lip=j===0||j===6?.001:j===1||j===5?.0064:.005;
  return sew(anchor,p.x+x*lip,p.y,p.z+z*lip,lip<.002?.4:lip>.006?1.46:1);
 });

 // A folded pocket flap with a raised edge and a low metal fastener.
 function pocket(x:number,y:number,w:number,h:number,depth:number,dye:string){
  const anchor=front(x,y),z=anchor.point.z;
  const dx=(front(x+w*.47,y).point.z-front(x-w*.47,y).point.z)/.94;
  const dy=(front(x,y+h*.47).point.z-front(x,y-h*.47).point.z)/.94;
  const surface=(a:number,b:number,d:number,t:number)=>sew(anchor,x+w*a,y+h*b,z+a*dx+b*dy-d,t);
  grid(16,6,dye,(u,v,j)=>{
   const a=round(Math.cos(circle*u)),b=round(Math.sin(circle*u));
   const width=j===0||j===6?.03:j===1||j===5?.95:1;
   return surface(a*width*.5,v-.5,depth*(b*width*.58+.35),.86+.12*width+.06*Math.cos(4*circle*u));
  });
  grid(8,5,dye,(u,v,j)=>{
   const edge=Math.abs(u-.5)*2;
   return surface((u-.5)*1.02,.52-.29*v+.074*v*edge,depth*(j===0?.12:.995-.16*edge**4)+.003*Math.sin(v*Math.PI),
    j===0||j===5?.56:j===4?1.32:1.04);
  });
  grid(10,2,brass,(u,v)=>surface(.004*Math.cos(u*circle)*(.12+.88*v)/w,.305+.004*Math.sin(u*circle)*(.12+.88*v)/h,
   depth+.0045-.002*v*v,1.19-.53*v));
 }
 for(const side of [-1,1]){
  pocket(side*.081,1.146,.107,.116,.016,colour);
  pocket(side*.104,.89,.093,.083,.018,colour);
  for(let i=0;i<3;i++)pocket(side*(.054+.042*i),1.002,.04,.081,.039,crew?'#453b2d':'#8c8566');
 }
 const buckle=front(0,.965);
 grid(10,6,brass,(u,v)=>{
  const rim=u<.12||u>.88||v<.18||v>.82;
  return sew(buckle,(u-.5)*.064,.965+(v-.5)*.038,buckle.point.z-(rim?.011:.008),rim?1.1:.48);
 });

 // A full rear pouch hangs by two loops. Its outward face tilts with
 // the belt, but the flap, gusset and fastener keep their volume.
 const hanger=back(.086,.975),p=hanger.point;
 const width=crew?.066:.091,height=crew?.073:.094,depth=crew?.038:.049;
 const canvas=crew?'#676652':alpine?'#48514c':'#78775d';
 function bag(x:number,y:number,z:number,shade:number){
  const turn=-.31*x-.067*y;
  return sew(hanger,p.x+x+.07*y+.18*z,p.y+.006+y-.07*x,p.z+z+turn,shade);
 }
 for(const s of [-1,1])grid(5,6,web,(u,v)=>{
  const a=v*Math.PI;
  return bag(s*.51*width+(u-.5)*.021,.067*v-.035,.008+.021*Math.sin(a),.75+.43*Math.sin(Math.PI*u));
 });
 grid(36,16,canvas,(u,v,j)=>{
  const x=round(Math.cos(u*circle)),z=round(Math.sin(u*circle));
  const size=j===0||j===16?.018:j===1||j===15?.84:j===2||j===14?.97:1;
  const pleat=.0016*Math.sin(u*circle*5+Math.sin(v*7))+.0012*Math.cos(v*18+x*5);
  const edge=Math.abs(Math.abs(x)-.885)<.05;
  return bag((width*size+pleat)*x,(2*v-1)*height,.68*depth+(depth*size+pleat)*z,
   (edge?.76:1)*(.87+pleat*62+.12*size));
 });
 grid(24,11,canvas,(u,v,j)=>{
  const x=2*u-1,fold=j===0?-.12:j===1?.4:j===2?.94:j===3?1.41:1.75;
  const t=Math.max(0,(j-3)/8);
  return bag(width*x*(1-.042*t),(1.05-.23*Math.pow(Math.abs(x),5)-.72*t+.15*x*x*t)*height,
   depth*(fold-.29*x**4)+.003*Math.sin(t*Math.PI),j===11?.45:j===10?1.55:.91+.14*Math.sin(Math.PI*v));
 });
 grid(8,10,web,(u,v,j)=>{
  const fold=j===0?1.44:j<6?1.88:1.78;
  return bag(.022*(u-.5),height*(.84-v*1.27),depth*fold+.002*Math.sin(u*Math.PI),u===0||u===1?.42:1.13);
 });
 grid(16,6,brass,(u,v)=>bag(.009*(1-.92*v)*round(Math.cos(circle*u)),height*.08+.008*(1-.92*v)*round(Math.sin(circle*u)),
  1.81*depth+.006*Math.sin(Math.PI*v*.72),.58+.57*v));

 if(alpine){
  const rolled=back(0,1.202);
  function blanket(x:number,r:number,a:number,dye:number){
   return sew(rolled,x,1.202+Math.sin(a)*r,rolled.point.z+.054+Math.cos(a)*r,dye);
  }
  grid(32,26,'#606257',(u,v)=>{
   const a=u*circle,x=(v-.5)*.296;
   const folds=.0014*Math.sin(a*7+Math.sin(v*8))+.001*Math.sin(17*v+a*3);
   const tight=Math.max(0,1-Math.abs(Math.abs(x)-.093)/.023);
   return blanket(x,.058+folds-tight*.0035,a,.96+folds*41-.12*tight);
  });
  for(const s of [-1,1]){
   // Spiral rolls catch light all the way to the recessed centre.
   grid(96,4,'#606257',(u,v,j)=>blanket(s*(.146+.0035*Math.sin(Math.PI*v)+.002*u),
    .001+.046*u+.011*v,5*circle*u,j===0?.37:j===4?.57:1.06));
   grid(32,6,web,(u,v,j)=>blanket(s*.093+(v-.5)*.026,.059+.0018*Math.sin(v*Math.PI),
    u*circle,j===0||j===6?.47:j===1||j===5?1.25:1));
  }
 }
 return (g:T.BufferGeometry)=>{
  const count=g.getAttribute('position').count*4;
  const joints=new Uint16Array(count),influence=new Float32Array(count);
  // Collar and lapels are on the upper chest. The remaining panels
  // have their own fitted joint weights in construction order.
  for(let i=0;i<count-indices.length;i+=4){joints[i]=spine;influence[i]=1;}
  joints.set(indices,count-indices.length);influence.set(weights,count-weights.length);
  g.setAttribute('skinIndex',new T.BufferAttribute(joints,4));
  g.setAttribute('skinWeight',new T.BufferAttribute(influence,4));
 };
}
