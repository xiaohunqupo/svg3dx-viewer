import * as THREE from "three";

const SVG3DX_ANNOTATION = "svg3dxAnnotation";
const SVG3DX_PLATE = "svg3dxPlate";
const SVG3DX_SHELF = "svg3dxShelf";

export type AnnotationKind = "label" | "dimension";

export interface AnnotationPlate {
  kind: AnnotationKind;
  tag: string;
  text: string;
  color: string;
}

export const ANNOTATION_INK_FONT_PX = 12;
const SHELF_PAD = 4;
const TEXT_GAP = 2;

export type AnnotationInkMode = "browse" | "print";

export interface AnnotationInkItem {
  kind: AnnotationKind;
  caption: string;
  color: string;
  x: number;
  y: number;
  opacity: number;
  textX: number;
  textY: number;
  textWidth: number;
  shelf: { x1: number; y1: number; x2: number; y2: number } | null;
  hit: { left: number; top: number; right: number; bottom: number };
  obj: THREE.Object3D;
}

export interface AnnotationStroke {
  color: string;
  points: { x: number; y: number }[];
  dot?: { x: number; y: number; r: number };
}

export function annotationCaption(plate: AnnotationPlate): string {
  const tag = plate.tag.trim();
  const text = plate.text.trim();
  if (tag && text) return `${tag} ${text}`;
  return tag || text;
}

function ancestorVisible(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function isWorldHelper(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const name = cur.name || "";
    if (
      name.startsWith("svg3dx-world-") ||
      (cur as THREE.Object3D & { isSvg3dxPlaneHelper?: boolean })
        .isSvg3dxPlaneHelper ||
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

function projectPoint(
  world: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number
): { x: number; y: number; behind: boolean } {
  const ndc = world.clone().project(camera);
  return {
    x: (ndc.x * 0.5 + 0.5) * width,
    y: (-ndc.y * 0.5 + 0.5) * height,
    behind: ndc.z > 1,
  };
}

function measureCaption(caption: string, fontPx: number): number {
  if (typeof document === "undefined") {
    return Math.max(caption.length, 1) * fontPx * 0.62;
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return Math.max(caption.length, 1) * fontPx * 0.62;
  ctx.font = `${fontPx}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  const width = ctx.measureText(caption).width;
  return width > 0 ? width : Math.max(caption.length, 1) * fontPx * 0.62;
}

function lineColor(obj: THREE.Object3D, fallback: string): string {
  const line = obj as THREE.Line;
  const mat = line.material as THREE.LineBasicMaterial | undefined;
  if (mat?.color) return `#${mat.color.getHexString()}`;
  return fallback;
}

/** Collect camera-facing annotation captions in CSS pixels. */
export function collectAnnotationInk(
  root: THREE.Object3D,
  camera: THREE.Camera,
  width: number,
  height: number,
  mode: AnnotationInkMode = "browse",
  fontPx = ANNOTATION_INK_FONT_PX
): AnnotationInkItem[] {
  const items: AnnotationInkItem[] = [];
  const world = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    const plate = obj.userData?.[SVG3DX_PLATE] as AnnotationPlate | undefined;
    if (!plate || !ancestorVisible(obj)) return;
    const caption = annotationCaption(plate);
    if (!caption) return;
    world.setFromMatrixPosition(obj.matrixWorld);
    const hidden = occluded(root, camera, world);
    if (mode === "print" && hidden) return;
    const proj = projectPoint(world, camera, width, height);
    if (proj.behind) return;
    const textWidth = measureCaption(caption, fontPx);
    let textX = proj.x - textWidth / 2;
    let textY = proj.y - TEXT_GAP;
    let shelf: AnnotationInkItem["shelf"] = null;
    if (plate.kind === "label") {
      const shelfW = Math.max(textWidth + SHELF_PAD * 2, 16);
      const x1 = proj.x;
      const x2 = proj.x + shelfW;
      shelf = { x1, y1: proj.y, x2, y2: proj.y };
      textX = x1 + SHELF_PAD;
      textY = proj.y - TEXT_GAP;
    } else {
      textY = proj.y - 4;
    }
    const left = Math.min(textX, shelf?.x1 ?? textX) - 2;
    const right = Math.max(textX + textWidth, shelf?.x2 ?? textX + textWidth) + 2;
    const top = textY - fontPx - 2;
    const bottom = (shelf?.y1 ?? proj.y) + 4;
    items.push({
      kind: plate.kind,
      caption,
      color: plate.color,
      x: proj.x,
      y: proj.y,
      opacity: mode === "browse" && hidden ? 0.38 : 1,
      textX,
      textY,
      textWidth,
      shelf,
      hit: { left, top, right, bottom },
      obj,
    });
  });
  return items;
}

export function paintAnnotationInk(
  ctx: CanvasRenderingContext2D,
  items: AnnotationInkItem[],
  fontPx = ANNOTATION_INK_FONT_PX
): void {
  ctx.save();
  ctx.font = `${fontPx}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.lineWidth = 1;
  for (const item of items) {
    ctx.globalAlpha = item.opacity;
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    if (item.shelf) {
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(item.shelf.x1, item.shelf.y1);
      ctx.lineTo(item.shelf.x2, item.shelf.y2);
      ctx.stroke();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(item.shelf.x1, item.shelf.y1);
      ctx.lineTo(item.shelf.x2, item.shelf.y2);
      ctx.stroke();
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.strokeText(item.caption, item.textX, item.textY);
    ctx.fillStyle = item.color;
    ctx.fillText(item.caption, item.textX, item.textY);
  }
  ctx.restore();
}

export function applyAnnotationShelfVisibility(
  root: THREE.Object3D,
  visible: boolean
): void {
  root.traverse((obj) => {
    if (obj.userData?.[SVG3DX_SHELF]) obj.visible = visible;
  });
}

function projectWorld(
  point: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number
): { x: number; y: number } | null {
  const proj = projectPoint(point, camera, width, height);
  if (proj.behind) return null;
  return { x: proj.x, y: proj.y };
}

/** Project visible annotation lines and dots into the current view. */
export function collectAnnotationStrokes(
  root: THREE.Object3D,
  camera: THREE.Camera,
  width: number,
  height: number
): AnnotationStroke[] {
  const strokes: AnnotationStroke[] = [];
  const world = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!ancestorVisible(obj)) return;
    let annotated = false;
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur.userData?.[SVG3DX_ANNOTATION]) {
        annotated = cur.visible;
        break;
      }
      cur = cur.parent;
    }
    if (!annotated) return;
    if (obj.userData?.[SVG3DX_SHELF]) return;
    const line = obj as THREE.Line;
    if (line.isLine) {
      const pos = line.geometry?.getAttribute("position");
      if (!pos || pos.count < 2) return;
      const points: { x: number; y: number }[] = [];
      for (let i = 0; i < pos.count; i++) {
        world.fromBufferAttribute(pos, i);
        line.localToWorld(world);
        const proj = projectWorld(world, camera, width, height);
        if (!proj) return;
        points.push(proj);
      }
      strokes.push({ color: lineColor(line, "#1a477a"), points });
      return;
    }
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry?.type === "SphereGeometry") {
      mesh.getWorldPosition(world);
      const center = projectWorld(world, camera, width, height);
      if (!center) return;
      const edge = world.clone();
      edge.x += 1.6;
      const edgeProj = projectWorld(edge, camera, width, height);
      const r = edgeProj
        ? Math.max(2, Math.hypot(edgeProj.x - center.x, edgeProj.y - center.y))
        : 3;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      strokes.push({
        color: mat?.color ? `#${mat.color.getHexString()}` : "#1a477a",
        points: [],
        dot: { ...center, r },
      });
    }
  });
  return strokes;
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function n(v: number): string {
  return String(Math.round(v * 100) / 100);
}

/** Paper SVG for the current view: optional raster plus vector annotations. */
export function buildAnnotationPaperSvg(
  root: THREE.Object3D,
  camera: THREE.Camera,
  width: number,
  height: number,
  imageHref?: string | null
): string {
  const strokes = imageHref
    ? []
    : collectAnnotationStrokes(root, camera, width, height);
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${n(width)} ${n(height)}" width="${n(width)}" height="${n(height)}">`,
  ];
  if (imageHref) {
    parts.push(
      `<image href="${xmlEscape(imageHref)}" xlink:href="${xmlEscape(imageHref)}" x="0" y="0" width="${n(width)}" height="${n(height)}"/>`
    );
  }
  parts.push(`<g fill="none" stroke-linecap="round" stroke-linejoin="round">`);
  for (const stroke of strokes) {
    if (stroke.dot) {
      parts.push(
        `<circle cx="${n(stroke.dot.x)}" cy="${n(stroke.dot.y)}" r="${n(stroke.dot.r)}" fill="${stroke.color}" stroke="none"/>`
      );
      continue;
    }
    if (stroke.points.length < 2) continue;
    const d = stroke.points
      .map((p, i) => `${i === 0 ? "M" : "L"}${n(p.x)} ${n(p.y)}`)
      .join(" ");
    parts.push(
      `<path d="${d}" stroke="${stroke.color}" stroke-width="1"/>`
    );
  }
  parts.push(`</g></svg>`);
  return parts.join("");
}

export class AnnotationInkLayer {
  readonly canvas: HTMLCanvasElement;
  private items: AnnotationInkItem[] = [];

  constructor(host: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "svg3dx-annotation-ink";
    this.canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;";
    host.appendChild(this.canvas);
  }

  getItems(): AnnotationInkItem[] {
    return this.items;
  }

  hitItem(clientX: number, clientY: number): AnnotationInkItem | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i]!;
      if (
        x >= item.hit.left &&
        x <= item.hit.right &&
        y >= item.hit.top &&
        y <= item.hit.bottom
      ) {
        return item;
      }
    }
    return null;
  }

  paint(
    root: THREE.Object3D,
    camera: THREE.Camera,
    width: number,
    height: number,
    visible: boolean,
    mode: AnnotationInkMode = "browse"
  ): AnnotationInkItem[] {
    this.items = collectAnnotationInk(root, camera, width, height, mode);
    const dpr =
      typeof window === "undefined" ? 1 : Math.max(1, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.canvas.style.display = visible ? "block" : "none";
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return this.items;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (visible) paintAnnotationInk(ctx, this.items);
    return this.items;
  }

  paintOnto(
    ctx: CanvasRenderingContext2D,
    root: THREE.Object3D,
    camera: THREE.Camera,
    cssWidth: number,
    cssHeight: number,
    scaleX: number,
    scaleY: number
  ): AnnotationInkItem[] {
    const items = collectAnnotationInk(
      root,
      camera,
      cssWidth,
      cssHeight,
      "print"
    );
    ctx.save();
    ctx.scale(scaleX, scaleY);
    paintAnnotationInk(ctx, items);
    ctx.restore();
    return items;
  }

  dispose(): void {
    this.canvas.remove();
    this.items = [];
  }
}
