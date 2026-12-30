import * as T from 'three';
import type {millShadowRegion} from './millShadowRegion';

const edge=2048;
function framebuffer(renderer:T.WebGLRenderer,target:T.WebGLRenderTarget){
 return (renderer.properties.get(target) as {__webglFramebuffer?:WebGLFramebuffer}).__webglFramebuffer;
}

// The cached tile contains both the packed colour used by Three and the
// depth used for hardware PCF. It is an exact subrectangle of the real map.
// Never reproject it. Refill from the original casters on a move or edit.
export function millShadowTile(renderer:T.WebGLRenderer,world:T.Scene,sun:T.DirectionalLight,region:ReturnType<typeof millShadowRegion>){
 const shadow=renderer.shadowMap,draw=shadow.render,view=new T.Scene();
 const gl=renderer.getContext() as WebGL2RenderingContext;
 const saved=new T.Vector4(),origin=new T.Vector2();
 let tile:T.WebGLRenderTarget|undefined,pending:T.Frustum|undefined,revision=-1,disabled=false;
 const stats={width:0,height:0,fills:0,hits:0,attempts:0};
 function reset(){tile?.dispose();tile=undefined;revision=-1;pending=undefined;}
 function initialize(){
  const target=new T.WebGLRenderTarget(edge,edge,{minFilter:T.NearestFilter,magFilter:T.NearestFilter});
  target.depthTexture=new T.DepthTexture(edge,edge,T.UnsignedIntType);
  const old=renderer.getRenderTarget();
  try{
   renderer.setRenderTarget(target);
   if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE&&framebuffer(renderer,target))tile=target;
   else{target.dispose();disabled=true;}
  }finally{renderer.setRenderTarget(old);}
 }
 const render:typeof draw=(lights,scene,camera)=>{
  const full=pending,target=sun.shadow.map;
  pending=undefined;
  if(full&&target){
   stats.width=target.scissor.z;stats.height=target.scissor.w;stats.attempts++;
  }
  if(!full||disabled||lights.length!==1||lights[0]!==sun||scene!==world||!shadow.enabled||
     !shadow.needsUpdate||!sun.shadow.autoUpdate||shadow.type!==T.PCFSoftShadowMap||
     !target?.scissorTest||target.width<edge||target.height<edge||target.samples||
     target.depthTexture?.type!==T.UnsignedIntType||target.stencilBuffer||region.fixed.size<8||
     target.scissor.z>edge||target.scissor.w>edge)return draw.call(shadow,lights,scene,camera);
  const atlas=framebuffer(renderer,target);
  if(!tile&&atlas)initialize();
  const cached=tile&&framebuffer(renderer,tile);
  if(!atlas||!cached)return draw.call(shadow,lights,scene,camera);
  const rect=target.scissor;
  saved.copy(rect);
  const fill=revision!==region.revision||rect.x<origin.x||rect.y<origin.y||
   rect.x+rect.z>origin.x+edge||rect.y+rect.w>origin.y+edge;
  const frustum=sun.shadow.getFrustum,clear=renderer.clear;
  const mask=gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT;
  const flat=region.moving.every(obj=>!obj.children.length);
  try{
   if(fill){
    revision=-1;
    const corner=(x:number,size:number,width:number)=>T.MathUtils.clamp(Math.floor(x+(size-edge)/2),0,width-edge);
    origin.set(corner(rect.x,rect.z,target.width),corner(rect.y,rect.w,target.height));
    rect.set(origin.x,origin.y,edge,edge);
    sun.shadow.getFrustum=()=>full;
    // Keep the original camera, viewport, raster rules and depth materials.
    for(const obj of region.moving)obj.castShadow=false;
    try{draw.call(shadow,lights,scene,camera);}
    finally{for(const obj of region.moving)obj.castShadow=true;}
    shadow.needsUpdate=true;
   }
   // A shadow traversal needs the visible leaves and their existing world
   // matrices. Do not visit hundreds of empty joints or reparent any mesh.
   if(flat)view.children=region.moving;
   else for(const obj of region.fixed)obj.castShadow=false;
   // At the normal clear point both framebuffer bindings refer to the atlas.
   // Restore each binding before returning control to Three's state cache.
   renderer.clear=(...args)=>{
    if(renderer.getRenderTarget()!==target)return clear.apply(renderer,args);
    const x=rect.x-origin.x,y=rect.y-origin.y;
    if(fill){
     renderer.state.setScissorTest(false);
     gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,cached);
     try{gl.blitFramebuffer(rect.x,rect.y,rect.x+edge,rect.y+edge,0,0,edge,edge,mask,gl.NEAREST);}
     finally{gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,atlas);renderer.state.setScissorTest(true);}
     revision=region.revision;
     stats.fills++;
    }else{
     stats.hits++;
     gl.bindFramebuffer(gl.READ_FRAMEBUFFER,cached);
     try{gl.blitFramebuffer(x,y,x+rect.z,y+rect.w,rect.x,rect.y,rect.x+rect.z,rect.y+rect.w,mask,gl.NEAREST);}
     finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,atlas);}
    }
   };
   draw.call(shadow,lights,flat?view:scene,camera);
  }finally{
   renderer.clear=clear;
   sun.shadow.getFrustum=frustum;
   rect.copy(saved);
   if(!flat)for(const obj of region.fixed)obj.castShadow=true;
  }
 };
 shadow.render=render;
 return {
  begin(full:T.Frustum){pending=full;},
  end(){pending=undefined;},
  reset,stats,
  dispose(){reset();if(shadow.render===render)shadow.render=draw;},
 };
}
