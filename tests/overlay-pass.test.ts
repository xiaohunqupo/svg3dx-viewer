import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { OverlayScenesPass } from "../src/overlayPass.js";

describe("OverlayScenesPass", () => {
  it("writes into readBuffer without swapping (OutputPass reads that buffer)", () => {
    const pass = new OverlayScenesPass(new THREE.PerspectiveCamera());
    expect(pass.needsSwap).toBe(false);
    expect(pass.clear).toBe(false);
    expect(pass.enabled).toBe(true);
  });

  it("no-ops when there are no overlay scenes and no ViewHelper", () => {
    const pass = new OverlayScenesPass(new THREE.PerspectiveCamera());
    const renderer = {
      autoClear: true,
      setRenderTarget: vi.fn(),
      clearDepth: vi.fn(),
      render: vi.fn(),
    } as unknown as THREE.WebGLRenderer;

    pass.render(
      renderer,
      {} as THREE.WebGLRenderTarget,
      {} as THREE.WebGLRenderTarget
    );

    expect(renderer.setRenderTarget).not.toHaveBeenCalled();
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it("draws overlays then ViewHelper into the composer readBuffer", () => {
    const camera = new THREE.PerspectiveCamera();
    const pass = new OverlayScenesPass(camera);
    const overlay = new THREE.Scene();
    const viewHelper = { render: vi.fn() };
    pass.scenes = [overlay];
    pass.viewHelper = viewHelper as never;

    const readBuffer = { isWebGLRenderTarget: true } as THREE.WebGLRenderTarget;
    const renderer = {
      autoClear: true,
      setRenderTarget: vi.fn(),
      clearDepth: vi.fn(),
      render: vi.fn(),
    } as unknown as THREE.WebGLRenderer;

    pass.render(renderer, {} as THREE.WebGLRenderTarget, readBuffer);

    expect(renderer.setRenderTarget).toHaveBeenCalledWith(readBuffer);
    expect(renderer.clearDepth).toHaveBeenCalledTimes(1);
    expect(renderer.render).toHaveBeenCalledWith(overlay, camera);
    expect(viewHelper.render).toHaveBeenCalledWith(renderer);
    expect(renderer.autoClear).toBe(true);
  });
});
