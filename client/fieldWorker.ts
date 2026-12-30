import {contactSolver} from './fieldContact';
import {solvePose,type Packet,type Reply} from './fieldPose';

const patterns=new Map<number,ReturnType<typeof contactSolver>>();
self.onmessage=({data:{frame,start,items}}:MessageEvent<Packet>)=>{
 const buffers=items.map(job=>{
  if(job.kind==='pose')solvePose(job.data,job.slots,job.reuse);
  else{
   if(job.cut)patterns.set(job.id,contactSolver(job.cut));
   const solve=patterns.get(job.id);
   if(!solve)throw new Error('Missing uniform contact pattern');
   solve(job.data,job.pose);
  }
  return job.data;
 });
 const reply:Reply={frame,start,buffers};
 self.postMessage(reply,{transfer:buffers.map(b=>b.buffer)});
};
self.postMessage('ready');
