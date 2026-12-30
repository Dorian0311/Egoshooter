import { HalfFloatType, LinearFilter, PerspectiveCamera, RedFormat, UnsignedByteType, type Object3D } from 'three';
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js';
import {createRoomNormalProxies} from './roomNormalProxies';
import {fixedRooms} from './staticRoomCulling';
import {WorldNormalSelection} from './worldNormalSelection';
import {createDepthReconstructedMaterial} from './depthReconstructedAO';
import {depthRanges} from './depthRanges';

/** Only visible points and lines need a visibility override in the normal/depth pass. */
export class WorldOcclusionPass extends SSAOPass {
  private depthNormals?: ReturnType<typeof createDepthReconstructedMaterial>;
  private intervals?: ReturnType<typeof depthRanges>;
  private readingWorldDepth = false;
  private selection?: WorldNormalSelection;
  private worldFrame = -1;
  private roomNormals?: ReturnType<typeof createRoomNormalProxies>;
  private readonly hiddenPrimitives: Object3D[] = [];
  private readonly hidePrimitive = (object: Object3D & { isPoints?: boolean; isLine?: boolean }) => {
    if (object.isPoints || object.isLine) {
      this.hiddenPrimitives.push(object);
      object.visible = false;
    }
  };

  constructor(...args: ConstructorParameters<typeof SSAOPass>) {
    super(...args);
    if (this.camera instanceof PerspectiveCamera) {
      // The sampling loop uses clip X, Y and W only. Include the two lens offsets for asymmetric views.
      this.ssaoMaterial.fragmentShader = this.ssaoMaterial.fragmentShader.replace(
        'cameraProjectionMatrix * vec4( samplePoint, 1.0 )',
        `vec4(vec2(cameraProjectionMatrix[0][0], cameraProjectionMatrix[1][1]) * samplePoint.xy
          + cameraProjectionMatrix[2].xy * samplePoint.z, 0.0, -samplePoint.z)`,
      );
    }
    // Both fullscreen targets contain a single occlusion factor. Scene depth lives on the normal target.
    for (const target of [this.ssaoRenderTarget, this.blurRenderTarget]) {
      target.texture.format = RedFormat;
      target.depthBuffer = false;
    }
    this.copyMaterial.uniforms.scalarInput = { value: true };
    this.copyMaterial.fragmentShader = 'uniform bool scalarInput;\n' + this.copyMaterial.fragmentShader.replace(
      'opacity * texel', 'opacity * (scalarInput ? vec4(texel.rrr, 1.0) : texel)',
    );
    this.ssaoRenderTarget.texture.minFilter = LinearFilter;
    this.ssaoRenderTarget.texture.magFilter = LinearFilter;
    // Linear sampling combines adjacent texels. The paired taps and the center
    // reproduce the original uniform five-by-five box, including clamped edges.
    this.blurMaterial.fragmentShader = /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec2 resolution;
      void main() {
        vec2 texel = 1.0 / resolution;
        vec2 center = gl_FragCoord.xy * texel;
        float sum = 0.0;
        for (int y = -1; y <= 1; ++y) {
          for (int x = -1; x <= 1; ++x) {
            vec2 offset = vec2(float(x), float(y)) * 1.5 * texel;
            float weight = (x == 0 ? 1.0 : 2.0) * (y == 0 ? 1.0 : 2.0);
            sum += texture2D(tDiffuse, center + offset).r * weight;
          }
        }
        gl_FragColor = vec4(vec3(sum / 25.0), 1.0);
      }
    `;
  }

  override render(...args: Parameters<SSAOPass['render']>) {
    this.copyMaterial.uniforms.scalarInput.value = this.output !== SSAOPass.OUTPUT.Normal;
    const [renderer, , readBuffer] = args;
    const depth = readBuffer.depthTexture;
    if (!this.depthNormals || !depth || this.output !== SSAOPass.OUTPUT.Default || renderer.xr.isPresenting ||
        this.worldFrame < 0 || renderer.info.render.frame !== this.worldFrame) {
      super.render(...args);
      return;
    }
    const original = this.ssaoMaterial, previousDepth = original.uniforms.tDepth.value;
    this.readingWorldDepth = true;
    this.ssaoMaterial = this.depthNormals;
    this.ssaoMaterial.uniforms.tDepth.value = depth;
    try {
      const bounds=this.intervals;
      if(bounds&&bounds.prepare(depth,readBuffer.width,readBuffer.height)){
        this.renderPass(renderer,bounds.prepass,bounds.buffer);
        this.ssaoMaterial=bounds.sample;
      }
      super.render(...args);
    } finally {
      this.readingWorldDepth = false;
      this.worldFrame = -1;
      this.ssaoMaterial = original;
      original.uniforms.tDepth.value = previousDepth;
    }
  }

  prepareWorldDepth(compareInViewSpace=false,intervals=false) {
    if (!(this.camera instanceof PerspectiveCamera)) return false;
    this.depthNormals ??= createDepthReconstructedMaterial(this.ssaoMaterial,compareInViewSpace);
    if(intervals&&this.depthNormals)this.intervals??=depthRanges(this.depthNormals);
    else if(this.intervals){this.intervals.dispose();this.intervals=undefined;}
    return !!this.depthNormals;
  }

  setNormalPrecision(fullPrecision: boolean) {
    // Build only for presets that render SSAO. Reuse the geometry across subsequent switches.
    this.roomNormals ??= createRoomNormalProxies(this.scene);
    this.selection ??= new WorldNormalSelection(this.scene, fixedRooms(this.scene));
    const target = this.normalRenderTarget;
    const type = fullPrecision ? HalfFloatType : UnsignedByteType;
    if (target.texture.type === type) return;
    // Normals are already encoded in [0,1]. Scene depth uses its own 24-bit texture.
    target.dispose();
    target.texture.type = type;
  }

  worldRendered(frame: number) { this.worldFrame = frame; }

  overrideVisibility() {
    if (this.readingWorldDepth) return;
    this.scene.traverseVisible(this.hidePrimitive);
  }

  restoreVisibility() {
    for (const primitive of this.hiddenPrimitives) primitive.visible = true;
    this.hiddenPrimitives.length = 0;
  }

  override renderOverride(...args: Parameters<SSAOPass['renderOverride']>) {
    if (this.readingWorldDepth) return;
    const scene = this.scene;
    const background = scene.background;
    const updateMatrices = scene.matrixWorldAutoUpdate;
    // The preceding world pass populated the matrices. Sky pixels have clear depth
    // and are ignored by SSAO, so there's no need to draw the background a second time.
    scene.matrixWorldAutoUpdate = false;
    scene.background = null;
    try {
      const renderer = args[0];
      if (args[1] === this.normalMaterial) {
        this.roomNormals?.show();
        if (this.worldFrame >= 0 && renderer.info.render.frame === this.worldFrame &&
            renderer.sortObjects && !renderer.xr.isPresenting && !renderer.shadowMap.autoUpdate && !renderer.shadowMap.needsUpdate) {
          this.selection?.use(renderer.renderLists.get(scene, 0));
        }
      }
      this.worldFrame = -1;
      super.renderOverride(...args);
    } finally {
      this.selection?.restore();
      this.roomNormals?.restore();
      scene.background = background;
      scene.matrixWorldAutoUpdate = updateMatrices;
    }
  }

  override dispose() {
    this.intervals?.dispose();
    this.depthNormals?.dispose();
    this.roomNormals?.dispose();
    super.dispose();
  }
}
