import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {FieldThreads} from '../client/fieldThreads';
import {applyPreparedPose,capturePose,preparedPalette,solvePose,type Packet,type Reply} from '../client/fieldPose';
import {writeFieldPalette} from '../client/fieldBatch';
import {contactSolver,type ContactCut} from '../client/fieldContact';

function harness(){
 const replies:(()=>void)[]=[],workers:Worker[]=[];
 const pool=new FieldThreads(()=>{
  const worker={
   postMessage(message:Packet,transfer:Transferable[]){
    const {frame,start,items}=structuredClone(message,{transfer});
    replies.push(()=>{
     const buffers=items.map(job=>{
      if(job.kind==='pose')solvePose(job.data,job.slots,job.reuse);
      else contactSolver(job.cut!)(job.data,job.pose);
      return job.data;
     });
     const reply:Reply={frame,start,buffers};
     worker.onmessage?.({data:reply} as MessageEvent);
    });
   },
   terminate(){}
  } as Worker;
  workers.push(worker);return worker;
 });
 assert.equal(pool.begin(1),undefined);
 assert.equal(workers.length,0);
 assert.equal(pool.begin(32),undefined);
 for(const w of workers)w.onmessage?.({data:'ready'} as MessageEvent);
 assert.equal(pool.begin(32),pool);
 return {pool,workers,replies};
}

function cloth(pool:FieldThreads){
 const cut:ContactCut={bones:[0],indices:new Uint32Array([0,1]),offsets:new Uint32Array([0,2,4]),
  duplicates:new Uint32Array([2,0]),rest:new Float32Array([-.04,0,0,.04,0,0]),
  freedom:new Float32Array([1,1]),influences:new Float64Array([0,1,0,1])};
 const leg={start:new T.Vector3(1,1,1),axis:new T.Vector3(0,1,0),inverseLengthSq:1};
 const pose={thighs:[leg,leg],amount:1,palette:Float64Array.from(new T.Matrix4().elements)};
 const data=new Float32Array([-.002,0,0,.002,0,0,0,0,0]),expected=data.slice();
 const solve=contactSolver(cut);
 assert.equal(solve(expected,pose),2);
 pool.contact(cut,data,pose,()=>solve(data,pose));
 return {data,expected};
}

test('a small field squad can finish its jackets before consuming a queued event',()=>{
 const {pool,replies}=harness();
 assert.equal(pool.begin(3),undefined);
 assert.equal(pool.begin(2,true),undefined);
 assert.equal(pool.begin(3,true),pool);
 const {data,expected}=cloth(pool);
 const order:string[]=[];
 pool.finish(()=>order.push('draw'));
 assert.equal(pool.waiting,true);
 pool.afterDraw(()=>order.push('event'));
 assert.deepEqual(order,[]);
 for(const answer of replies)answer();
 assert.equal(pool.waiting,false);
 assert.equal(pool.stats.fallbackFrames,0);
 assert.deepEqual(data,expected);
 assert.deepEqual(order,['draw','event']);
 pool.dispose();
});

test('the same frame receives exact animated matrices and resolved cloth in either reply order',()=>{
 const {pool,replies}=harness();
 const origin=new T.Group(),root=new T.Bone(),elbow=new T.Bone(),wrist=new T.Bone();
 const socket=new T.Object3D();socket.name='RifleSocket';socket.position.z=.29;
 origin.add(root);root.add(elbow);elbow.add(wrist,socket);
 origin.position.set(1,-2,3);origin.rotation.y=.94;
 root.rotation.x=.21;root.scale.set(1,.8,1);
 elbow.rotation.z=.87;elbow.position.y=.6;wrist.position.x=-.26;
 origin.updateMatrixWorld(true);
 const joints=[root,elbow,wrist,socket],expected=joints.map(b=>[b.matrix.clone(),b.matrixWorld.clone()]);
 const sample=cloth(pool);
 const proxy=new T.SkinnedMesh(new T.BufferGeometry(),new T.MeshStandardMaterial());
 proxy.bind(new T.Skeleton([wrist,root]),new T.Matrix4().makeTranslation(-.2,.7,1));
 const reference=new Float32Array(24);
 proxy.skeleton.boneInverses[0].makeRotationY(.5);
 writeFieldPalette(reference,0,proxy,new T.Matrix4());
 pool.pose(root,proxy);
 for(const b of joints){b.matrix.identity();b.matrixWorld.identity();}
 let draws=0;
 pool.finish(()=>{
  draws++;
  assert.equal(applyPreparedPose(root),true);
  assert.deepEqual(preparedPalette(proxy),reference);
  joints.forEach((b,i)=>{
   assert.ok(b.matrix.equals(expected[i][0]));
   assert.ok(b.matrixWorld.equals(expected[i][1]));
  });
  assert.deepEqual(sample.data,sample.expected);
 });
 pool.afterDraw(()=>assert.equal(draws,1));
 assert.equal(draws,0);
 for(const answer of replies.reverse())answer();
 assert.equal(draws,1);
 assert.equal(applyPreparedPose(root),false);
 assert.equal(preparedPalette(proxy),undefined);
 proxy.skeleton.dispose();proxy.geometry.dispose();proxy.material.dispose();
 assert.equal(pool.stats.poses,1);
 assert.equal(pool.stats.contacts,1);
 assert.equal(pool.stats.fallbackFrames,0);
 pool.dispose();
});

test('distant animation reuses only the local pose, while moving all joints and preserving attachments',()=>{
 const {pool,replies}=harness();
 const origin=new T.Group(),root=new T.Bone(),arm=new T.Bone(),socket=new T.Group();
 origin.add(root);root.add(arm);arm.add(socket);
 root.rotation.y=.35;arm.position.set(.13,.41,-.04);socket.position.x=.15;
 function frame(time:number,reuse:boolean,hidden:boolean){
  origin.updateMatrixWorld(true);
  const expected=socket.matrixWorld.clone();
  const pose=capturePose(root,undefined,time)!;
  assert.equal(pose.reuse,reuse);
  solvePose(pose.data,pose.slots,pose.reuse);
  pose.branch.ready=pose.branch.buffer=pose.data;
  assert.ok(applyPreparedPose(root));
  pose.branch.ready=undefined;
  assert.ok(socket.matrixWorld.equals(expected));
  pool.pose(root,undefined,time);
  pool.finish(()=>{
   assert.equal(root.visible,!hidden);
   assert.ok(applyPreparedPose(root));
   assert.ok(socket.matrixWorld.equals(expected));
  });
  replies.shift()!();
  assert.ok(root.visible);
 }
 frame(12,false,true);
 assert.equal(pool.begin(32),pool);
 origin.position.x=2;origin.rotation.z=.44;
 frame(12,true,true);
 assert.equal(pool.begin(32),pool);
 arm.rotation.z=-.42;
 const prop=new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial());
 socket.add(prop);
 frame(24,false,false);
 prop.geometry.dispose();prop.material.dispose();
 pool.dispose();
});

test('interrupted worker frames recover once and late messages cannot replace a newer pose',()=>{
 const {pool,replies}=harness();
 const {data,expected}=cloth(pool);
 let draws=0;
 pool.finish(()=>draws++);
 const order:number[]=[];
 pool.afterDraw(()=>order.push(1));
 pool.afterDraw(()=>order.push(2),true);
 assert.deepEqual(order,[1,2]);
 assert.deepEqual(data,expected);
 assert.equal(pool.begin(32),undefined);
 data.fill(7);
 for(const answer of replies)answer();
 assert.equal(draws,1);assert.ok(data.every(v=>v===7));
 assert.equal(pool.begin(32),pool);
 const next=cloth(pool);
 pool.finish(()=>draws++);
 pool.dispose();
 replies.at(-1)!();
 assert.equal(draws,1);assert.notDeepEqual(next.data,next.expected);
});

test('28 distant poses in full and partial packets join the same frame exactly once',()=>{
 const {pool,replies,workers}=harness();
 const origin=new T.Group();
 const roots=Array.from({length:28},(_,index)=>{
  const root=new T.Bone();
  origin.add(root);root.position.set(index,1,index*.1);
  pool.pose(root,undefined,10);
  if(index===workers.length*5-1)assert.equal(replies.length,workers.length);
  return root;
 });
 assert.equal(replies.length,workers.length===1?5:4);
 pool.launch();
 assert.equal(replies.length,6);
 let draws=0;
 pool.finish(()=>{
  draws++;
  for(const root of roots){
   assert.ok(applyPreparedPose(root));
   assert.ok(new T.Vector3().setFromMatrixPosition(root.matrixWorld).equals(root.position));
  }
 });
 assert.equal(replies.length,6);
 for(const answer of replies.reverse()){
  assert.equal(draws,0);
  answer();
 }
 assert.equal(draws,1);
 assert.equal(pool.stats.poses,28);
 assert.equal(pool.stats.fallbackFrames,0);
 for(const root of roots)assert.ok(root.visible&&!applyPreparedPose(root));
 pool.dispose();
});

test('worker errors finish the live cloth calculation on the main thread',()=>{
 const {pool,workers}=harness();
 const sample=cloth(pool);
 let draws=0;
 pool.finish(()=>draws++);
 workers[0].onerror?.({} as ErrorEvent);
 assert.equal(draws,1);
 assert.deepEqual(sample.data,sample.expected);
 assert.equal(pool.begin(32),undefined);
 pool.dispose();
});
