import type {
  Camera,
  Scene,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { Pass } from "three/addons/postprocessing/Pass.js";
import type { ViewHelper } from "./vendor/ViewHelper.js";

/**
 * Draws editor overlays (TransformControls) + ViewHelper into the composer
 * buffer *before* OutputPass so they share RT MSAA and linear blending.
 * Post-OutputPass canvas draws blend transparent gizmos in sRGB (too dark).
 */
export class OverlayScenesPass extends Pass {
  scenes: Scene[] = [];
  camera: Camera;
  viewHelper: ViewHelper | null = null;

  constructor(camera: Camera) {
    super();
    this.camera = camera;
    // Like RenderPass: write into the current readBuffer; do not swap.
    this.needsSwap = false;
    this.clear = false;
  }

  render(
    renderer: WebGLRenderer,
    _writeBuffer: WebGLRenderTarget,
    readBuffer: WebGLRenderTarget
  ): void {
    if (!this.scenes.length && !this.viewHelper) return;

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);

    for (const scene of this.scenes) {
      renderer.clearDepth();
      renderer.render(scene, this.camera);
    }

    if (this.viewHelper) {
      // ViewHelper clears depth and sets its own corner viewport.
      this.viewHelper.render(renderer);
    }

    renderer.autoClear = prevAutoClear;
  }
}
