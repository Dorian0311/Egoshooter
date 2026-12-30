// The first field formation shares a small number of uniform programs.
// Prepare each once, and fit several short rig builds in a loading frame.
export class FieldStartup{
 private queue:(()=>void)[]=[];
 private programs=new Map<string,Promise<void>>();
 private tick=0;
 private cancelled=false;
 private frameDone?:()=>void;
 private fence?:WebGLSync;
 private poll=0;
 private loading?:HTMLElement;
 private uploaded=0;

 constructor(private readonly gl:WebGL2RenderingContext,canvas?:HTMLCanvasElement){
  if(!canvas)return;
  const status=document.createElement('div');
  status.setAttribute('role','status');
  status.style.cssText='position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;background:#101916;color:#eee9d9;font:500 15px system-ui';
  status.textContent='Gießerei wird geladen …';
  canvas.insertAdjacentElement('afterend',status);
  this.loading=status;
 }

 compile(key:string,compile:()=>Promise<unknown>){
  let pending=this.programs.get(key);
  if(!pending){
   pending=compile().then(()=>{},error=>{this.programs.delete(key);throw error;});
   this.programs.set(key,pending);
  }
  return pending;
 }

 build<T>(work:()=>T){
  return new Promise<T>((resolve,reject)=>{
   const run=()=>{try{resolve(work());}catch(error){reject(error);}};
   if(this.cancelled){run();return;}
   this.queue.push(run);
   if(!this.tick)this.tick=requestAnimationFrame(this.drain);
  });
 }
 private drain=()=>{
  const start=performance.now();
  do{this.queue.shift()?.();}while(this.queue.length&&performance.now()-start<4);
  this.tick=this.queue.length?requestAnimationFrame(this.drain):0;
 };

 // Exercise the real grouped draws as rigs arrive. A loading frame with
 // no new actors would only repeat work on the same buffers.
 needsUpload(actors:number){
  if(actors<=this.uploaded)return false;
  this.uploaded=actors;
  return true;
 }

 // A compile promise alone does not include shadow uploads or the actual
 // instanced draw. Fence the first complete frame without blocking the CPU.
 waitForDraw(){
  if(this.cancelled)return Promise.resolve();
  if(this.loading)this.loading.textContent='Grafik wird vorbereitet …';
  return new Promise<void>(resolve=>{this.frameDone=resolve;});
 }
 submitted(){
  if(!this.frameDone||this.fence)return;
  const gl=this.gl,sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(!sync){this.finish();return;}
  this.fence=sync;
  gl.flush();
  const check=()=>{
   if(!gl.isContextLost()&&gl.clientWaitSync(sync,0,0)===gl.TIMEOUT_EXPIRED){
    this.poll=requestAnimationFrame(check);return;
   }
   this.finish();
  };
  this.poll=requestAnimationFrame(check);
 }
 private finish(){
  if(this.fence)this.gl.deleteSync(this.fence);
  this.fence=undefined;
  this.loading?.remove();this.loading=undefined;
  this.frameDone?.();this.frameDone=undefined;
 }
 dispose(){
  this.cancelled=true;
  cancelAnimationFrame(this.tick);cancelAnimationFrame(this.poll);
  this.finish();
  this.programs.clear();
  // Queued scene operations have their own lifetime guards and must settle.
  for(const run of this.queue)run();
  this.queue.length=0;
 }
}
