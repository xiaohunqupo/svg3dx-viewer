import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ensureDefaultFont } from "../src/fontOutlines.js";
import { buildSvg2dObjects, getDefaultSvg2dFont } from "../src/svg2d.js";
import { installCanvasContextStub } from "./webglStub.js";

function findTextMesh(root: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!found && o.name === "svg2d:text") found = o as THREE.Mesh;
  });
  return found;
}

describe("buildSvg2dObjects text", () => {
  beforeAll(async () => {
    installCanvasContextStub();
    await ensureDefaultFont();
  });

  it("keeps Latin labels as outline meshes", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">
      <text x="10" y="20" font-size="12" fill="#2563eb">solid=true</text>
    </svg>`;
    const root = buildSvg2dObjects(svg);
    expect(root).not.toBeNull();
    const mesh = findTextMesh(root!);
    expect(mesh).not.toBeNull();
    const mat = mesh!.material as THREE.MeshBasicMaterial;
    expect(mat.map).toBeFalsy();
    expect(mesh!.geometry.getAttribute("position").count).toBeGreaterThan(8);
  });

  it("places a paper baseline other than alphabetic on y", () => {
    const meshFor = (baseline: string) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg">
        <text x="10" y="20" font-size="24" dominant-baseline="${baseline}">A</text>
      </svg>`;
      const root = buildSvg2dObjects(svg);
      const mesh = findTextMesh(root!);
      mesh!.geometry.computeBoundingBox();
      return mesh!.geometry.boundingBox!;
    };
    const alphabetic = meshFor("alphabetic");
    const before = meshFor("text-before-edge");
    // Outline geometry is Y-flipped for the paper plane, so a higher baseline
    // moves the glyph bounds toward larger local Y.
    expect(before.max.y).toBeGreaterThan(alphabetic.max.y + 1);
  });

  it("shifts paper labels for middle, end, and padded anchors", () => {
    const minX = (anchor: string) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg">
        <text x="40" y="20" font-size="24" text-anchor="${anchor}">AB</text>
      </svg>`;
      const root = buildSvg2dObjects(svg);
      const mesh = findTextMesh(root!);
      mesh!.geometry.computeBoundingBox();
      return mesh!.geometry.boundingBox!.min.x;
    };
    const start = minX("start");
    const middle = minX(" middle ");
    const end = minX("end");
    expect(middle).toBeLessThan(start - 1);
    expect(end).toBeLessThan(middle - 1);
  });

  it("draws CJK labels from the default Noto outlines", () => {
    const font = getDefaultSvg2dFont();
    expect(font.data.glyphs["二"]).toBeUndefined();

    const svg = `<svg xmlns="http://www.w3.org/2000/svg">
      <text x="20" y="580" font-size="14" fill="#2563eb">svg3dx draft 0.2 — 二维标注层</text>
    </svg>`;
    const root = buildSvg2dObjects(svg);
    expect(root).not.toBeNull();
    const mesh = findTextMesh(root!);
    expect(mesh).not.toBeNull();
    const mat = mesh!.material as THREE.MeshBasicMaterial;
    expect(mat.map).toBeFalsy();
    expect(mesh!.geometry.getAttribute("position").count).toBeGreaterThan(8);
  });
});
