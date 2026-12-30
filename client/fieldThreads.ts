import type * as T from 'three';
import type {ContactCut,ContactPose} from './fieldContact';
import {capturePose,type Packet,type Reply,type Work} from './fieldPose';

export type FieldRig={roots:T.Bone[];threads?:FieldThreads};
export const fieldRigs=new WeakMap<T.Group,FieldRig>();
type Buffer=Float32Array|Float64Array;
type Job={work:Work;apply:(data:Buffer)=>void;fallback?:()=>void};
type Lane={worker:Worker;ready:boolean;cuts:WeakMap<ContactCut,number>;jobs:Job[];sent:number;busy:number};
const spawn=()=>new Worker(new URL('./fieldWorker.ts',import.meta.url),{type:'module'});

// One frame in flight. Jobs own only scratch copies. Never detach a live
// geometry attribute or advance animation state a second time on recovery.
export class FieldThreads{
 private lanes:Lane[]=[];
 private failed=false;
 private frame=0;
 private cursor=0;
 private clothCursor=0;
 private nextCut=0;
 private waitedFrom=0;
 private pending?:()=>void;
 private deferred:(()=>void)[]=[];
 private timer?:ReturnType<typeof setTimeout>;
 private buffers=new WeakMap<Float32Array,Float32Array>();
 private prepared:NonNullable<ReturnType<typeof capturePose>>['branch'][]=[];
 private hidden:T.Bone[]=[];
 readonly stats={threads:0,poses:0,contacts:0,fallbackFrames:0,frames:0,waitMs:0};
 constructor(private readonly create=spawn){}
 get waiting(){return !!this.pending;}
 begin(count:number,closeUniforms=false){
  // Three nearby field jackets already keep all lanes busy with cloth
  // contact. Preserve the larger threshold for distant pose batches.
  if(this.failed||count<(closeUniforms?3:8))return;
  if(!this.lanes.length){
   const n=Math.min(3,(globalThis.navigator?.hardwareConcurrency??4)-1);
   if(n<1||typeof Worker==='undefined'&&this.create===spawn)return;
   try{
    for(let i=0;i<n;i++){
     const worker=this.create(),lane:Lane={worker,ready:false,cuts:new WeakMap(),jobs:[],sent:0,busy:0};
     this.lanes.push(lane);
     worker.onmessage=({data}:MessageEvent<Reply|'ready'>)=>{
      if(data==='ready'){lane.ready=true;return;}
      if(data.frame!==this.frame||!lane.busy)return;
      lane.busy--;
      if(!this.pending)return;
      if(data.start+data.buffers.length>lane.jobs.length){this.stop();return;}
      for(let j=0;j<data.buffers.length;j++){
       const job=lane.jobs[data.start+j];
       job.apply(data.buffers[j]);job.fallback=undefined;
       if(job.work.kind==='pose')this.stats.poses++;else this.stats.contacts++;
      }
      if(this.lanes.every(other=>!other.busy))this.flush();
     };
     worker.onerror=worker.onmessageerror=()=>this.stop();
    }
   }catch{this.stop();}
   return;
  }
  if(this.lanes.some(l=>!l.ready||l.busy))return;
  this.frame++;this.cursor=this.clothCursor=0;
  this.stats.threads=this.lanes.length;
  return this;
 }
 contact(cut:ContactCut,data:Float32Array,pose:ContactPose,fallback:()=>number){
  if(this.failed){fallback();return;}
  const lane=this.lanes[this.clothCursor++%this.lanes.length];
  let id=lane.cuts.get(cut);
  const pattern=id===undefined?cut:undefined;
  if(id===undefined)lane.cuts.set(cut,id=++this.nextCut);
  const copy=this.buffers.get(data)??new Float32Array(data.length);
  copy.set(data);this.buffers.delete(data);
  lane.jobs.push({work:{kind:'cloth',data:copy,pose,id,cut:pattern},fallback,apply:result=>{
   data.set(result);this.buffers.set(data,result as Float32Array);
  }});
  this.send(lane);
 }
 pose(root:T.Bone,proxy?:T.SkinnedMesh,animatedAt?:number){
  if(this.failed)return;
  const input=capturePose(root,proxy,animatedAt);
  if(!input)return;
  const {data,branch}=input;
  const lane=this.lanes[this.cursor++%this.lanes.length];
  lane.jobs.push({work:{kind:'pose',data,slots:input.slots,reuse:input.reuse},apply:result=>{
   branch.ready=branch.buffer=result as Float64Array;
   this.prepared.push(branch);
  }});
  if(lane.jobs.length-lane.sent>=5)this.send(lane);
 }
 // Send contacts as soon as the garment is posed. Group joint hierarchies
 // to overlap worker calculations with later actors and limit IPC overhead.
 private send(lane:Lane){
  if(lane.jobs.length===lane.sent)return;
  const items=lane.jobs.slice(lane.sent).map(j=>j.work);
  const packet:Packet={frame:this.frame,start:lane.sent,items};
  try{
   lane.worker.postMessage(packet,items.map(w=>w.data.buffer));
   lane.busy++;
   lane.sent=lane.jobs.length;
  }catch{
   for(const entry of this.lanes)for(const job of entry.jobs)job.fallback?.();
   this.stop();
  }
 }
 launch(){
  for(const lane of this.lanes)this.send(lane);
 }
 finish(draw:()=>void){
  this.launch();
  if(!this.lanes.some(l=>l.jobs.length)){draw();return;}
  this.pending=draw;
  this.waitedFrom=performance.now();
  this.timer=setTimeout(()=>this.flush(),32);
 }
 // Keep network updates in arrival order while the current pose is in flight.
 // The next animation frame is only requested after draw has completed.
 afterDraw(update:()=>void,immediate=false){
  if(immediate)this.flush();
  if(this.pending)this.deferred.push(update);else update();
 }
 // A worker failure or deadline must not mix two poses.
 // Complete only unfinished lanes and ignore their late messages.
 flush(){
  const draw=this.pending;
  if(!draw)return;
  this.pending=undefined;
  clearTimeout(this.timer);
  this.stats.frames++;
  this.stats.waitMs+=performance.now()-this.waitedFrom;
  if(this.lanes.some(l=>l.busy))this.stats.fallbackFrames++;
  for(const lane of this.lanes){
   for(const job of lane.jobs)job.fallback?.();
   lane.jobs.length=lane.sent=0;
  }
  // Three updates transforms independently of visibility. Skip colour and
  // shadow traversal only in joint trees containing no drawable attachments.
  for(const branch of this.prepared){
   const root=branch.bones[0];
   if(root.visible&&branch.attachments.every(({node})=>
     (node.type==='Object3D'||node.type==='Group')&&node.children.length===0)){
    root.visible=false;
    this.hidden.push(root);
   }
  }
  try{draw();}finally{
   for(const root of this.hidden)root.visible=true;
   this.hidden.length=0;
   for(const branch of this.prepared)branch.ready=undefined;
   this.prepared.length=0;
   for(const update of this.deferred)update();
   this.deferred.length=0;
  }
 }
 private stop(){
  this.failed=true;
  this.flush();
  for(const lane of this.lanes)lane.worker.terminate();
  this.lanes.length=0;
  this.stats.threads=0;
 }
 dispose(){
  this.pending=undefined;clearTimeout(this.timer);
  this.deferred.length=0;
  this.stop();
 }
}
