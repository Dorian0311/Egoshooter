import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {FieldStartup} from '../client/fieldStartup';

function setup(t:TestContext){
 const callbacks=new Map<number,FrameRequestCallback>();
 let id=0,deleted=0,checks=0;
 const request=globalThis.requestAnimationFrame,cancel=globalThis.cancelAnimationFrame;
 globalThis.requestAnimationFrame=fn=>{callbacks.set(++id,fn);return id;};
 globalThis.cancelAnimationFrame=i=>{callbacks.delete(i);};
 t.after(()=>{
  if(request)globalThis.requestAnimationFrame=request;else Reflect.deleteProperty(globalThis,'requestAnimationFrame');
  if(cancel)globalThis.cancelAnimationFrame=cancel;else Reflect.deleteProperty(globalThis,'cancelAnimationFrame');
 });
 const gl={
  SYNC_GPU_COMMANDS_COMPLETE:1,TIMEOUT_EXPIRED:2,
  isContextLost:()=>false,fenceSync:()=>({}),flush:()=>{},
  clientWaitSync(_sync:unknown,flags:number,timeout:number){
   assert.equal(flags,0);assert.equal(timeout,0);
   return ++checks===1?2:3;
  },
  deleteSync(){deleted++;}
 };
 const startup=new FieldStartup(gl as unknown as WebGL2RenderingContext);
 const step=()=>{
  const ready=[...callbacks.values()];callbacks.clear();
  for(const fn of ready)fn(performance.now());
 };
 return {startup,callbacks,step,deleted:()=>deleted};
}

test('the first formation shares program compilation, retries failures and keeps build order',async t=>{
 const {startup,step,callbacks}=setup(t);
 assert.deepEqual([0,2,2,5,5,32].map(count=>startup.needsUpload(count)),[false,true,false,true,false,true]);
 let builds=0;
 const compile=async()=>{builds++;};
 await Promise.all([startup.compile('de-field',compile),startup.compile('de-field',compile),startup.compile('us-field',compile)]);
 assert.equal(builds,2);
 await assert.rejects(startup.compile('de-ss',async()=>{throw new Error('test failure');}));
 await startup.compile('de-ss',compile);assert.equal(builds,3);
 const order:number[]=[];
 const jobs=Array.from({length:32},(_,index)=>startup.build(()=>{order.push(index);return index;}));
 assert.equal(callbacks.size,1);
 for(let i=0;i<32&&callbacks.size;i++)step();
 assert.deepEqual(order,Array.from({length:32},(_,i)=>i));
 assert.deepEqual(await Promise.all(jobs),order);
 startup.dispose();
});

test('release waits for the full draw and a nonblocking GPU completion signal',async t=>{
 const {startup,step,callbacks,deleted}=setup(t);
 let ready=false;
 startup.submitted();
 const done=startup.waitForDraw().then(()=>{ready=true;});
 assert.equal(callbacks.size,0);
 startup.submitted();startup.submitted();
 assert.equal(callbacks.size,1);
 step();await Promise.resolve();assert.equal(ready,false);
 step();await done;
 assert.equal(deleted(),1);
 assert.equal(callbacks.size,0);
 startup.dispose();assert.equal(deleted(),1);
});

test('leaving during preparation settles outstanding work and cancels GPU polling',async t=>{
 const {startup,callbacks,deleted}=setup(t);
 const job=startup.build(()=>42),done=startup.waitForDraw();
 startup.submitted();startup.dispose();
 assert.equal(await job,42);
 await done;assert.equal(callbacks.size,0);assert.equal(deleted(),1);
});
