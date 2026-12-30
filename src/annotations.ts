import * as THREE from "three";
import type { EvaluationResult, GeometryInstruction, Value } from "./types.js";
import {
  type MaterialLibrary,
  resolveAppearance,
  toThreeLineMaterial,
  toThreeMaterial,
} from "./materials.js";
import { buildSectionFaceGeometry } from "./solids.js";
import {
  dimensionDriveParam,
  parseDimensionMeasure,
  splitDimensionCaption,
} from "./dimensionParam.js";
import type { ParamMap } from "./wasm.js";
import { getPickData, pickPathFromObject } from "./pick.js";
import { mat4x3ToMatrix4 } from "./transform.js";
import {
  AnnotationInkLayer,
  buildAnnotationPaperSvg,
  type AnnotationInkItem,
} from "./annotationInk.js";

export const SVG3DX_ANNOTATION = "svg3dxAnnotation";
export const SVG3DX_PLATE = "svg3dxPlate";
export const SVG3DX_GLYPH = "svg3dxGlyph";
export const SVG3DX_ARROW = "svg3dxArrow";
/** Same default size as `<s3dx:text>`, in model length units. */
export const ANNOTATION_FONT_SIZE = 16;
export const SVG3DX_ANNOTATION_PICK = "svg3dx-annotation-pick";
export const SVG3DX_ANNOTATION_DRAG = "svg3dx-annotation-drag";
export const SVG3DX_ANNOTATION_VALUE = "svg3dx-annotation-value";

export interface AnnotationPickDetail {
  path: string;
}

export interface AnnotationDragDetail {
  path: string;
  transform?: string;
  offset?: string;
}

export interface AnnotationValueDetail {
  path: string;
  tag: string;
  text: string;
  value: number;
}

export type AnnotationKind = "label" | "dimension";

export interface AnnotationPlate {
  kind: AnnotationKind;
  tag: string;
  text: string;
  color: string;
}

function num(v: Value | undefined, fallback = 0): number {
  return typeof v === "number" ? v : fallback;
}

function str(v: Value | undefined): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

function bool(v: Value | undefined): boolean {
  return v === true || v === 1 || v === "true";
}

function point(v: Value | undefined): THREE.Vector3 | null {
  if (Array.isArray(v) && v.length >= 2) {
    return new THREE.Vector3(Number(v[0]), Number(v[1]), Number(v[2] ?? 0));
  }
  if (typeof v === "string") {
    const nums = v.trim().split(/[\s,]+/).map(Number);
    if (nums.length >= 2 && nums.every(Number.isFinite)) {
      return new THREE.Vector3(nums[0]!, nums[1]!, nums[2] ?? 0);
    }
  }
  return null;
}

function colorCss(styles: Record<string, Value>, library: MaterialLibrary): string {
  const [r, g, b] = annotationRgb(styles, library);
  const to = (c: number) =>
    Math.round(Math.min(1, Math.max(0, c)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

function annotationRgb(
  styles: Record<string, Value>,
  library: MaterialLibrary
): [number, number, number] {
  const appearance = resolveAppearance(styles, library);
  const [r, g, b] = appearance.color;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum > 0.55) return [0.1, 0.28, 0.48];
  return [r, g, b];
}

function annotationMaterial(
  styles: Record<string, Value>,
  library: MaterialLibrary
): THREE.LineBasicMaterial {
  const appearance = resolveAppearance(styles, library);
  const material = toThreeLineMaterial(appearance);
  const [r, g, b] = annotationRgb(styles, library);
  material.color.setRGB(r, g, b);
  material.depthTest = false;
  material.depthWrite = false;
  return material;
}

function lineFromPoints(
  pts: THREE.Vector3[],
  material: THREE.LineBasicMaterial
): THREE.Line {
  const geom = new THREE.BufferGeometry().setFromPoints(pts);
  const line = new THREE.Line(geom, material);
  line.renderOrder = 8;
  return line;
}

function addArrow(
  group: THREE.Group,
  tip: THREE.Vector3,
  dir: THREE.Vector3,
  planeN: THREE.Vector3,
  size: number,
  material: THREE.LineBasicMaterial
): void {
  const arrow = new THREE.Group();
  arrow.userData[SVG3DX_ARROW] = {
    tip: tip.toArray(),
    dir: dir.clone().normalize().toArray(),
    size,
  };
  writeArrowLines(arrow, planeN, material);
  group.add(arrow);
}

function writeArrowLines(
  arrow: THREE.Group,
  planeN: THREE.Vector3,
  material: THREE.LineBasicMaterial
): void {
  const data = arrow.userData[SVG3DX_ARROW] as {
    tip: number[];
    dir: number[];
    size: number;
  };
  const tip = new THREE.Vector3().fromArray(data.tip);
  const d = new THREE.Vector3().fromArray(data.dir).normalize();
  const side = new THREE.Vector3().crossVectors(planeN, d);
  if (side.lengthSq() < 1e-12) side.set(0, 0, 1).cross(d);
  if (side.lengthSq() < 1e-12) side.set(0, 1, 0).cross(d);
  side.normalize().multiplyScalar(data.size * 0.35);
  const base = tip.clone().sub(d.clone().multiplyScalar(data.size));
  while (arrow.children.length) {
    const child = arrow.children[0]!;
    arrow.remove(child);
    const line = child as THREE.Line;
    line.geometry?.dispose();
  }
  arrow.add(lineFromPoints([tip, base.clone().add(side)], material));
  arrow.add(lineFromPoints([tip, base.clone().sub(side)], material));
}

export function orientAnnotationArrows(
  root: THREE.Object3D,
  camera: THREE.Camera
): void {
  const view = new THREE.Vector3();
  camera.getWorldDirection(view);
  root.traverse((obj) => {
    if (!obj.userData?.[SVG3DX_ARROW]) return;
    const line = obj.children.find((c) => (c as THREE.Line).isLine) as
      | THREE.Line
      | undefined;
    const material = (line?.material as THREE.LineBasicMaterial) ?? null;
    if (!material) return;
    writeArrowLines(obj as THREE.Group, view, material);
  });
}

function planeNormal(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3 {
  const n = new THREE.Vector3().crossVectors(a, b);
  if (n.lengthSq() < 1e-12) {
    n.set(0, 0, 1);
    if (Math.abs(a.z) > 0.9 * a.length()) n.set(0, 1, 0);
  }
  return n.normalize();
}

function sampleArc(
  center: THREE.Vector3,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  major: boolean
): { pts: THREE.Vector3[]; normal: THREE.Vector3; start: THREE.Vector3; end: THREE.Vector3; sweep: number } | null {
  const u = from.clone().sub(center);
  const v = to.clone().sub(center);
  if (u.lengthSq() < 1e-12 || v.lengthSq() < 1e-12) return null;
  const n = new THREE.Vector3().crossVectors(u, v);
  if (n.lengthSq() < 1e-16) return null;
  n.normalize();
  const x = u.clone().normalize();
  const y = new THREE.Vector3().crossVectors(n, x).normalize();
  let sweep = Math.acos(THREE.MathUtils.clamp(u.clone().normalize().dot(v.clone().normalize()), -1, 1));
  if (major) sweep = Math.PI * 2 - sweep;
  const steps = Math.max(8, Math.ceil((sweep / Math.PI) * 24));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (sweep * i) / steps;
    pts.push(
      center
        .clone()
        .addScaledVector(x, Math.cos(t) * radius)
        .addScaledVector(y, Math.sin(t) * radius)
    );
  }
  return { pts, normal: n, start: pts[0]!, end: pts[pts.length - 1]!, sweep };
}

function annotationCaption(plate: AnnotationPlate): string {
  const tag = plate.tag.trim();
  const text = plate.text.trim();
  if (plate.kind === "dimension") return text || tag;
  if (tag && text) return `${tag} ${text}`;
  return tag || text;
}

function buildAnnotationGlyphs(
  plate: AnnotationPlate,
  styles: Record<string, Value>,
  library: MaterialLibrary,
  anchor: "start" | "middle"
): THREE.Mesh | null {
  const caption = annotationCaption(plate);
  if (!caption) return null;
  const face = buildSectionFaceGeometry({
    shapes: [
      {
        tag: "text",
        text: caption,
        x: 0,
        y: 0,
        "font-size": ANNOTATION_FONT_SIZE,
        "font-family": "Noto Sans SC",
        "text-anchor": anchor,
        "dominant-baseline": "alphabetic",
      },
    ],
  } as Value);
  if (!face) return null;
  const [r, g, b] = annotationRgb(styles, library);
  const appearance = resolveAppearance(
    { ...styles, fill: [r, g, b, 1], opacity: 1 },
    library
  );
  const material = toThreeMaterial(appearance, "solid");
  material.side = THREE.FrontSide;
  const mesh = new THREE.Mesh(frontFacingGlyphGeometry(face), material);
  mesh.userData[SVG3DX_GLYPH] = true;
  mesh.renderOrder = 9;
  return mesh;
}

/** Drop the mirrored back cap so a rotated copy can supply a readable reverse. */
function frontFacingGlyphGeometry(
  geom: THREE.BufferGeometry
): THREE.BufferGeometry {
  const pos = geom.getAttribute("position");
  const nrm = geom.getAttribute("normal");
  const uv = geom.getAttribute("uv");
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i + 2 < pos.count; i += 3) {
    const nz = (nrm.getZ(i) + nrm.getZ(i + 1) + nrm.getZ(i + 2)) / 3;
    if (nz < 0) continue;
    for (let k = 0; k < 3; k++) {
      positions.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
      normals.push(nrm.getX(i + k), nrm.getY(i + k), nrm.getZ(i + k));
      if (uv) uvs.push(uv.getX(i + k), uv.getY(i + k));
    }
  }
  geom.dispose();
  const front = new THREE.BufferGeometry();
  front.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  front.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  if (uvs.length) {
    front.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  }
  return front;
}

function attachPlate(
  group: THREE.Group,
  plate: AnnotationPlate,
  matrix: THREE.Matrix4,
  styles: Record<string, Value>,
  library: MaterialLibrary,
  textAnchor: "start" | "middle"
): THREE.Object3D {
  const holder = new THREE.Group();
  holder.userData[SVG3DX_PLATE] = plate;
  const glyphs = buildAnnotationGlyphs(plate, styles, library, textAnchor);
  if (glyphs) {
    holder.add(glyphs);
    const back = glyphs.clone();
    back.rotation.y = Math.PI;
    back.userData[SVG3DX_GLYPH] = true;
    holder.add(back);
  }
  holder.applyMatrix4(matrix);
  group.add(holder);
  return holder;
}

/**
 * Keep the caption on the outer side of the dimension line or arc.
 * `outward` is in the annotation local frame; omitted means glyph up.
 */
function shiftCaptionOutside(
  holder: THREE.Object3D,
  outward: THREE.Vector3 | null,
  gap: number
): void {
  const glyphs = holder.children.filter(
    (child) => child.userData?.[SVG3DX_GLYPH]
  ) as THREE.Mesh[];
  const front = glyphs[0];
  if (!front) return;
  front.geometry.computeBoundingBox();
  const box = front.geometry.boundingBox;
  if (!box) return;
  holder.updateMatrix();
  const up = new THREE.Vector3(0, 1, 0).transformDirection(holder.matrix);
  const normal = new THREE.Vector3(0, 0, 1).transformDirection(holder.matrix);
  const out = (outward ?? up).clone();
  out.addScaledVector(normal, -out.dot(normal));
  if (out.lengthSq() < 1e-12) out.copy(up);
  else out.normalize();
  const align = up.dot(out);
  if (Math.abs(align) < 1e-6) {
    const local = out
      .clone()
      .transformDirection(holder.matrix.clone().invert())
      .multiplyScalar(gap - box.min.y);
    for (const glyph of glyphs) glyph.position.copy(local);
    return;
  }
  const shift =
    align > 0 ? gap / align - box.min.y : gap / align - box.max.y;
  for (const glyph of glyphs) glyph.position.y = shift;
}

function captionOutward(
  hint: THREE.Vector3,
  planeN: THREE.Vector3
): THREE.Vector3 | null {
  const out = hint.clone();
  if (planeN.lengthSq() > 1e-12) {
    const n = planeN.clone().normalize();
    out.addScaledVector(n, -out.dot(n));
  }
  if (out.lengthSq() < 1e-12) return null;
  return out.normalize();
}

export function applyAnnotationGlyphVisibility(
  root: THREE.Object3D,
  visible: boolean
): void {
  root.traverse((obj) => {
    if (obj.userData?.[SVG3DX_GLYPH]) obj.visible = visible;
  });
}

/** Dimension text stays on local XY: +X writing, +Y up. `at` is the local anchor. */
function dimensionTextAt(at: THREE.Vector3): THREE.Matrix4 {
  return new THREE.Matrix4().makeTranslation(at.x, at.y, at.z);
}

/**
 * Front of a dimension plane, camera-independent: the side whose normal
 * points along the dominant local axis, preferring +Z, then +X, then +Y.
 */
function readablePlaneNormal(planeN: THREE.Vector3): THREE.Vector3 {
  const n = planeN.clone();
  if (n.lengthSq() < 1e-12) n.set(0, 0, 1);
  n.normalize();
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);
  if (az >= ax && az >= ay) {
    if (n.z < 0) n.negate();
  } else if (ax >= ay) {
    if (n.x < 0) n.negate();
  } else if (n.y < 0) {
    n.negate();
  }
  return n;
}

/** Page up on the chosen front: local +Y on a near-horizontal plane, else local +Z. */
function dimensionTextUp(planeN: THREE.Vector3): THREE.Vector3 {
  const horizontal =
    Math.abs(planeN.z) >= Math.abs(planeN.x) &&
    Math.abs(planeN.z) >= Math.abs(planeN.y);
  const axis = horizontal
    ? new THREE.Vector3(0, 1, 0)
    : new THREE.Vector3(0, 0, 1);
  const up = axis.addScaledVector(planeN, -axis.dot(planeN));
  if (up.lengthSq() < 1e-8) {
    up.set(1, 0, 0).addScaledVector(planeN, -planeN.x);
  }
  if (up.lengthSq() < 1e-8) up.set(0, 1, 0);
  return up.normalize();
}

/**
 * Dimension text in the dimension-line / dimension-arc plane.
 * The front faces the readable side of that plane. Writing follows `dir`,
 * reversed when that would put the caption upside down on that front.
 */
function dimensionTextAlong(
  at: THREE.Vector3,
  dir: THREE.Vector3,
  planeN: THREE.Vector3
): THREE.Matrix4 {
  const x = dir.clone();
  if (x.lengthSq() < 1e-12) x.set(1, 0, 0);
  x.normalize();
  const z = readablePlaneNormal(planeN);
  let y = new THREE.Vector3().crossVectors(z, x);
  if (y.lengthSq() < 1e-12) {
    y.set(0, 0, 1).cross(x);
    if (y.lengthSq() < 1e-12) y.set(0, 1, 0).cross(x);
  }
  y.normalize();
  const up = dimensionTextUp(z);
  if (Math.abs(x.dot(up)) > Math.SQRT1_2) {
    if (x.dot(up) < 0) x.negate();
  } else if (y.dot(up) < 0) {
    x.negate();
  }
  y.crossVectors(z, x).normalize();
  z.crossVectors(x, y).normalize();
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(at);
}

/**
 * Radius text plane: a radius is a single segment, so it defines no plane.
 * Take the plane through the radius closest to local XY: drop the radius
 * component of local +Z. A radius parallel to Z uses local +Y.
 */
function radiusPlaneNormal(dir: THREE.Vector3): THREE.Vector3 {
  const d = dir.clone();
  if (d.lengthSq() < 1e-12) return new THREE.Vector3(0, 0, 1);
  d.normalize();
  const n = new THREE.Vector3(0, 0, 1).addScaledVector(d, -d.z);
  if (n.lengthSq() < 1e-12) n.set(0, 1, 0);
  return n.normalize();
}

/** `text-plane="local"` puts the caption back on the annotation local XY. */
function dimensionTextOnLocalPlane(params: Record<string, Value>): boolean {
  return str(params["text-plane"]).trim() === "local";
}

const SVG3DX_LEADER = "svg3dxLeader";
export const SVG3DX_SHELF = "svg3dxShelf";

function markLeader(obj: THREE.Object3D): void {
  obj.userData[SVG3DX_LEADER] = true;
}

function clearLeaders(group: THREE.Group): void {
  const remove = group.children.filter((child) => child.userData?.[SVG3DX_LEADER]);
  for (const child of remove) {
    group.remove(child);
    child.traverse((node) => {
      const mesh = node as THREE.Mesh;
      mesh.geometry?.dispose();
    });
  }
}

function labelMaterial(group: THREE.Group): THREE.LineBasicMaterial | null {
  const stored = group.userData.svg3dxLabelMaterial as
    | THREE.LineBasicMaterial
    | undefined;
  if (stored) return stored;
  const line = group.children.find((child) => (child as THREE.Line).isLine) as
    | THREE.Line
    | undefined;
  return (line?.material as THREE.LineBasicMaterial) ?? null;
}

/** Parent-space point into the label group's local frame. */
function labelLocalPoint(group: THREE.Group, parentPoint: THREE.Vector3): THREE.Vector3 {
  group.updateMatrix();
  return parentPoint.clone().applyMatrix4(group.matrix.clone().invert());
}

/** `from` / `via` stay in parent space; the plate sits at the transformed origin. */
export function rebuildLabelLeader(group: THREE.Group, platePos: THREE.Vector3): void {
  clearLeaders(group);
  const fromArr = group.userData.svg3dxLabelFrom as number[] | null | undefined;
  if (!fromArr) return;
  const from = labelLocalPoint(group, new THREE.Vector3().fromArray(fromArr));
  if (from.distanceTo(platePos) <= 1e-8) return;
  const material = labelMaterial(group);
  if (!material) return;
  const viaArr = group.userData.svg3dxLabelVia as number[] | null | undefined;
  const via = viaArr
    ? labelLocalPoint(group, new THREE.Vector3().fromArray(viaArr))
    : null;
  const pts = [from];
  if (
    via &&
    via.distanceTo(from) > 1e-8 &&
    via.distanceTo(platePos) > 1e-8
  ) {
    pts.push(via);
  }
  pts.push(platePos.clone());
  const leader = lineFromPoints(pts, material);
  markLeader(leader);
  group.add(leader);
  const incoming = platePos.clone().sub(pts[pts.length - 2]!);
  if (incoming.lengthSq() > 1e-12) {
    incoming.normalize();
    const shelf = lineFromPoints(
      [platePos.clone(), platePos.clone().addScaledVector(incoming, 8)],
      material
    );
    markLeader(shelf);
    shelf.userData[SVG3DX_SHELF] = true;
    group.add(shelf);
  }
  const term = str(group.userData.svg3dxLabelTerm as Value) || "arrow";
  const dir = pts[1]!.clone().sub(from);
  if (term === "arrow" && dir.lengthSq() > 1e-12) {
    const before = group.children.length;
    addArrow(
      group,
      from,
      dir.clone().negate(),
      planeNormal(dir, new THREE.Vector3(0, 0, 1)),
      6,
      material
    );
    const arrow = group.children[before];
    if (arrow) markLeader(arrow);
  } else if (term === "dot") {
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(1.6, 10, 8),
      new THREE.MeshBasicMaterial({
        color: material.color,
        depthTest: false,
        depthWrite: false,
      })
    );
    dot.position.copy(from);
    dot.renderOrder = 8;
    markLeader(dot);
    group.add(dot);
  }
}

export function buildLabelObject(
  params: Record<string, Value>,
  transform: number[],
  styles: Record<string, Value>,
  library: MaterialLibrary
): THREE.Object3D | null {
  const tag = str(params.tag).trim();
  const text = str(params.text).trim();
  if (!tag && !text) return null;
  const material = annotationMaterial(styles, library);
  const group = new THREE.Group();
  group.name = "label";
  group.userData[SVG3DX_ANNOTATION] = "label";
  group.userData.svg3dxLabelMaterial = material;
  const plateXf = mat4x3ToMatrix4(transform);
  group.userData.svg3dxLabelMatrix = plateXf.clone();
  const from = point(params.from);
  const via = point(params.via);
  group.userData.svg3dxLabelFrom = from ? from.toArray() : null;
  group.userData.svg3dxLabelVia = via ? via.toArray() : null;
  group.userData.svg3dxLabelTerm = str(params.terminator) || "arrow";
  // Pose lives on the label node so the editor gizmo sits on the text anchor.
  group.applyMatrix4(plateXf);
  rebuildLabelLeader(group, new THREE.Vector3());
  attachPlate(
    group,
    { kind: "label", tag, text, color: colorCss(styles, library) },
    new THREE.Matrix4(),
    styles,
    library,
    "start"
  );
  return group;
}

export function buildDimensionObject(
  params: Record<string, Value>,
  transform: number[],
  styles: Record<string, Value>,
  library: MaterialLibrary
): THREE.Object3D | null {
  const form = str(params.form) || "linear";
  const material = annotationMaterial(styles, library);
  const group = new THREE.Group();
  group.name = "dimension";
  group.userData[SVG3DX_ANNOTATION] = "dimension";
  const offset = point(params.offset) ?? new THREE.Vector3();
  group.userData.svg3dxDimOffset = offset.toArray();
  const plate: AnnotationPlate = {
    kind: "dimension",
    tag: str(params.tag).trim(),
    text: str(params.text),
    color: colorCss(styles, library),
  };

  if (form === "linear" || form === "diameter") {
    const from = point(params.from);
    const to = point(params.to);
    if (!from || !to || from.distanceTo(to) < 1e-8) return null;
    const a = from.clone().add(offset);
    const b = to.clone().add(offset);
    const dir = b.clone().sub(a);
    const n = planeNormal(dir, offset.lengthSq() > 1e-12 ? offset : new THREE.Vector3(0, 0, 1));
    const over = offset.lengthSq() > 1e-12 ? offset.clone().normalize().multiplyScalar(4) : new THREE.Vector3();
    group.add(lineFromPoints([from, a.clone().add(over)], material));
    group.add(lineFromPoints([to, b.clone().add(over)], material));
    group.add(lineFromPoints([a, b], material));
    const size = THREE.MathUtils.clamp(dir.length() * 0.08, 2, 8);
    addArrow(group, a, dir, n, size, material);
    addArrow(group, b, dir.clone().negate(), n, size, material);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const localPlane = dimensionTextOnLocalPlane(params);
    const holder = attachPlate(
      group,
      plate,
      localPlane ? dimensionTextAt(mid) : dimensionTextAlong(mid, dir, n),
      styles,
      library,
      "middle"
    );
    shiftCaptionOutside(
      holder,
      offset.lengthSq() > 1e-12
        ? captionOutward(offset, localPlane ? new THREE.Vector3(0, 0, 1) : n)
        : null,
      ANNOTATION_FONT_SIZE * 0.35
    );
  } else if (form === "radius") {
    const center = point(params.center);
    const to = point(params.to);
    if (!center || !to || center.distanceTo(to) < 1e-8) return null;
    const dir = to.clone().sub(center);
    const a = center.clone().add(offset);
    const b = to.clone().add(offset);
    const n = radiusPlaneNormal(dir);
    group.add(lineFromPoints([a, b], material));
    addArrow(group, b, dir, n, THREE.MathUtils.clamp(dir.length() * 0.12, 2, 8), material);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const localPlane = dimensionTextOnLocalPlane(params);
    const holder = attachPlate(
      group,
      plate,
      localPlane ? dimensionTextAt(mid) : dimensionTextAlong(mid, dir, n),
      styles,
      library,
      "middle"
    );
    shiftCaptionOutside(
      holder,
      offset.lengthSq() > 1e-12
        ? captionOutward(offset, localPlane ? new THREE.Vector3(0, 0, 1) : n)
        : null,
      ANNOTATION_FONT_SIZE * 0.35
    );
  } else if (form === "angle" || form === "arc") {
    const center = point(params.center);
    const from = point(params.from);
    const to = point(params.to);
    if (!center || !from || !to) return null;
    const measured = from.distanceTo(center);
    const radius = num(params.radius, measured);
    const arc = sampleArc(center, from, to, radius, bool(params.major));
    if (!arc) return null;
    if (form === "angle") {
      group.add(lineFromPoints([center, arc.start], material));
      group.add(lineFromPoints([center, arc.end], material));
    } else {
      group.add(lineFromPoints([from, arc.start], material));
      group.add(lineFromPoints([to, arc.end], material));
      if (arc.sweep > Math.PI / 2) {
        const mid = arc.pts[Math.floor(arc.pts.length / 2)]!;
        group.add(lineFromPoints([mid, center], material));
      }
    }
    group.add(lineFromPoints(arc.pts, material));
    const startDir = arc.pts[1]!.clone().sub(arc.start);
    const endDir = arc.pts[arc.pts.length - 2]!.clone().sub(arc.end);
    const size = THREE.MathUtils.clamp(radius * 0.12, 2, 8);
    addArrow(group, arc.start, startDir.clone().negate(), arc.normal, size, material);
    addArrow(group, arc.end, endDir.clone().negate(), arc.normal, size, material);
    const mid = arc.pts[Math.floor(arc.pts.length / 2)]!;
    const iMid = Math.floor(arc.pts.length / 2);
    const tangent = arc.pts[Math.min(arc.pts.length - 1, iMid + 1)]!
      .clone()
      .sub(arc.pts[Math.max(0, iMid - 1)]!);
    const localPlane = dimensionTextOnLocalPlane(params);
    const holder = attachPlate(
      group,
      plate,
      localPlane
        ? dimensionTextAt(mid)
        : dimensionTextAlong(mid, tangent, arc.normal),
      styles,
      library,
      "middle"
    );
    shiftCaptionOutside(
      holder,
      captionOutward(
        mid.clone().sub(center),
        localPlane ? new THREE.Vector3(0, 0, 1) : arc.normal
      ),
      ANNOTATION_FONT_SIZE * 0.35
    );
  } else {
    return null;
  }

  group.applyMatrix4(mat4x3ToMatrix4(transform));
  return group;
}

export function evaluationHasAnnotation(
  result: EvaluationResult,
  kind?: AnnotationKind
): boolean {
  const walk = (insts: GeometryInstruction[]): boolean => {
    for (const inst of insts) {
      if (inst.type === "primitive") {
        if (inst.kind === "label" && kind !== "dimension") return true;
        if (inst.kind === "dimension" && kind !== "label") return true;
      } else if (inst.type === "group" && Array.isArray(inst.children)) {
        if (walk(inst.children)) return true;
      } else if (inst.type === "bool_op" && Array.isArray(inst.operands)) {
        if (walk(inst.operands)) return true;
      }
    }
    return false;
  };
  if (walk(result.instructions)) return true;
  if (result.nested) {
    for (const nested of Object.values(result.nested)) {
      if (evaluationHasAnnotation(nested, kind)) return true;
    }
  }
  return false;
}

export function applyAnnotationVisibility(
  root: THREE.Object3D,
  labels: boolean,
  dimensions: boolean
): void {
  root.traverse((obj) => {
    const kind = obj.userData?.[SVG3DX_ANNOTATION] as AnnotationKind | undefined;
    if (kind === "label") obj.visible = labels;
    if (kind === "dimension") obj.visible = dimensions;
  });
}

function annotationRoot(obj: THREE.Object3D): THREE.Object3D {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.[SVG3DX_ANNOTATION]) return cur;
    cur = cur.parent;
  }
  return obj;
}

/** Prefer the defs path so Studio can edit the authored label / dimension. */
function annotationEditPath(obj: THREE.Object3D): string | null {
  const data = getPickData(annotationRoot(obj));
  if (data?.defsPath) return data.defsPath;
  return pickPathFromObject(annotationRoot(obj));
}

function matrixToS3dx(m: THREE.Matrix4): string {
  const e = m.elements;
  const n = (i: number) => {
    const v = e[i] ?? 0;
    return Math.abs(v) < 1e-9 ? "0" : String(Math.round(v * 1e6) / 1e6);
  };
  return `${n(0)} ${n(1)} ${n(2)} ${n(4)} ${n(5)} ${n(6)} ${n(8)} ${n(9)} ${n(10)} ${n(12)} ${n(13)} ${n(14)}`;
}

function isWorldHelper(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const name = cur.name || "";
    if (
      name.startsWith("svg3dx-world-") ||
      (cur as THREE.Object3D & { isSvg3dxPlaneHelper?: boolean }).isSvg3dxPlaneHelper ||
      cur.type === "AxesHelper"
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

function occluded(
  root: THREE.Object3D,
  camera: THREE.Camera,
  world: THREE.Vector3
): boolean {
  const raycaster = new THREE.Raycaster();
  const dir = world.clone().sub(camera.position);
  const dist = dir.length();
  if (dist < 1e-6) return false;
  raycaster.set(camera.position, dir.normalize());
  raycaster.far = dist - 0.5;
  const hits = raycaster.intersectObject(root, true);
  return hits.some((hit) => {
    if (isWorldHelper(hit.object)) return false;
    let cur: THREE.Object3D | null = hit.object;
    while (cur) {
      if (cur.userData?.[SVG3DX_ANNOTATION]) return false;
      cur = cur.parent;
    }
    return hit.object.visible && (hit.object as THREE.Mesh).isMesh;
  });
}

export class AnnotationOverlay {
  readonly el: HTMLElement;
  private nodes = new Map<THREE.Object3D, HTMLElement>();
  private readonly world = new THREE.Vector3();
  private root: THREE.Object3D | null = null;
  private camera: THREE.Camera | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private readonly ink: AnnotationInkLayer;
  private htmlPlatesVisible = false;
  private plateHits: { obj: THREE.Object3D; left: number; top: number; right: number; bottom: number }[] =
    [];
  private lastSize = { width: 1, height: 1 };
  private drag: {
    obj: THREE.Object3D;
    node: HTMLElement;
    x: number;
    y: number;
    moved: boolean;
    origin: THREE.Vector3;
    offset0: number[];
    position0: THREE.Vector3;
  } | null = null;
  /** Left-click that has not yet become an orbit or a plate drag. */
  private pendingClick: {
    obj: THREE.Object3D;
    node: HTMLElement;
    x: number;
    y: number;
  } | null = null;

  constructor(
    host: HTMLElement,
    private readonly onChange?: () => void
  ) {
    this.el = document.createElement("div");
    this.el.className = "svg3dx-annotation-overlay";
    this.el.style.cssText =
      "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2;";
    this.canvas = host.querySelector("canvas");
    host.appendChild(this.el);
    this.ink = new AnnotationInkLayer(host);
    this.canvas?.addEventListener("pointerdown", this.onCanvasPointerDown, true);
    this.canvas?.addEventListener("pointermove", this.onCanvasPointerMove);
    this.canvas?.addEventListener("pointerup", this.onCanvasPointerUp);
    this.canvas?.addEventListener("dblclick", this.onCanvasDblClick);
  }

  sync(
    root: THREE.Object3D,
    camera: THREE.Camera,
    width: number,
    height: number,
    params: ParamMap = {}
  ): void {
    this.root = root;
    this.camera = camera;
    this.lastSize = { width, height };
    orientAnnotationArrows(root, camera);
    applyAnnotationGlyphVisibility(root, !this.htmlPlatesVisible);
    this.el.style.display = this.htmlPlatesVisible ? "block" : "none";
    this.ink.paint(root, camera, width, height, false, "browse");
    this.plateHits = [];
    const seen = new Set<THREE.Object3D>();
    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      const plate = obj.userData?.[SVG3DX_PLATE] as AnnotationPlate | undefined;
      if (!plate) return;
      let visible = true;
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (!cur.visible) {
          visible = false;
          break;
        }
        cur = cur.parent;
      }
      seen.add(obj);
      let node = this.nodes.get(obj);
      if (!node) {
        node = document.createElement("div");
        node.className =
          plate.kind === "dimension"
            ? "svg3dx-dim-plate"
            : "svg3dx-label-plate";
        node.style.pointerEvents = "none";
        this.el.appendChild(node);
        this.nodes.set(obj, node);
      }
      if (node.dataset.editing !== "1") node.style.pointerEvents = "none";
      node.style.display = visible && this.htmlPlatesVisible ? "flex" : "none";
      if (visible) {
        this.world.setFromMatrixPosition(obj.matrixWorld);
        this.world.project(camera);
        if (this.world.z <= 1) {
          const x = (this.world.x * 0.5 + 0.5) * width;
          const y = (-this.world.y * 0.5 + 0.5) * height;
          this.plateHits.push({
            obj,
            left: x - 48,
            top: y - 20,
            right: x + 48,
            bottom: y + 12,
          });
        }
      }
      if (!visible || !this.htmlPlatesVisible) return;
      this.world.setFromMatrixPosition(obj.matrixWorld);
      const hidden = occluded(root, camera, this.world);
      this.world.project(camera);
      const behind = this.world.z > 1;
      node.style.display = behind ? "none" : "flex";
      node.style.opacity = hidden ? "0.38" : "1";
      const x = (this.world.x * 0.5 + 0.5) * width;
      const y = (-this.world.y * 0.5 + 0.5) * height;
      const lift = plate.kind === "dimension" ? "-120%" : "-100%";
      node.style.transform = `translate(-50%, ${lift}) translate(${x}px, ${y}px)`;
      if (node.dataset.editing === "1") return;
      node.replaceChildren();
      if (plate.tag) {
        const badge = document.createElement("span");
        badge.className = "svg3dx-label-badge";
        badge.textContent = plate.tag;
        if (plate.kind === "dimension") {
          const driven = dimensionDriveParam(plate.tag, params);
          badge.classList.toggle("is-driven", driven !== null);
          if (driven) badge.dataset.param = driven;
          else delete badge.dataset.param;
        } else {
          badge.style.background = plate.color;
        }
        node.appendChild(badge);
      }
      if (plate.text) {
        const parts =
          plate.kind === "dimension" ? splitDimensionCaption(plate.text) : null;
        if (parts?.prefix) {
          const prefix = document.createElement("span");
          prefix.className = "svg3dx-dim-affix";
          prefix.textContent = parts.prefix;
          node.appendChild(prefix);
        }
        const body = document.createElement("span");
        body.className = "svg3dx-label-text";
        body.textContent = parts ? parts.measure : plate.text;
        node.appendChild(body);
        if (parts?.suffix) {
          const suffix = document.createElement("span");
          suffix.className = "svg3dx-dim-affix";
          suffix.textContent = parts.suffix;
          node.appendChild(suffix);
        }
      }
    });
    for (const [obj, node] of this.nodes) {
      if (!seen.has(obj)) {
        node.remove();
        this.nodes.delete(obj);
      }
    }
  }

  setHtmlPlatesVisible(visible: boolean): void {
    this.htmlPlatesVisible = visible;
    this.el.style.display = visible ? "block" : "none";
    if (this.root) applyAnnotationGlyphVisibility(this.root, !visible);
  }

  htmlPlatesOn(): boolean {
    return this.htmlPlatesVisible;
  }

  inkItems(): AnnotationInkItem[] {
    const items: AnnotationInkItem[] = [];
    if (!this.root) return items;
    this.root.traverse((obj) => {
      const plate = obj.userData?.[SVG3DX_PLATE] as AnnotationPlate | undefined;
      if (!plate) return;
      let visible = true;
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (!cur.visible) {
          visible = false;
          break;
        }
        cur = cur.parent;
      }
      if (!visible) return;
      const caption = annotationCaption(plate);
      if (!caption) return;
      items.push({
        kind: plate.kind,
        caption,
        color: plate.color,
        x: 0,
        y: 0,
        opacity: 1,
        textX: 0,
        textY: 0,
        textWidth: 0,
        shelf: null,
        hit: { left: 0, top: 0, right: 0, bottom: 0 },
        obj,
      });
    });
    return items;
  }

  paintInkOnto(
    ctx: CanvasRenderingContext2D,
    cssWidth: number,
    cssHeight: number,
    scaleX: number,
    scaleY: number
  ): void {
    if (!this.root || !this.camera) return;
    this.ink.paintOnto(
      ctx,
      this.root,
      this.camera,
      cssWidth,
      cssHeight,
      scaleX,
      scaleY
    );
  }

  paperSvg(imageHref?: string | null): string | null {
    if (!this.root || !this.camera) return null;
    return buildAnnotationPaperSvg(
      this.root,
      this.camera,
      this.lastSize.width,
      this.lastSize.height,
      imageHref
    );
  }

  /** Label or dimension plate under the pointer, ignoring pointer-events. */
  hitPath(clientX: number, clientY: number): string | null {
    const hit = this.hitPlate(clientX, clientY);
    return hit ? annotationEditPath(hit.obj) : null;
  }

  private hitPlate(
    clientX: number,
    clientY: number
  ): { obj: THREE.Object3D; node: HTMLElement } | null {
    if (!this.htmlPlatesVisible) {
      const rect = this.el.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      for (let i = this.plateHits.length - 1; i >= 0; i--) {
        const hit = this.plateHits[i]!;
        if (x >= hit.left && x <= hit.right && y >= hit.top && y <= hit.bottom) {
          const node = this.nodes.get(hit.obj);
          return node ? { obj: hit.obj, node } : { obj: hit.obj, node: this.el };
        }
      }
      return null;
    }
    const entries = [...this.nodes.entries()].reverse();
    for (const [obj, node] of entries) {
      if (node.style.display === "none") continue;
      const rect = node.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return { obj, node };
      }
    }
    return null;
  }

  private readonly onCanvasPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const hit = this.hitPlate(event.clientX, event.clientY);
    if (!hit || hit.node.dataset.editing === "1") return;
    if (!this.htmlPlatesVisible) {
      this.pendingClick = {
        obj: hit.obj,
        node: hit.node,
        x: event.clientX,
        y: event.clientY,
      };
      return;
    }
    // Alt+drag repositions the plate. A plain drag stays a camera orbit.
    if (event.altKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const origin = new THREE.Vector3().setFromMatrixPosition(hit.obj.matrixWorld);
      const root = annotationRoot(hit.obj);
      this.drag = {
        obj: hit.obj,
        node: hit.node,
        x: event.clientX,
        y: event.clientY,
        moved: false,
        origin,
        offset0: [
          ...(((root.userData.svg3dxDimOffset as number[] | undefined) ?? [
            0, 0, 0,
          ]) as number[]),
        ],
        position0: root.position.clone(),
      };
      this.pendingClick = null;
      this.canvas?.setPointerCapture?.(event.pointerId);
      return;
    }
    this.pendingClick = {
      obj: hit.obj,
      node: hit.node,
      x: event.clientX,
      y: event.clientY,
    };
  };

  private readonly onCanvasPointerMove = (event: PointerEvent): void => {
    if (this.drag) {
      const dx = event.clientX - this.drag.x;
      const dy = event.clientY - this.drag.y;
      if (!this.drag.moved && dx * dx + dy * dy < 16) return;
      this.drag.moved = true;
      this.applyDrag(this.drag.obj, event.clientX, event.clientY);
      return;
    }
    if (this.pendingClick) {
      const dx = event.clientX - this.pendingClick.x;
      const dy = event.clientY - this.pendingClick.y;
      if (dx * dx + dy * dy >= 16) this.pendingClick = null;
    }
    if (!this.canvas || event.buttons !== 0) return;
    const hit = this.hitPlate(event.clientX, event.clientY);
    this.canvas.style.cursor = hit ? (event.altKey ? "move" : "pointer") : "";
  };

  private readonly onCanvasPointerUp = (event: PointerEvent): void => {
    if (this.drag) {
      const drag = this.drag;
      this.drag = null;
      if (this.canvas?.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
      if (!drag.moved) {
        this.emitPick(drag.obj);
        return;
      }
      this.emitDrag(drag.obj);
      return;
    }
    const pending = this.pendingClick;
    this.pendingClick = null;
    if (!pending || event.button !== 0) return;
    const dx = event.clientX - pending.x;
    const dy = event.clientY - pending.y;
    if (dx * dx + dy * dy >= 16) return;
    const hit = this.hitPlate(event.clientX, event.clientY);
    if (!hit || hit.obj !== pending.obj) return;
    this.emitPick(hit.obj);
  };

  private readonly onCanvasDblClick = (event: MouseEvent): void => {
    if (!this.htmlPlatesVisible) return;
    const hit = this.hitPlate(event.clientX, event.clientY);
    if (!hit) return;
    const plate = hit.obj.userData?.[SVG3DX_PLATE] as AnnotationPlate | undefined;
    if (!plate || plate.kind !== "dimension") return;
    event.preventDefault();
    event.stopPropagation();
    this.beginValueEdit(hit.node, hit.obj, plate);
  };

  private emitPick(obj: THREE.Object3D): void {
    const path = annotationEditPath(obj);
    if (!path) return;
    this.el.dispatchEvent(
      new CustomEvent<AnnotationPickDetail>(SVG3DX_ANNOTATION_PICK, {
        detail: { path },
        bubbles: true,
      })
    );
  }

  private emitDrag(obj: THREE.Object3D): void {
    const path = annotationEditPath(obj);
    if (!path) return;
    const root = annotationRoot(obj);
    const kind = root.userData?.[SVG3DX_ANNOTATION] as AnnotationKind | undefined;
    const detail: AnnotationDragDetail = { path };
    if (kind === "dimension") {
      const offset = (root.userData.svg3dxDimOffset as number[] | undefined) ?? [
        0, 0, 0,
      ];
      detail.offset = offset.map((v) => String(Math.round(v * 1e6) / 1e6)).join(" ");
    } else {
      root.updateMatrix();
      const plateMatrix = root.matrix.clone();
      root.userData.svg3dxLabelMatrix = plateMatrix;
      detail.transform = matrixToS3dx(plateMatrix);
    }
    this.el.dispatchEvent(
      new CustomEvent<AnnotationDragDetail>(SVG3DX_ANNOTATION_DRAG, {
        detail,
        bubbles: true,
      })
    );
  }

  private beginValueEdit(
    node: HTMLElement,
    obj: THREE.Object3D,
    plate: AnnotationPlate
  ): void {
    if (node.dataset.editing === "1") return;
    const body = node.querySelector(".svg3dx-label-text");
    if (!body) return;
    const parts = splitDimensionCaption(plate.text);
    const current = parts?.measure ?? plate.text;
    const input = document.createElement("input");
    input.className = "svg3dx-dim-edit";
    input.type = "text";
    input.inputMode = "decimal";
    input.value = current;
    input.size = Math.max(4, current.length);
    node.dataset.editing = "1";
    node.style.pointerEvents = "auto";
    body.replaceWith(input);
    input.focus();
    input.select();
    const finish = (commit: boolean) => {
      if (node.dataset.editing !== "1") return;
      node.dataset.editing = "0";
      node.style.pointerEvents = "none";
      const next = input.value.trim();
      const parsedNext = parseDimensionMeasure(next);
      const span = document.createElement("span");
      span.className = "svg3dx-label-text";
      span.textContent = current;
      input.replaceWith(span);
      if (!commit || parsedNext === null) return;
      const oldMeasure = parseDimensionMeasure(plate.text);
      if (oldMeasure !== null && parsedNext === oldMeasure) return;
      const path = annotationEditPath(obj);
      if (!path) return;
      this.el.dispatchEvent(
        new CustomEvent<AnnotationValueDetail>(SVG3DX_ANNOTATION_VALUE, {
          detail: { path, tag: plate.tag, text: plate.text, value: parsedNext },
          bubbles: true,
        })
      );
    };
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("pointerdown", (event) => event.stopPropagation());
    input.addEventListener("blur", () => finish(true));
  }

  private applyDrag(plateObj: THREE.Object3D, clientX: number, clientY: number): void {
    if (!this.drag || !this.camera || !this.root) return;
    const rect = this.el.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const view = new THREE.Vector3();
    this.camera.getWorldDirection(view);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      view,
      this.drag.origin
    );
    const hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, hit)) return;
    const delta = hit.clone().sub(this.drag.origin);
    const root = annotationRoot(plateObj);
    const kind = root.userData?.[SVG3DX_ANNOTATION] as AnnotationKind | undefined;
    if (kind === "dimension") {
      const parent = root.parent;
      const localDelta = delta.clone();
      if (parent) {
        const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
        localDelta.transformDirection(inv);
      }
      const base = this.drag.offset0;
      const next = [base[0]! + localDelta.x, base[1]! + localDelta.y, base[2]! + localDelta.z];
      root.userData.svg3dxDimOffset = next;
      root.position.copy(this.drag.position0).add(localDelta);
    } else {
      const world = this.drag.origin.clone().add(delta);
      const parent = root.parent;
      const local = world.clone();
      if (parent) parent.worldToLocal(local);
      root.position.copy(local);
      root.updateMatrix();
      const plateLocal = new THREE.Vector3();
      plateObj.getWorldPosition(plateLocal);
      root.worldToLocal(plateLocal);
      rebuildLabelLeader(root as THREE.Group, plateLocal);
    }
    this.root.updateMatrixWorld(true);
    this.onChange?.();
  }

  dispose(): void {
    this.canvas?.removeEventListener("pointerdown", this.onCanvasPointerDown, true);
    this.canvas?.removeEventListener("pointermove", this.onCanvasPointerMove);
    this.canvas?.removeEventListener("pointerup", this.onCanvasPointerUp);
    this.canvas?.removeEventListener("dblclick", this.onCanvasDblClick);
    this.nodes.clear();
    this.ink.dispose();
    this.el.remove();
  }
}
