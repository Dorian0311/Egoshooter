import * as T from 'three';
import type {GameEvent,Player} from '../shared/game';
import {isCrawling} from '../shared/injuries';
import {SHOTGUN_ID} from '../shared/weapons';
import {ground,type Box,type World} from '../shared/world';
import {isTimeTravel} from '../shared/combatMaps';
import {nearbyBoxes} from '../shared/boxIndex';
import {terrainHeight} from '../shared/terrain';
import {millBloodAtlas,millBloodMaterial} from './millBloodAtlas';
import {millSurfaces} from './millBloodContact';
import type {GoreLevel} from './gameSettings';

const up=new T.Vector3(0,1,0),normal=new T.Vector3(0,0,1);
type Flow={index:number;age:number;duration:number;start:number;end:number};
const heading=(dx:number,dz:number)=>Math.atan2(-dx,-dz);
const pick=(start:number,count:number)=>start+Math.floor(Math.random()*count);

const spread={Normal:.64,Brutal:.82,Extrem:1,Overkill:1.24};
export function createBloodTrails(scene:T.Scene,world:World,level:()=>GoreLevel=()=>'Extrem',
 wound?:(id:string,life:number,part:string)=>T.Object3D|undefined,paving?:T.MeshStandardMaterial){
 const age={value:0};
 const map=millBloodAtlas(),material=millBloodMaterial(map,age,paving),surfaces=millSurfaces(world);
 const period=isTimeTravel(world.id),slope=new T.Vector3();
 const at=new T.Vector3(),face=new T.Vector3(),from=new T.Vector3(),ray=new T.Vector3(),clip=new T.Vector4();
 const pose=new T.Object3D(),matrix=new T.Matrix4();
 function prints(pool:boolean,limit:number){
  const geometry=new T.PlaneGeometry();
  const tiles=new T.InstancedBufferAttribute(new Float32Array(limit*4),4).setUsage(T.DynamicDrawUsage);
  const edges=new T.InstancedBufferAttribute(new Float32Array(limit*4),4).setUsage(T.DynamicDrawUsage);
  const times=new T.InstancedBufferAttribute(new Float32Array(limit),1).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('millTile',tiles);geometry.setAttribute('millClip',edges);geometry.setAttribute('millPlaced',times);
  const mesh=new T.InstancedMesh(geometry,material,limit);
  mesh.receiveShadow=true;
  mesh.name=pool?'blood-pools':'blood-spray';mesh.frustumCulled=false;mesh.visible=false;
  mesh.count=0;mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);scene.add(mesh);
  const flowing=new Map<number,Flow>(),finalSize=pool?new Float32Array(limit*16):undefined;
  let cursor=0;
  function add(at:T.Vector3,face:T.Vector3,angle:number,width:number,height:number,tile:number,box?:Box){
   if(period&&!box&&face===up&&world.id==='frontline'){
    const {x,y,z}=at,h=terrainHeight(x,z,world);
    if(Math.abs(y-h)<.01)face=slope.set(h-terrainHeight(x+.12,z,world),.12,h-terrainHeight(x,z+.12,world)).normalize();
   }
   const index=cursor;cursor=(cursor+1)%limit;mesh.count=Math.min(limit,mesh.count+1);mesh.visible=true;
   const factor=spread[level()];
   width*=factor;height*=factor;
   const wallRun=tile>=4&&tile<8;
   const lift=box?.kind==='millWall'&&at.y<2.5?.046:.003;
   pose.position.copy(at).addScaledVector(face,lift);
   if(wallRun)pose.position.y-=height*.145;
   pose.quaternion.setFromUnitVectors(normal,face);pose.rotateZ(angle);pose.scale.set(width,height,1);
   pose.updateMatrix();
   surfaces.bounds(at,face,box,Math.hypot(width,height)*.5,clip);
   flowing.delete(index);
   if(finalSize){
    pose.matrix.toArray(finalSize,index*16);
    pose.scale.set(width*.14,height*.14,1);pose.updateMatrix();
    flowing.set(index,{index,age:0,duration:2.55+Math.random()*1.34,start:0,end:0});
   }else if(wallRun){
    const lower=Math.max(clip.y,pose.position.y-height*.51);
    clip.y=Math.max(lower,at.y-height*.137);
    if(clip.y>lower)flowing.set(index,{index,age:0,duration:1.75+Math.random()*1.6,start:clip.y,end:lower});
   }
   edges.setXYZW(index,clip.x,clip.y,clip.z,clip.w);edges.needsUpdate=true;
   tiles.setXYZW(index,tile,Math.random()>.5?1:-1,.72+Math.random()*.61,pool?1:.76+Math.random()*.24);
   times.setX(index,age.value);times.needsUpdate=true;
   tiles.needsUpdate=true;
   mesh.setMatrixAt(index,pose.matrix);mesh.instanceMatrix.needsUpdate=true;
  }
  return {
   mesh,add,
   update(dt:number){
    if(!flowing.size)return;
    for(const entry of flowing.values()){
     const index=entry.index;
     entry.age+=dt;
     const t=Math.min(1,entry.age/entry.duration);
     if(finalSize){
      matrix.fromArray(finalSize,index*16);
      const scale=.14+.86*(1-(1-t)**3);
      matrix.scale(pose.scale.set(scale,scale,1));mesh.setMatrixAt(index,matrix);
     }else edges.setY(index,T.MathUtils.lerp(entry.start,entry.end,1-(1-t)**2));
     if(t>=1)flowing.delete(index);
    }
    if(finalSize)mesh.instanceMatrix.needsUpdate=true;else edges.needsUpdate=true;
   },
   clear(){mesh.visible=false;cursor=mesh.count=0;flowing.clear();},
   dispose(){mesh.removeFromParent();geometry.dispose();mesh.dispose();flowing.clear();},
  };
 }
 const spray=prints(false,224),pools=prints(true,48);
 const lastDrop=new Map<string,{spot:T.Vector3;life:number;spacing:number}>(),present=new Set<string>();
 let tracked:Player[]=[];
 function surface(x:number,z:number,height=0){
  if(period){
   const nearby=nearbyBoxes(world.boxes,x,z,x,z);
   let y=ground(x,z,world,nearby);
   for(const b of nearby){
    if(Math.abs(x-b.x)>b.w*.5||Math.abs(z-b.z)>b.d*.5||b.kind==='rock')continue;
    const top=b.y+b.h*.5;
    if(top<=height+.12&&top>y)y=top;
   }
   if(y===0&&world.buildings.some(b=>Math.abs(x-b.x)<b.w*.5&&Math.abs(z-b.z)<b.d*.5))y=.04;
   return at.set(x,y,z);
  }
  let y=0;
  for(const b of world.buildings)if(Math.abs(x-b.x)<b.w/2&&Math.abs(z-b.z)<b.d/2){y=.04;break;}
  return at.set(x,y,z);
 }
 function deposit(contact:T.Vector3,velocity:T.Vector3,size:number,normal=up,box?:Box){
  if(normal.y<0)return;
  const tangent=normal.y?Math.hypot(velocity.x,velocity.z):0;
  const r=.092+size*.16;
  spray.add(box?contact:surface(contact.x,contact.z,contact.y),normal,normal.y?heading(velocity.x,velocity.z):0,
   r,r*(1.1+Math.min(1.9,tangent*.3)),pick(12,2),box);
 }
 return {
  batches:[spray.mesh,pools.mesh] as const,trace:surfaces.trace,deposit,
  follow(event:GameEvent){
   const initial=tracked.find(p=>p.id===event.target);
   if(!initial)return;
   const {x,y,z,life,id}=initial;
   const offset=new T.Vector3(),source=event.point;
   let last=-1,attached=false;
   return (point:T.Vector3,delay:number)=>{
    for(const p of tracked)if(p.id===id&&p.life===life){
     // Sample each pulse once. The emitter turns and falls with the
     // particular shoulder, thigh or collar that produced this burst.
     if(last!==delay){
      last=delay;
      const joint=event.bodyPart&&wound?.(id,life,event.bodyPart);
      attached=!!joint&&joint.visible&&!!source;
      if(joint&&source&&attached){
       joint.getWorldPosition(offset);
       offset.x-=source[0];offset.y-=source[1];offset.z-=source[2];
      }
     }
     if(attached){point.add(offset);return;}
     point.x+=p.x-x;point.z+=p.z-z;
     point.y=Math.max(p.y+.06,point.y+p.y-y-(p.hp?0:3.4*delay*delay));
     break;
    }
   };
  },
  impact(event:GameEvent,direction:T.Vector3,target?:Pick<Player,'x'|'z'|'yaw'|'uniform'>&Partial<Pick<Player,'y'|'kind'>>){
   if(!event.point)return;
   const [x,y,z]=event.point,angle=heading(direction.x,direction.z);
   const severe=event.type==='sever'||event.weapon===SHOTGUN_ID||event.trauma==='abdomen';
   if(event.type==='kill'){
    // The articulated fall pivots about the heels. Place the pool under the torso.
    const reach=target?.uniform.startsWith('foundry-')||period&&target?.kind!=='resident'?(event.hitZone==='head'?1.38:1.04):0;
    const pool=target&&reach?surface(target.x+Math.sin(target.yaw)*reach,target.z+Math.cos(target.yaw)*reach,target.y):surface(x,z,target?.y??y);
    pools.add(pool,up,angle+Math.random(),(severe?2.86:2.15)+Math.random()*.36,1.56+Math.random()*.45,pick(8,4));
   }else if(event.type==='hit'||event.type==='sever'){
    const reach=(severe?1.52:event.hitZone==='head'?1.2:.81)*(.83+Math.random()*.34);
    from.set(x,y,z);ray.copy(direction).normalize();
    at.copy(ray);at.y-=.11;at.setLength(severe?6.6:5).add(from);
    const box=surfaces.trace(from,at,face);
    if(box&&face.y===0&&at.y>0){
     const height=(severe?2.65:1.85)*(.8+Math.random()*.28);
     spray.add(at,face,0,height*(.76+Math.random()*.31),height,pick(4,4),box);
    }
    // Stop the projected centre short of the receiving wall. Do not lay a
    // floor decal behind a thin wall or inside a steel bin.
    const advance=Math.min(reach*.74,box?Math.max(0,from.distanceTo(at)-.06):Infinity);
    spray.add(surface(x+ray.x*advance,z+ray.z*advance,target?.y??y),up,angle+.18*(Math.random()-.5),
     reach*(1.65+Math.random()*.65),reach*3.12,pick(0,4));
    if(event.type==='sever')pools.add(surface(x,z,target?.y??y),up,angle,.93+Math.random()*.45,.68+Math.random()*.37,pick(8,4));
   }
  },
  track(players:Player[]){
   tracked=players;
   present.clear();
   for(const p of players){
    if(!p.connected||!p.hp||!p.injuries.bleeding)continue;
    present.add(p.id);
    const last=lastDrop.get(p.id),drag=isCrawling(p);
    const dx=p.x-(last?.spot.x??p.x),dz=p.z-(last?.spot.z??p.z),move=Math.hypot(dx,dz);
    if(last?.life===p.life&&move<last.spacing)continue;
    const continuous=last?.life===p.life&&move<1.85;
    const angle=continuous?heading(dx,dz):p.yaw;
    if(drag&&continuous){
     spray.add(surface(p.x-dx*.5,p.z-dz*.5,p.y),up,angle,.31+Math.random()*.23,move*1.63,pick(14,2));
    }else{
     spray.add(surface(p.x+(Math.random()-.5)*.23,p.z+(Math.random()-.5)*.23,p.y),up,angle,.23+Math.random()*.24,.44+Math.random()*.32,pick(12,2));
    }
    const next=last??{spot:new T.Vector3(),life:p.life,spacing:0};
    next.spot.set(p.x,0,p.z);next.life=p.life;next.spacing=drag?.26:.34+Math.random()*.39;
    lastDrop.set(p.id,next);
   }
   for(const id of lastDrop.keys())if(!present.has(id))lastDrop.delete(id);
  },
  update(dt:number){if(dt>0&&Number.isFinite(dt)){age.value+=dt;pools.update(dt);spray.update(dt);}},
  clear(){pools.clear();spray.clear();lastDrop.clear();present.clear();tracked=[];age.value=0;},
  dispose(){pools.dispose();spray.dispose();map.dispose();material.dispose();lastDrop.clear();present.clear();tracked=[];},
 };
}
