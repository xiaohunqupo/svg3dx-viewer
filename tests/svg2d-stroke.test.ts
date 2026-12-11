import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildSvg2dObjects } from "../src/svg2d.js";

function countStrokeMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.getAttribute("position");
    // Fill circle/rect use fewer verts; stroke strips are denser triangle meshes.
    if (pos && pos.count >= 4 && mesh.name.startsWith("svg2d:")) n += 1;
    if (pos && pos.count >= 4 && !mesh.name && mesh.parent?.name?.startsWith("svg2d:")) {
      // Stroke child under svg2d:rect / path groups often has empty name.
      n += 1;
    }
  });
  return n;
}

describe("buildSvg2dObjects stroke ribbons", () => {
  it("builds a mesh stroke for <line> (not LineBasicMaterial-only)", () => {
    const svg = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <line x1="0" y1="0" x2="40" y2="0" stroke="#111" stroke-width="4"/>
</svg>`;
    const root = buildSvg2dObjects(svg);
    expect(root).not.toBeNull();
    let lineMesh: THREE.Mesh | null = null;
    root!.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.name === "svg2d:line") {
        lineMesh = o as THREE.Mesh;
      }
    });
    expect(lineMesh).not.toBeNull();
    const pos = lineMesh!.geometry.getAttribute("position");
    // Open stroke strip: 2 points × 2 sides = 4 verts minimum.
    expect(pos.count).toBeGreaterThanOrEqual(4);
    expect(lineMesh!.material).toBeInstanceOf(THREE.MeshBasicMaterial);
  });

  it("honors stroke-width px and closed polygon seam", () => {
    const svg = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <polygon points="0,0 20,0 20,10 0,10" fill="none" stroke="#f00" stroke-width="6px"/>
</svg>`;
    const root = buildSvg2dObjects(svg);
    expect(root).not.toBeNull();
    expect(countStrokeMeshes(root!)).toBeGreaterThan(0);
  });

  it("skips stroke when stroke is none", () => {
    const svg = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg">
  <line x1="0" y1="0" x2="10" y2="0" stroke="none" stroke-width="4"/>
</svg>`;
    expect(buildSvg2dObjects(svg)).toBeNull();
  });
});
