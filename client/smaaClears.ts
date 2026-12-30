import type { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';

export function skipRedundantSmaaClears(pass: Pick<SMAAPass, 'fsQuad' | 'materialWeights' | 'materialBlend'>, sparseWeights=false) {
  const noEdges = new Float32Array(4);
  for (const material of [pass.materialWeights, pass.materialBlend]) {
    material.depthTest = false;
    material.depthWrite = false;
  }
  const quad = pass.fsQuad, draw = quad.render.bind(quad);
  quad.render = renderer => {
    // Both masks must be zero wherever the corresponding shader discards.
    // The final blend and dense weights always write the entire target.
    if (quad.material !== pass.materialBlend && (sparseWeights || quad.material !== pass.materialWeights)) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      renderer.state.buffers.color.setMask(true);
      gl.clearBufferfv(gl.COLOR, 0, noEdges);
    }
    const previous = renderer.autoClear;
    renderer.autoClear = false;
    try { draw(renderer); } finally { renderer.autoClear = previous; }
  };
}
