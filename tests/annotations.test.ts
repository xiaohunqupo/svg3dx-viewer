import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ensureDefaultFont } from "../src/fontOutlines.js";
import { buildPrimitive } from "../src/primitive.js";
import {
  AnnotationOverlay,
  applyAnnotationVisibility,
  SVG3DX_ANNOTATION,
  SVG3DX_GLYPH,
  SVG3DX_PLATE,
} from "../src/annotations.js";
import {
  annotationCaption,
  buildAnnotationPaperSvg,
} from "../src/annotationInk.js";

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function plates(obj: THREE.Object3D): string[] {
  const out: string[] = [];
  obj.traverse((c) => {
    const plate = c.userData?.[SVG3DX_PLATE] as { text?: string } | undefined;
    if (plate?.text) out.push(plate.text);
  });
  return out;
}

function lineCount(obj: THREE.Object3D): number {
  let n = 0;
  obj.traverse((c) => {
    if ((c as THREE.Line).isLine) n += 1;
  });
  return n;
}

function glyphMesh(obj: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  obj.traverse((c) => {
    if (!found && c.userData?.[SVG3DX_GLYPH]) found = c as THREE.Mesh;
  });
  return found;
}

describe("annotation primitives", () => {
  beforeAll(async () => {
    await ensureDefaultFont();
  });

  it("draws a leader label with terminator and plate", () => {
    const obj = buildPrimitive(
      "label",
      {
        tag: "N1",
        text: "进气口",
        from: [0, 0, 30],
        terminator: "arrow",
      },
      identity,
      "solid"
    );
    expect(obj).not.toBeNull();
    expect(obj!.userData[SVG3DX_ANNOTATION]).toBe("label");
    expect(lineCount(obj!)).toBeGreaterThan(1);
    expect(plates(obj!)).toContain("进气口");
  });

  it("keeps leader from on the feature and places the plate by transform", () => {
    const obj = buildPrimitive(
      "label",
      {
        tag: "N1",
        text: "进气口",
        from: [0, 0, 30],
        terminator: "arrow",
      },
      [1, 0, 0, 0, 1, 0, 0, 0, 1, 20, 0, 40],
      "solid"
    )!;
    obj.updateMatrixWorld(true);
    const plate = new THREE.Vector3();
    obj.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) child.getWorldPosition(plate);
    });
    expect(plate.x).toBeCloseTo(20);
    expect(plate.y).toBeCloseTo(0);
    expect(plate.z).toBeCloseTo(40);

    let hitFrom = false;
    let hitPlate = false;
    obj.traverse((child) => {
      const line = child as THREE.Line;
      if (!line.isLine) return;
      const pos = line.geometry.getAttribute("position");
      for (let i = 0; i < pos.count; i++) {
        const p = new THREE.Vector3().fromBufferAttribute(pos, i);
        child.localToWorld(p);
        if (p.distanceTo(new THREE.Vector3(0, 0, 30)) < 1e-5) hitFrom = true;
        if (p.distanceTo(new THREE.Vector3(20, 0, 40)) < 1e-5) hitPlate = true;
      }
    });
    expect(hitFrom).toBe(true);
    expect(hitPlate).toBe(true);
  });

  it("updates linear dimension geometry when endpoints change", () => {
    const a = buildPrimitive(
      "dimension",
      {
        form: "linear",
        tag: "L",
        from: [0, 0, 0],
        to: [0, 0, 120],
        offset: [20, 0, 0],
        text: "120",
      },
      identity,
      "solid"
    )!;
    let tag = "";
    a.traverse((child) => {
      const plate = child.userData?.[SVG3DX_PLATE] as { tag?: string } | undefined;
      if (plate?.tag) tag = plate.tag;
    });
    expect(tag).toBe("L");
    const b = buildPrimitive(
      "dimension",
      { form: "linear", from: [0, 0, 0], to: [0, 0, 180], offset: [20, 0, 0], text: "180" },
      identity,
      "solid"
    )!;
    const boxA = new THREE.Box3().setFromObject(a);
    const boxB = new THREE.Box3().setFromObject(b);
    expect(boxB.max.z).toBeGreaterThan(boxA.max.z + 40);
    expect(plates(b)).toContain("180");
  });

  it("draws diameter, radius, angle, and arc forms", () => {
    const forms = [
      buildPrimitive(
        "dimension",
        { form: "diameter", from: [-40, 0, 0], to: [40, 0, 0], text: "Ø 80" },
        identity,
        "solid"
      ),
      buildPrimitive(
        "dimension",
        { form: "radius", center: [0, 0, 0], to: [36, 0, 0], text: "R 36" },
        identity,
        "solid"
      ),
      buildPrimitive(
        "dimension",
        {
          form: "angle",
          center: [0, 0, 0],
          from: [36, 0, 0],
          to: [0, 36, 0],
          radius: 22,
          text: "90°",
        },
        identity,
        "solid"
      ),
      buildPrimitive(
        "dimension",
        {
          form: "arc",
          center: [0, 0, 0],
          from: [36, 0, 0],
          to: [0, 36, 0],
          radius: 48,
          text: "⌒ 56.5",
        },
        identity,
        "solid"
      ),
    ];
    for (const obj of forms) {
      expect(obj).not.toBeNull();
      expect(lineCount(obj!)).toBeGreaterThan(2);
    }
    expect(plates(forms[0]!)).toContain("Ø 80");
    expect(plates(forms[3]!)).toContain("⌒ 56.5");
  });

  it("keeps a small angle plate off the vertex", () => {
    const obj = buildPrimitive(
      "dimension",
      {
        form: "angle",
        center: [0, 0, 0],
        from: [14, 0, 0],
        to: [0, 14, 0],
        radius: 14,
        text: "90°",
      },
      identity,
      "solid"
    )!;
    const plate = new THREE.Vector3();
    obj.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) plate.copy(child.position);
    });
    expect(plate.length()).toBeGreaterThan(4);
    expect(plate.length()).toBeCloseTo(14, 5);
  });

  it("keeps an arc plate on the dimension arc", () => {
    const obj = buildPrimitive(
      "dimension",
      {
        form: "arc",
        center: [0, 0, 0],
        from: [36, 0, 0],
        to: [0, 36, 0],
        radius: 74,
        text: "⌒ 56.55",
      },
      identity,
      "solid"
    )!;
    const plate = new THREE.Vector3();
    obj.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) plate.copy(child.position);
    });
    expect(plate.length()).toBeCloseTo(74, 4);
  });

  it("puts dimension text in the dimension-line plane by default", () => {
    const radius = buildPrimitive(
      "dimension",
      {
        form: "radius",
        center: [-148, -18, 8],
        to: [-148, -54, 8],
        offset: [-52, 0, 8],
        text: "R 36",
      },
      identity,
      "solid"
    )!;
    radius.updateMatrixWorld(true);
    const radiusGlyph = glyphMesh(radius)!;
    const radiusNormal = new THREE.Vector3(0, 0, 1).transformDirection(
      radiusGlyph.matrixWorld
    );
    const radiusBaseline = new THREE.Vector3(1, 0, 0).transformDirection(
      radiusGlyph.matrixWorld
    );
    // A radius is one segment: the plane through it parallel to local XY.
    // Writing follows the radius, reversed here so the caption stays upright.
    expect(radiusNormal.z).toBeGreaterThan(0.99);
    expect(radiusBaseline.y).toBeGreaterThan(0.99);
    const radiusAnchor = new THREE.Vector3();
    radius.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) radiusAnchor.setFromMatrixPosition(child.matrixWorld);
    });
    expect(radiusAnchor.x).toBeCloseTo(-200);
    expect(radiusAnchor.y).toBeCloseTo(-36);
    expect(radiusAnchor.z).toBeCloseTo(16);
    const radiusGlyphAt = new THREE.Vector3().setFromMatrixPosition(
      radiusGlyph.matrixWorld
    );
    expect(radiusGlyphAt.x).toBeLessThan(radiusAnchor.x);

    const upright = buildPrimitive(
      "dimension",
      {
        form: "linear",
        from: [0, 0, 0],
        to: [0, 0, 40],
        offset: [0, 10, 0],
        text: "40",
      },
      identity,
      "solid"
    )!;
    upright.updateMatrixWorld(true);
    const uprightGlyph = glyphMesh(upright)!;
    const uprightBaseline = new THREE.Vector3(1, 0, 0).transformDirection(
      uprightGlyph.matrixWorld
    );
    const uprightNormal = new THREE.Vector3(0, 0, 1).transformDirection(
      uprightGlyph.matrixWorld
    );
    // Vertical dimension line: writing runs up +Z, front faces +X.
    expect(uprightBaseline.z).toBeGreaterThan(0.99);
    expect(uprightNormal.x).toBeGreaterThan(0.99);

    const diameter = buildPrimitive(
      "dimension",
      {
        form: "diameter",
        from: [-40, 0, 120],
        to: [40, 0, 120],
        offset: [0, -76, 24],
        text: "Ø 80",
      },
      identity,
      "solid"
    )!;
    diameter.updateMatrixWorld(true);
    const diameterGlyph = glyphMesh(diameter)!;
    const diameterBaseline = new THREE.Vector3(1, 0, 0).transformDirection(
      diameterGlyph.matrixWorld
    );
    const diameterNormal = new THREE.Vector3(0, 0, 1).transformDirection(
      diameterGlyph.matrixWorld
    );
    // Offset Z tilts the plane; the front still faces +Z and writing stays +X.
    expect(diameterNormal.z).toBeGreaterThan(0.9);
    expect(diameterBaseline.x).toBeGreaterThan(0.99);
    const diameterAnchor = new THREE.Vector3();
    diameter.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) {
        diameterAnchor.setFromMatrixPosition(child.matrixWorld);
      }
    });
    const diameterGlyphAt = new THREE.Vector3().setFromMatrixPosition(
      diameterGlyph.matrixWorld
    );
    // Caption sits further along the offset than the dimension-line midpoint.
    expect(diameterGlyphAt.y).toBeLessThan(diameterAnchor.y);

    const height = buildPrimitive(
      "dimension",
      {
        form: "linear",
        from: [0, 0, 0],
        to: [0, 0, 120],
        offset: [0, 104, 0],
        text: "120",
      },
      identity,
      "solid"
    )!;
    height.updateMatrixWorld(true);
    const heightAnchor = new THREE.Vector3();
    height.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) {
        heightAnchor.setFromMatrixPosition(child.matrixWorld);
      }
    });
    const heightGlyphAt = new THREE.Vector3().setFromMatrixPosition(
      glyphMesh(height)!.matrixWorld
    );
    expect(heightGlyphAt.y).toBeGreaterThan(heightAnchor.y);

    const reversed = buildPrimitive(
      "dimension",
      {
        form: "linear",
        from: [0, 0, 120],
        to: [0, 0, 0],
        offset: [0, 104, 0],
        text: "120",
      },
      identity,
      "solid"
    )!;
    reversed.updateMatrixWorld(true);
    const reversedBaseline = new THREE.Vector3(1, 0, 0).transformDirection(
      glyphMesh(reversed)!.matrixWorld
    );
    const reversedNormal = new THREE.Vector3(0, 0, 1).transformDirection(
      glyphMesh(reversed)!.matrixWorld
    );
    expect(reversedBaseline.z).toBeGreaterThan(0.99);
    expect(reversedNormal.x).toBeGreaterThan(0.99);

    const sweep = buildPrimitive(
      "dimension",
      {
        form: "angle",
        center: [-148, -18, 8],
        from: [-148, -54, 8],
        to: [-112, -18, 8],
        radius: 14,
        text: "90",
      },
      identity,
      "solid"
    )!;
    sweep.updateMatrixWorld(true);
    const sweepAnchor = new THREE.Vector3();
    sweep.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) {
        sweepAnchor.setFromMatrixPosition(child.matrixWorld);
      }
    });
    const sweepGlyphAt = new THREE.Vector3().setFromMatrixPosition(
      glyphMesh(sweep)!.matrixWorld
    );
    const sweepCenter = new THREE.Vector3(-148, -18, 8);
    expect(sweepGlyphAt.distanceTo(sweepCenter)).toBeGreaterThan(
      sweepAnchor.distanceTo(sweepCenter)
    );
    const uprightAnchor = new THREE.Vector3();
    upright.traverse((child) => {
      if (child.userData?.[SVG3DX_PLATE]) {
        uprightAnchor.setFromMatrixPosition(child.matrixWorld);
      }
    });
    expect(uprightAnchor.x).toBeCloseTo(0);
    expect(uprightAnchor.y).toBeCloseTo(10);
    expect(uprightAnchor.z).toBeCloseTo(20);

    const turned = buildPrimitive(
      "dimension",
      { form: "linear", from: [0, 0, 0], to: [40, 0, 0], text: "40" },
      [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0],
      "solid"
    )!;
    turned.updateMatrixWorld(true);
    const turnedBaseline = new THREE.Vector3(1, 0, 0).transformDirection(
      glyphMesh(turned)!.matrixWorld
    );
    // 90° about Z maps local −X writing onto world −Y.
    expect(turnedBaseline.y).toBeLessThan(-0.99);
  });

  it("puts dimension text back on local XY with text-plane=\"local\"", () => {
    const obj = buildPrimitive(
      "dimension",
      {
        form: "linear",
        from: [0, 0, 0],
        to: [0, 0, 40],
        offset: [0, 10, 0],
        "text-plane": "local",
        text: "40",
      },
      identity,
      "solid"
    )!;
    obj.updateMatrixWorld(true);
    const glyph = glyphMesh(obj)!;
    const baseline = new THREE.Vector3(1, 0, 0).transformDirection(glyph.matrixWorld);
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(glyph.matrixWorld);
    expect(baseline.x).toBeGreaterThan(0.99);
    expect(normal.z).toBeGreaterThan(0.99);
  });

  it("shifts a radius line by offset and keeps annotation lines unoccluded", () => {
    const plain = buildPrimitive(
      "dimension",
      { form: "radius", center: [0, 0, 0], to: [36, 0, 0], text: "R 36" },
      identity,
      "solid"
    )!;
    const shifted = buildPrimitive(
      "dimension",
      {
        form: "radius",
        center: [0, 0, 0],
        to: [36, 0, 0],
        offset: [0, 12, 0],
        text: "R 36",
      },
      identity,
      "solid"
    )!;
    const boxA = new THREE.Box3().setFromObject(plain);
    const boxB = new THREE.Box3().setFromObject(shifted);
    expect(boxB.max.y).toBeGreaterThan(boxA.max.y + 8);
    let depthOff = false;
    shifted.traverse((obj) => {
      const line = obj as THREE.Line;
      if (!line.isLine) return;
      const mat = line.material as THREE.LineBasicMaterial;
      if (mat.depthTest === false) depthOff = true;
    });
    expect(depthOff).toBe(true);
  });

  it("hides label and dimension layers independently", () => {
    const root = new THREE.Group();
    root.add(
      buildPrimitive(
        "label",
        { tag: "N1", text: "进气口" },
        identity,
        "solid"
      )!
    );
    root.add(
      buildPrimitive(
        "dimension",
        { form: "linear", from: [0, 0, 0], to: [10, 0, 0], text: "10" },
        identity,
        "solid"
      )!
    );
    applyAnnotationVisibility(root, false, true);
    const labels: THREE.Object3D[] = [];
    const dims: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (o.userData[SVG3DX_ANNOTATION] === "label") labels.push(o);
      if (o.userData[SVG3DX_ANNOTATION] === "dimension") dims.push(o);
    });
    expect(labels[0]!.visible).toBe(false);
    expect(dims[0]!.visible).toBe(true);
    applyAnnotationVisibility(root, true, false);
    expect(labels[0]!.visible).toBe(true);
    expect(dims[0]!.visible).toBe(false);
  });

  it("marks a dimension badge driven only when it names a live parameter", () => {
    const root = new THREE.Group();
    root.add(
      buildPrimitive(
        "dimension",
        {
          form: "linear",
          tag: "L",
          from: [0, 0, 0],
          to: [0, 0, 120],
          text: "120",
        },
        identity,
        "solid"
      )!
    );
    root.add(
      buildPrimitive(
        "dimension",
        {
          form: "arc",
          tag: "arc",
          center: [0, 0, 0],
          from: [36, 0, 0],
          to: [0, 36, 0],
          radius: 48,
          text: "56.55",
        },
        identity,
        "solid"
      )!
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    const overlay = new AnnotationOverlay(host);
    overlay.setHtmlPlatesVisible(true);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    camera.position.set(0, -200, 80);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    overlay.sync(root, camera, 400, 400, { L: 120, R: 36, sweep: 90 });
    const badges = [...host.querySelectorAll(".svg3dx-label-badge")].map((el) => ({
      text: el.textContent,
      driven: el.classList.contains("is-driven"),
      param: (el as HTMLElement).dataset.param ?? "",
    }));
    overlay.dispose();
    host.remove();
    expect(badges).toEqual(
      expect.arrayContaining([
        { text: "L", driven: true, param: "L" },
        { text: "arc", driven: false, param: "" },
      ])
    );
  });

  it("keeps annotation text when HTML plates are turned off", () => {
    const root = new THREE.Group();
    root.add(
      buildPrimitive(
        "label",
        { tag: "N1", text: "进气口", from: [0, 0, 30] },
        [1, 0, 0, 0, 1, 0, 0, 0, 1, 20, 0, 40],
        "solid"
      )!
    );
    root.add(
      buildPrimitive(
        "dimension",
        {
          form: "linear",
          tag: "L",
          from: [0, 0, 0],
          to: [0, 0, 120],
          text: "120",
        },
        identity,
        "solid"
      )!
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    const overlay = new AnnotationOverlay(host);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    camera.position.set(0, -200, 80);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    overlay.setHtmlPlatesVisible(false);
    overlay.sync(root, camera, 400, 400, { L: 120 });
    expect(overlay.htmlPlatesOn()).toBe(false);
    expect(overlay.el.style.display).toBe("none");
    const captions = overlay.inkItems().map((item) => item.caption);
    overlay.dispose();
    host.remove();
    expect(captions).toEqual(
      expect.arrayContaining(["N1 进气口", "120"])
    );
  });

  it("hides annotation text together with labels and dimensions", () => {
    const root = new THREE.Group();
    root.add(
      buildPrimitive(
        "label",
        { tag: "N1", text: "进气口" },
        identity,
        "solid"
      )!
    );
    applyAnnotationVisibility(root, false, true);
    const mesh = glyphMesh(root);
    expect(mesh).not.toBeNull();
    let visible = true;
    let cur: THREE.Object3D | null = mesh;
    while (cur) {
      if (!cur.visible) visible = false;
      cur = cur.parent;
    }
    expect(visible).toBe(false);
  });

  it("draws label text as planar glyphs posed by transform", () => {
    const obj = buildPrimitive(
      "label",
      { tag: "N1", text: "进气口" },
      [0, 1, 0, -1, 0, 0, 0, 0, 1, 20, 0, 40],
      "solid"
    )!;
    obj.updateMatrixWorld(true);
    const mesh = glyphMesh(obj);
    expect(mesh).not.toBeNull();
    expect(mesh!.geometry.getAttribute("position").count).toBeGreaterThan(8);
    const faces: THREE.Mesh[] = [];
    obj.traverse((child) => {
      if (child.userData?.[SVG3DX_GLYPH]) faces.push(child as THREE.Mesh);
    });
    expect(faces).toHaveLength(2);
    expect((faces[0]!.material as THREE.Material).side).toBe(THREE.FrontSide);
    expect(faces[1]!.rotation.y).toBeCloseTo(Math.PI);
    const local = new THREE.Vector3(10, 0, 0);
    mesh!.localToWorld(local);
    expect(local.x).toBeCloseTo(20);
    expect(local.y).toBeCloseTo(10);
    expect(local.z).toBeCloseTo(40);
    const nodePos = new THREE.Vector3();
    obj.getWorldPosition(nodePos);
    expect(nodePos.x).toBeCloseTo(20);
    expect(nodePos.y).toBeCloseTo(0);
    expect(nodePos.z).toBeCloseTo(40);
  });

  it("writes leader strokes into paper SVG and keeps in-model glyphs", () => {
    const root = new THREE.Group();
    const label = buildPrimitive(
      "label",
      { tag: "N1", text: "进气口", from: [0, 0, 0] },
      [1, 0, 0, 0, 1, 0, 0, 0, 1, 40, 0, 20],
      "solid"
    )!;
    root.add(label);
    root.add(
      buildPrimitive(
        "dimension",
        { form: "linear", from: [0, 0, 0], to: [80, 0, 0], text: "80" },
        identity,
        "solid"
      )!
    );
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    camera.position.set(40, -180, 60);
    camera.lookAt(40, 0, 0);
    camera.updateMatrixWorld(true);
    const svg = buildAnnotationPaperSvg(root, camera, 400, 400);
    expect(svg).toContain("<svg");
    expect(svg).toContain("<path ");
    expect(svg).not.toContain("<text");
    expect(glyphMesh(label)).not.toBeNull();
    expect(annotationCaption({ kind: "label", tag: "N1", text: "进气口", color: "#000" })).toBe(
      "N1 进气口"
    );
  });

  it("keeps glyph text in the scene for capture when HTML plates are off", () => {
    const root = new THREE.Group();
    root.add(
      buildPrimitive(
        "label",
        { tag: "V1", text: "示例设备" },
        identity,
        "solid"
      )!
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    const overlay = new AnnotationOverlay(host);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    camera.position.set(0, -200, 80);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    overlay.setHtmlPlatesVisible(false);
    overlay.sync(root, camera, 400, 400);
    const mesh = glyphMesh(root);
    overlay.dispose();
    host.remove();
    expect(mesh).not.toBeNull();
    expect(mesh!.visible).toBe(true);
  });
});
