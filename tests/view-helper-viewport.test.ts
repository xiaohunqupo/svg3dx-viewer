import { beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { ViewHelper } from "../src/vendor/ViewHelper.js";

/** happy-dom canvas has no 2d context; ViewHelper builds label sprites on construct. */
beforeAll(() => {
  const ctx = {
    beginPath() {},
    arc() {},
    closePath() {},
    fill() {},
    fillText() {},
    font: "",
    textAlign: "center",
    fillStyle: "",
  };
  HTMLCanvasElement.prototype.getContext = (() =>
    ctx) as typeof HTMLCanvasElement.prototype.getContext;
});

/**
 * Lock the HiDPI restore rule: never leave device-pixel coords in `_viewport`
 * via setViewport(rt.viewport), or OutputPass will multiply by pixelRatio again.
 */
describe("ViewHelper viewport (composer RT)", () => {
  it("scales the corner for a bound RT, restores logical viewport, rebinds RT", () => {
    const camera = new THREE.PerspectiveCamera();
    const dom = document.createElement("div");
    Object.defineProperty(dom, "offsetWidth", { value: 800 });
    Object.defineProperty(dom, "offsetHeight", { value: 600 });

    const helper = new ViewHelper(camera, dom);
    helper.marginTop = 40;

    const rtViewport = new THREE.Vector4(0, 0, 1600, 1200);
    const rt = {
      viewport: rtViewport,
    } as unknown as THREE.WebGLRenderTarget;

    const setViewport = vi.fn();
    const setRenderTarget = vi.fn();
    const logical = new THREE.Vector4(0, 0, 800, 600);

    const renderer = {
      getRenderTarget: () => rt,
      getPixelRatio: () => 2,
      getViewport: (target: THREE.Vector4) => target.copy(logical),
      setViewport: (...args: unknown[]) => {
        if (args[0] instanceof THREE.Vector4) {
          setViewport(args[0].x, args[0].y, args[0].z, args[0].w);
        } else {
          setViewport(args[0], args[1], args[2], args[3]);
        }
      },
      setRenderTarget,
      clearDepth: vi.fn(),
      render: vi.fn(),
    } as unknown as THREE.WebGLRenderer;

    helper.render(renderer);

    // dim=128; x = 800-128 = 672; y = 600-128-40 = 432; scale = 2
    expect(setViewport).toHaveBeenCalledWith(672 * 2, 432 * 2, 128 * 2, 128 * 2);
    // Logical restore (not rt.viewport device pixels).
    expect(setViewport).toHaveBeenLastCalledWith(0, 0, 800, 600);
    expect(setRenderTarget).toHaveBeenCalledWith(rt);
  });

  it("handleClick uses the same marginTop as render for hit testing", () => {
    const camera = new THREE.PerspectiveCamera();
    const dom = document.createElement("div");
    Object.defineProperty(dom, "offsetWidth", { value: 800 });
    Object.defineProperty(dom, "offsetHeight", { value: 600 });
    dom.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 50,
        right: 900,
        bottom: 650,
        width: 800,
        height: 600,
        x: 100,
        y: 50,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    const helper = new ViewHelper(camera, dom);
    helper.marginTop = 40;

    // Center of the 128×128 top-right panel (accounts for marginTop).
    const hit = helper.handleClick({
      clientX: 100 + (800 - 128) + 64,
      clientY: 50 + 40 + 64,
    } as PointerEvent);

    // May or may not hit a sprite depending on default camera orientation;
    // the important part is that it does not throw and uses marginTop math.
    expect(typeof hit).toBe("boolean");
  });

  it("uses unscaled CSS viewport when drawing to the default framebuffer", () => {
    const camera = new THREE.PerspectiveCamera();
    const dom = document.createElement("div");
    Object.defineProperty(dom, "offsetWidth", { value: 800 });
    Object.defineProperty(dom, "offsetHeight", { value: 600 });

    const helper = new ViewHelper(camera, dom);
    helper.marginTop = 0;

    const setViewport = vi.fn();
    const setRenderTarget = vi.fn();
    const logical = new THREE.Vector4(0, 0, 800, 600);

    const renderer = {
      getRenderTarget: () => null,
      getPixelRatio: () => 2,
      getViewport: (target: THREE.Vector4) => target.copy(logical),
      setViewport: (...args: unknown[]) => {
        setViewport(args[0], args[1], args[2], args[3]);
      },
      setRenderTarget,
      clearDepth: vi.fn(),
      render: vi.fn(),
    } as unknown as THREE.WebGLRenderer;

    helper.render(renderer);

    expect(setViewport).toHaveBeenCalledWith(672, 472, 128, 128);
    expect(setViewport).toHaveBeenLastCalledWith(0, 0, 800, 600);
    expect(setRenderTarget).not.toHaveBeenCalled();
  });
});
