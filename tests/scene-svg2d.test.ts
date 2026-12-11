import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { Svg3dxViewer } from "../src/scene.js";

describe("Svg3dxViewer.refreshSvg2d", () => {
  it("replaces the paper overlay without duplicating roots", () => {
    const viewer = new Svg3dxViewer(new THREE.Scene());
    const a = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="10" height="10" fill="#f00"/></svg>`;
    const b = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4" fill="#0f0"/></svg>`;
    viewer.refreshSvg2d(a);
    expect(viewer.root.children.filter((c) => c.name === "svg2d")).toHaveLength(1);
    viewer.refreshSvg2d(b);
    const layers = viewer.root.children.filter((c) => c.name === "svg2d");
    expect(layers).toHaveLength(1);
    let hasCircle = false;
    layers[0]!.traverse((o) => {
      if (o.name === "svg2d:circle") hasCircle = true;
    });
    expect(hasCircle).toBe(true);
    viewer.refreshSvg2d(null);
    expect(viewer.root.children.some((c) => c.name === "svg2d")).toBe(false);
    viewer.clear();
  });
});
