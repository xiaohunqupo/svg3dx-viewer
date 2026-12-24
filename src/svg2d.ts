import * as THREE from "three";
import { Font, FontLoader } from "three/addons/loaders/FontLoader.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import helvetikerRegular from "./assets/helvetiker_regular.typeface.json";
import {
  defaultFontReady,
  layoutPaperTextShapes,
  paperBaselineShift,
} from "./fontOutlines.js";

const S3DX_NS_0_2 = "urn:s3dx:draft:0.2";

let defaultFont: Font | null = null;

/** Sync parse of the bundled Helvetiker face (vector glyph outlines). */
export function getDefaultSvg2dFont(): Font {
  if (!defaultFont) {
    defaultFont = new FontLoader().parse(helvetikerRegular);
  }
  return defaultFont;
}

/**
 * Turn ordinary SVG markup into Z-up world primitives on the XY plane
 * (svg3dx: XY = paper plane, +Z up). s3dx:* elements are ignored.
 *
 * Authoring: SVG paper coords (y grows downward). This layer mirrors Y so
 * paper-up maps to world +Y: world (x, y) ≈ (svgX, −svgY). To place a label
 * at world Y = W, write `y="-W"` (same X as the 3D content).
 *
 * Text uses font outline → ShapeGeometry (vector mesh, stays sharp when zoomed).
 * Glyphs come from the host default Noto Sans SC outlines. Canvas labels are
 * used only when that font file failed to load.
 * Supported: text, rect, circle, ellipse, line, polyline, polygon, path, g,
 * local `#id` `<use>`; element `transform` and root `viewBox` are applied.
 * `<image>` and external `<use>` are skipped (warn once). Presentation
 * attributes are honored; class/CSS rules are not fully resolved.
 */
export function buildSvg2dObjects(
  svgText: string,
  font: Font = getDefaultSvg2dFont()
): THREE.Group | null {
  if (typeof DOMParser === "undefined") return null;
  const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml");
  if (parsed.querySelector("parsererror")) return null;
  const root = parsed.documentElement;
  if (!root || root.localName.toLowerCase() !== "svg") return null;

  const content = new THREE.Group();
  content.name = "svg2d-content";
  const ctx: StyleCtx = {
    fill: "#2563eb",
    stroke: "none",
    strokeWidth: 1,
    fontSize: 16,
    fontFamily: "sans-serif",
    opacity: 1,
    textAnchor: "start",
    dominantBaseline: "alphabetic",
  };

  const useStack = new Set<string>();
  for (const child of Array.from(root.children)) {
    appendElement(child, content, ctx, font, parsed, useStack);
  }
  if (content.children.length === 0) return null;

  // SVG y grows downward; world +Y is "up" on the paper plane.
  content.scale.y = -1;

  const group = new THREE.Group();
  group.name = "svg2d";
  applyViewBox(root, group);
  group.add(content);
  return group;
}

interface StyleCtx {
  fill: string;
  stroke: string;
  strokeWidth: number;
  fontSize: number;
  fontFamily: string;
  opacity: number;
  textAnchor: "start" | "middle" | "end";
  dominantBaseline: string;
}

function isS3dx(el: Element): boolean {
  const ns = el.namespaceURI ?? "";
  if (ns === S3DX_NS_0_2) return true;
  return el.tagName.toLowerCase().startsWith("s3dx:");
}

const svg2dWarned = new Set<string>();

function warnSvg2dSkipped(tag: string): void {
  if (svg2dWarned.has(tag)) return;
  svg2dWarned.add(tag);
  console.warn(`[svg3dx-viewer] svg2d: <${tag}> is not rendered`);
}

function appendElement(
  el: Element,
  parent: THREE.Object3D,
  parentCtx: StyleCtx,
  font: Font,
  doc: Document,
  useStack: Set<string>
): void {
  if (isS3dx(el)) return;
  const name = el.localName.toLowerCase();
  if (
    name === "defs" ||
    name === "style" ||
    name === "script" ||
    name === "title" ||
    name === "desc" ||
    name === "symbol" ||
    name === "clippath" ||
    name === "mask"
  ) {
    return;
  }

  const ctx = mergeStyle(parentCtx, el);
  const xf = parseSvgTransform(el.getAttribute("transform"));

  if (name === "g") {
    const g = new THREE.Group();
    g.name = el.getAttribute("id") ?? "g";
    if (xf) g.applyMatrix4(xf);
    for (const child of Array.from(el.children)) {
      appendElement(child, g, ctx, font, doc, useStack);
    }
    if (g.children.length) parent.add(g);
    return;
  }

  let obj: THREE.Object3D | null = null;
  switch (name) {
    case "text":
      obj = makeText(el, ctx, font);
      break;
    case "rect":
      obj = makeRect(el, ctx);
      break;
    case "circle":
      obj = makeCircle(el, ctx);
      break;
    case "ellipse":
      obj = makeEllipse(el, ctx);
      break;
    case "line":
      obj = makeLine(el, ctx);
      break;
    case "polyline":
      obj = makePoly(el, ctx, false);
      break;
    case "polygon":
      obj = makePoly(el, ctx, true);
      break;
    case "path":
      obj = makePath(el, ctx);
      break;
    case "use":
      obj = makeUse(el, ctx, font, doc, useStack);
      break;
    case "image":
      warnSvg2dSkipped("image");
      break;
    default:
      break;
  }
  if (!obj) return;
  if (xf) obj.applyMatrix4(xf);
  parent.add(obj);
}

/** Resolve local `#id` references; external hrefs are skipped. */
function makeUse(
  el: Element,
  ctx: StyleCtx,
  font: Font,
  doc: Document,
  useStack: Set<string>
): THREE.Object3D | null {
  const href =
    el.getAttribute("href") ??
    el.getAttributeNS("http://www.w3.org/1999/xlink", "href") ??
    "";
  const ref = href.trim();
  if (!ref.startsWith("#")) {
    warnSvg2dSkipped("use(external)");
    return null;
  }
  const id = decodeURIComponent(ref.slice(1));
  if (!id || useStack.has(id)) return null;
  const target = doc.getElementById(id);
  if (!target) return null;

  const g = new THREE.Group();
  g.name = `use:${id}`;
  const x = Number(el.getAttribute("x") ?? 0);
  const y = Number(el.getAttribute("y") ?? 0);
  if (Number.isFinite(x) && x !== 0) g.position.x = x;
  if (Number.isFinite(y) && y !== 0) g.position.y = y;

  useStack.add(id);
  const tag = target.localName.toLowerCase();
  if (tag === "symbol" || tag === "g" || tag === "svg" || tag === "defs") {
    for (const child of Array.from(target.children)) {
      appendElement(child, g, ctx, font, doc, useStack);
    }
  } else {
    appendElement(target, g, ctx, font, doc, useStack);
  }
  useStack.delete(id);
  return g.children.length ? g : null;
}

function applyViewBox(root: Element, group: THREE.Group): void {
  const vb = root.getAttribute("viewBox");
  if (!vb) return;
  const parts = vb
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length < 4 || parts.some((n) => !Number.isFinite(n))) return;
  const [minX, minY, ,] = parts as [number, number, number, number];
  // After y-flip on content, translate so viewBox origin maps to world origin.
  group.position.set(-minX, minY, 0);
}

/** Minimal SVG transform subset: matrix / translate / scale / rotate. */
function parseSvgTransform(raw: string | null): THREE.Matrix4 | null {
  if (!raw?.trim()) return null;
  const m = new THREE.Matrix4();
  const re =
    /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/gi;
  let match: RegExpExecArray | null;
  let any = false;
  while ((match = re.exec(raw))) {
    any = true;
    const kind = match[1]!.toLowerCase();
    const nums = match[2]!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
      .filter((n) => Number.isFinite(n));
    const t = new THREE.Matrix4();
    if (kind === "matrix" && nums.length >= 6) {
      // SVG: [a c e; b d f; 0 0 1] → Three column-major 4x4 on XY.
      t.set(
        nums[0]!,
        nums[2]!,
        0,
        nums[4]!,
        nums[1]!,
        nums[3]!,
        0,
        nums[5]!,
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        1
      );
    } else if (kind === "translate") {
      t.makeTranslation(nums[0] ?? 0, nums[1] ?? 0, 0);
    } else if (kind === "scale") {
      const sx = nums[0] ?? 1;
      const sy = nums[1] ?? sx;
      t.makeScale(sx, sy, 1);
    } else if (kind === "rotate") {
      const deg = nums[0] ?? 0;
      const cx = nums[1] ?? 0;
      const cy = nums[2] ?? 0;
      t.makeTranslation(cx, cy, 0);
      t.multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(deg)));
      t.multiply(new THREE.Matrix4().makeTranslation(-cx, -cy, 0));
    }
    m.multiply(t);
  }
  return any ? m : null;
}

function mergeStyle(base: StyleCtx, el: Element): StyleCtx {
  const next = { ...base };
  const styleMap = parseInlineStyle(el.getAttribute("style") ?? "");
  const pick = (k: string, attrName: string) =>
    el.getAttribute(attrName) ?? styleMap[k] ?? null;

  const f = pick("fill", "fill");
  if (f === "none") next.fill = "none";
  else if (f) next.fill = f.trim();

  const s = pick("stroke", "stroke");
  if (s === "none") next.stroke = "none";
  else if (s) next.stroke = s.trim();

  const sw = pick("stroke-width", "stroke-width") ?? el.getAttribute("strokeWidth");
  if (sw) {
    const n = Number(String(sw).replace(/px$/i, "").trim());
    if (Number.isFinite(n)) next.strokeWidth = n;
  }
  const fs = pick("font-size", "font-size") ?? el.getAttribute("fontSize");
  if (fs) {
    const n = Number(String(fs).replace(/px$/i, ""));
    if (Number.isFinite(n)) next.fontSize = n;
  }
  const ff = pick("font-family", "font-family") ?? el.getAttribute("fontFamily");
  if (ff) next.fontFamily = ff.replace(/["']/g, "");
  const op = pick("opacity", "opacity");
  if (op) {
    const n = Number(op);
    if (Number.isFinite(n)) next.opacity = n;
  }
  const ta = (
    pick("text-anchor", "text-anchor") ??
    el.getAttribute("textAnchor") ??
    ""
  ).trim();
  if (ta === "start" || ta === "middle" || ta === "end") next.textAnchor = ta;
  const baseline =
    pick("dominant-baseline", "dominant-baseline") ??
    el.getAttribute("dominantBaseline");
  if (baseline) next.dominantBaseline = baseline.trim();
  return next;
}

function parseInlineStyle(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of style.split(";")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function numAttr(el: Element, name: string, fallback = 0): number {
  const v = Number(el.getAttribute(name));
  return Number.isFinite(v) ? v : fallback;
}

function makeText(el: Element, ctx: StyleCtx, font: Font): THREE.Object3D | null {
  const content = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!content) return null;
  const x = numAttr(el, "x", 0);
  const y = numAttr(el, "y", 0);
  const fontSize = ctx.fontSize;
  const fill = ctx.fill === "none" ? "#2563eb" : ctx.fill;

  // Default Noto Sans SC outlines (Latin + CJK). Canvas is only used when the
  // bundled font file failed to load.
  if (defaultFontReady()) {
    const shapes = layoutPaperTextShapes({
      text: content,
      x: 0,
      y: 0,
      fontSize,
      fontFamily: ctx.fontFamily,
      textAnchor: ctx.textAnchor,
      dominantBaseline: ctx.dominantBaseline,
    });
    if (shapes.length) {
      const geometry = new THREE.ShapeGeometry(shapes);
      geometry.scale(1, -1, 1);
      const mat = fillMaterial({ ...ctx, fill });
      if (!mat) return null;
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.position.set(x, y, 0.05);
      mesh.name = "svg2d:text";
      mesh.userData.svg3dxSvg2d = true;
      return mesh;
    }
  }

  if (!fontCoversText(font, content)) {
    const canvasMesh = makeCanvasText(content, { ...ctx, fill }, x, y);
    if (canvasMesh) return canvasMesh;
  }

  const shapes = font.generateShapes(content, fontSize);
  if (!shapes.length) return null;
  const geometry = new THREE.ShapeGeometry(shapes);
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  if (bb) {
    const width = bb.max.x - bb.min.x;
    let dx = -bb.min.x;
    if (ctx.textAnchor === "middle") dx = -bb.min.x - width / 2;
    else if (ctx.textAnchor === "end") dx = -bb.min.x - width;
    geometry.translate(dx, paperShift(ctx, content, fontSize), 0);
  }
  // Glyphs grow +Y in font space; after parent scale.y=-1 they read upright in SVG.
  geometry.scale(1, -1, 1);

  const mat = fillMaterial({
    ...ctx,
    fill,
  });
  if (!mat) return null;
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, 0.05);
  mesh.name = "svg2d:text";
  mesh.userData.svg3dxSvg2d = true;
  return mesh;
}

function paperShift(ctx: StyleCtx, content: string, fontSize: number): number {
  return paperBaselineShift({
    text: content,
    x: 0,
    y: 0,
    fontSize,
    fontFamily: ctx.fontFamily,
    textAnchor: ctx.textAnchor,
    dominantBaseline: ctx.dominantBaseline,
  });
}

function fontCoversText(font: Font, content: string): boolean {
  const glyphs = (
    font as Font & { data?: { glyphs?: Record<string, unknown> } }
  ).data?.glyphs;
  if (!glyphs) return false;
  for (const ch of content) {
    if (!glyphs[ch]) return false;
  }
  return true;
}

function canvasFontFamily(family: string): string {
  const trimmed = family.trim() || "sans-serif";
  if (
    /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-sans-serif)$/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  if (trimmed.includes(",")) return `${trimmed}, sans-serif`;
  return `"${trimmed.replace(/"/g, "")}", sans-serif`;
}

/**
 * System-font label for glyphs the outline face cannot draw.
 * Parented under svg2d-content (`scale.y = -1`); local `scale.y = -1` cancels
 * that mirror so the canvas plane stays upright in world space.
 */
function makeCanvasText(
  content: string,
  ctx: StyleCtx,
  x: number,
  y: number
): THREE.Mesh | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d");
  if (!g) return null;

  const fontSize = Math.max(ctx.fontSize, 1);
  const dpr = 4;
  const drawSize = fontSize * dpr;
  const pad = Math.ceil(drawSize * 0.2);
  g.font = `${drawSize}px ${canvasFontFamily(ctx.fontFamily)}`;
  const metrics = g.measureText(content);
  const textWidth =
    metrics.width > 0 ? metrics.width : drawSize * Math.max(content.length, 1) * 0.6;
  const ascent =
    metrics.actualBoundingBoxAscent > 0
      ? metrics.actualBoundingBoxAscent
      : drawSize * 0.8;
  const descent =
    metrics.actualBoundingBoxDescent > 0
      ? metrics.actualBoundingBoxDescent
      : drawSize * 0.25;

  canvas.width = Math.max(1, Math.ceil(textWidth + pad * 2));
  canvas.height = Math.max(1, Math.ceil(ascent + descent + pad * 2));
  // Resizing the canvas resets 2D state.
  g.font = `${drawSize}px ${canvasFontFamily(ctx.fontFamily)}`;
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.globalAlpha = 1;
  let color: THREE.Color;
  try {
    color = new THREE.Color(ctx.fill);
  } catch {
    color = new THREE.Color("#888888");
  }
  g.fillStyle = `#${color.getHexString()}`;
  g.fillText(content, pad, pad + ascent);

  const texture = new THREE.CanvasTexture(canvas);
  texture.userData.svg3dxOwnedTexture = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const worldW = canvas.width / dpr;
  const worldH = canvas.height / dpr;
  const geometry = new THREE.PlaneGeometry(worldW, worldH);
  const baselineFromBottom = (canvas.height - (pad + ascent)) / dpr;
  const baselineY = -worldH / 2 + baselineFromBottom;
  const textLeft = -worldW / 2 + pad / dpr;
  const textRight = textLeft + textWidth / dpr;
  let anchorX = textLeft;
  if (ctx.textAnchor === "middle") anchorX = (textLeft + textRight) / 2;
  else if (ctx.textAnchor === "end") anchorX = textRight;
  geometry.translate(-anchorX, -baselineY, 0);
  geometry.translate(0, paperShift(ctx, content, fontSize), 0);

  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    color: 0xffffff,
    transparent: true,
    opacity: ctx.opacity,
    side: THREE.DoubleSide,
    depthWrite: ctx.opacity >= 1,
    alphaTest: 0.05,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, 0.05);
  mesh.scale.y = -1;
  mesh.name = "svg2d:text";
  mesh.userData.svg3dxSvg2d = true;
  return mesh;
}

function fillMaterial(ctx: StyleCtx): THREE.Material | null {
  if (ctx.fill === "none") return null;
  let color: THREE.Color;
  try {
    color = new THREE.Color(ctx.fill);
  } catch {
    color = new THREE.Color("#888888");
  }
  return new THREE.MeshBasicMaterial({
    color,
    transparent: ctx.opacity < 1,
    opacity: ctx.opacity,
    side: THREE.DoubleSide,
    depthWrite: ctx.opacity >= 1,
  });
}

function strokeMeshMaterial(ctx: StyleCtx): THREE.MeshBasicMaterial | null {
  if (ctx.stroke === "none") return null;
  let color: THREE.Color;
  try {
    color = new THREE.Color(ctx.stroke);
  } catch {
    color = new THREE.Color("#111827");
  }
  return new THREE.MeshBasicMaterial({
    color,
    transparent: ctx.opacity < 1,
    opacity: ctx.opacity,
    side: THREE.DoubleSide,
    depthWrite: ctx.opacity >= 1,
  });
}

/** SVG default miterLimit — caps join offset at this × half-width. */
const STROKE_MITER_LIMIT = 4;

/**
 * Planar XY stroke as a triangle-strip mesh so `stroke-width` is visible
 * (WebGL `LineBasicMaterial.linewidth` is ignored on most platforms).
 */
function makeStrokeMesh(
  pts: THREE.Vector3[],
  ctx: StyleCtx,
  closed = false
): THREE.Mesh | null {
  const mat = strokeMeshMaterial(ctx);
  if (!mat || pts.length < 2) return null;
  const width = Math.max(ctx.strokeWidth, 1e-4);
  const half = width / 2;
  const seq = pts.map((p) => p.clone());
  // Drop duplicate closing vertex — closed rings use modular indices.
  if (
    seq.length >= 3 &&
    seq[0]!.distanceToSquared(seq[seq.length - 1]!) < 1e-12
  ) {
    seq.pop();
    closed = true;
  }
  const n = seq.length;
  if (n < 2) return null;
  if (closed && n < 3) return null;

  const left: THREE.Vector3[] = [];
  const right: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const cur = seq[i]!;
    let t0x: number;
    let t0y: number;
    let t1x: number;
    let t1y: number;
    if (closed) {
      const prev = seq[(i - 1 + n) % n]!;
      const next = seq[(i + 1) % n]!;
      t0x = cur.x - prev.x;
      t0y = cur.y - prev.y;
      t1x = next.x - cur.x;
      t1y = next.y - cur.y;
    } else if (i === 0) {
      const next = seq[1]!;
      t0x = t1x = next.x - cur.x;
      t0y = t1y = next.y - cur.y;
    } else if (i === n - 1) {
      const prev = seq[n - 2]!;
      t0x = t1x = cur.x - prev.x;
      t0y = t1y = cur.y - prev.y;
    } else {
      const prev = seq[i - 1]!;
      const next = seq[i + 1]!;
      t0x = cur.x - prev.x;
      t0y = cur.y - prev.y;
      t1x = next.x - cur.x;
      t1y = next.y - cur.y;
    }
    const l0 = Math.hypot(t0x, t0y) || 1;
    const l1 = Math.hypot(t1x, t1y) || 1;
    t0x /= l0;
    t0y /= l0;
    t1x /= l1;
    t1y /= l1;
    // Left normals of incoming / outgoing tangents.
    const n0x = -t0y;
    const n0y = t0x;
    const n1x = -t1y;
    const n1y = t1x;
    let mx = n0x + n1x;
    let my = n0y + n1y;
    const mLen = Math.hypot(mx, my);
    let ox: number;
    let oy: number;
    if (mLen < 1e-8) {
      // ~180° — bevel with a single edge normal.
      ox = n0x * half;
      oy = n0y * half;
    } else {
      mx /= mLen;
      my /= mLen;
      const cos = Math.min(1, Math.max(0.01, n0x * mx + n0y * my));
      let miter = half / cos;
      miter = Math.min(miter, half * STROKE_MITER_LIMIT);
      ox = mx * miter;
      oy = my * miter;
    }
    left.push(new THREE.Vector3(cur.x + ox, cur.y + oy, cur.z));
    right.push(new THREE.Vector3(cur.x - ox, cur.y - oy, cur.z));
  }

  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const L = left[i]!;
    const R = right[i]!;
    positions.push(L.x, L.y, L.z, R.x, R.y, R.z);
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.svg3dxSvg2d = true;
  return mesh;
}

function addStroke(
  parent: THREE.Object3D,
  pts: THREE.Vector3[],
  ctx: StyleCtx,
  closed = false
): void {
  const mesh = makeStrokeMesh(pts, ctx, closed);
  if (mesh) parent.add(mesh);
}

function makeRect(el: Element, ctx: StyleCtx): THREE.Object3D | null {
  const x = numAttr(el, "x", 0);
  const y = numAttr(el, "y", 0);
  const w = numAttr(el, "width", 0);
  const h = numAttr(el, "height", 0);
  if (w <= 0 || h <= 0) return null;
  const g = new THREE.Group();
  g.name = "svg2d:rect";
  g.userData.svg3dxSvg2d = true;
  const mat = fillMaterial(ctx);
  if (mat) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x + w / 2, y + h / 2, 0.02);
    g.add(mesh);
  }
  addStroke(
    g,
    [
      new THREE.Vector3(x, y, 0.03),
      new THREE.Vector3(x + w, y, 0.03),
      new THREE.Vector3(x + w, y + h, 0.03),
      new THREE.Vector3(x, y + h, 0.03),
    ],
    ctx,
    true
  );
  return g.children.length ? g : null;
}

function makeCircle(el: Element, ctx: StyleCtx): THREE.Object3D | null {
  const cx = numAttr(el, "cx", 0);
  const cy = numAttr(el, "cy", 0);
  const r = numAttr(el, "r", 0);
  if (r <= 0) return null;
  const g = new THREE.Group();
  g.name = "svg2d:circle";
  g.userData.svg3dxSvg2d = true;
  const mat = fillMaterial(ctx);
  if (mat) {
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(r, 48), mat);
    mesh.position.set(cx, cy, 0.02);
    g.add(mesh);
  }
  const cPts: THREE.Vector3[] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    cPts.push(new THREE.Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0.03));
  }
  addStroke(g, cPts, ctx, true);
  return g.children.length ? g : null;
}

function makeEllipse(el: Element, ctx: StyleCtx): THREE.Object3D | null {
  const cx = numAttr(el, "cx", 0);
  const cy = numAttr(el, "cy", 0);
  const rx = numAttr(el, "rx", 0);
  const ry = numAttr(el, "ry", 0);
  if (rx <= 0 || ry <= 0) return null;
  const g = new THREE.Group();
  g.name = "svg2d:ellipse";
  g.userData.svg3dxSvg2d = true;
  const mat = fillMaterial(ctx);
  if (mat) {
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 48), mat);
    mesh.scale.set(rx, ry, 1);
    mesh.position.set(cx, cy, 0.02);
    g.add(mesh);
  }
  const ePts: THREE.Vector3[] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    ePts.push(
      new THREE.Vector3(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, 0.03)
    );
  }
  addStroke(g, ePts, ctx, true);
  return g.children.length ? g : null;
}

function makeLine(el: Element, ctx: StyleCtx): THREE.Object3D | null {
  if (ctx.stroke === "none") return null;
  const mesh = makeStrokeMesh(
    [
      new THREE.Vector3(numAttr(el, "x1"), numAttr(el, "y1"), 0.03),
      new THREE.Vector3(numAttr(el, "x2"), numAttr(el, "y2"), 0.03),
    ],
    ctx,
    false
  );
  if (!mesh) return null;
  mesh.name = "svg2d:line";
  return mesh;
}

function parsePoints(raw: string | null): THREE.Vector2[] {
  if (!raw) return [];
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push(new THREE.Vector2(nums[i], nums[i + 1]));
  }
  return pts;
}

function makePoly(
  el: Element,
  ctx: StyleCtx,
  closed: boolean
): THREE.Object3D | null {
  const pts = parsePoints(el.getAttribute("points"));
  if (pts.length < 2) return null;
  const g = new THREE.Group();
  g.name = closed ? "svg2d:polygon" : "svg2d:polyline";
  g.userData.svg3dxSvg2d = true;
  if (closed && pts.length >= 3) {
    const mat = fillMaterial(ctx);
    if (mat) {
      const shape = new THREE.Shape(pts);
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
      mesh.position.z = 0.02;
      g.add(mesh);
    }
  }
  if (ctx.stroke !== "none" || (!closed && ctx.fill === "none")) {
    const strokeCtx =
      ctx.stroke === "none" ? { ...ctx, stroke: "#111827" } : ctx;
    addStroke(
      g,
      pts.map((p) => new THREE.Vector3(p.x, p.y, 0.03)),
      strokeCtx,
      closed
    );
  }
  return g.children.length ? g : null;
}

function makePath(el: Element, ctx: StyleCtx): THREE.Object3D | null {
  const d = el.getAttribute("d");
  if (!d) return null;
  const parsed = new SVGLoader().parse(
    `<svg xmlns="http://www.w3.org/2000/svg"><path d="${d
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")}"/></svg>`
  );
  const g = new THREE.Group();
  g.name = "svg2d:path";
  g.userData.svg3dxSvg2d = true;
  for (const p of parsed.paths) {
    const shapes = SVGLoader.createShapes(p);
    const mat = fillMaterial(ctx);
    if (mat) {
      for (const shape of shapes) {
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat.clone());
        mesh.position.z = 0.02;
        g.add(mesh);
      }
    }
    if (ctx.stroke !== "none") {
      for (const sub of p.subPaths) {
        const pts = sub.getPoints().map((v) => new THREE.Vector3(v.x, v.y, 0.03));
        if (pts.length < 2) continue;
        const closedSub =
          !!(sub as { autoClose?: boolean }).autoClose ||
          (pts.length >= 3 &&
            pts[0]!.distanceToSquared(pts[pts.length - 1]!) < 1e-8);
        addStroke(g, pts, ctx, closedSub);
      }
    }
  }
  return g.children.length ? g : null;
}
