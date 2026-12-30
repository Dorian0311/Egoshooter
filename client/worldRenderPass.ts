import {Texture} from 'three';
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js';
import {createWorldSkeletonUpdates} from './worldSkeletonUpdates';
import {skyAfterHallDepth} from './foundryDepth';

export class WorldRenderPass extends RenderPass {
  readonly skeletonUpdates=createWorldSkeletonUpdates();
  groupActorUpdates=false;
  hallDepth=false;
  afterWorld?: () => void;
  override render(...args: Parameters<RenderPass['render']>) {
    const [renderer] = args;
    const clearColor = renderer.autoClearColor;
    // The texture sky writes every color pixel. Depth and stencil still need their clears.
    if (this.scene.background instanceof Texture && !renderer.xr.isPresenting) {
      renderer.autoClearColor = false;
    }
    try {
      if(this.groupActorUpdates&&!renderer.xr.isPresenting)this.skeletonUpdates.begin();
      const restore=(this.hallDepth||this.groupActorUpdates)&&this.scene.background instanceof Texture&&!this.scene.overrideMaterial&&
        renderer.sortObjects&&!renderer.xr.isPresenting&&!renderer.capabilities.reverseDepthBuffer&&
        !renderer.capabilities.logarithmicDepthBuffer&&skyAfterHallDepth(renderer.renderLists.get(this.scene,0),this.hallDepth);
      try{super.render(...args);}finally{
        if(restore)restore();
        this.skeletonUpdates.end();
      }
      this.afterWorld?.();
    } finally {
      renderer.autoClearColor = clearColor;
    }
  }
}
