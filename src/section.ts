import * as THREE from "three";
import type { Value } from "./types.js";
import {
  classifyProfiles2D,
  parseFillRule,
  type Profile2D,
} from "./profile.js";
import {
  layoutTextProfiles,
  textLayoutFromShape,
} from "./fontOutlines.js";

export type Section2D = {
  /** Closed or open polyline in section (u,v); first ≠ last when closed. */
  ring: THREE.Vector2[];
  closed: boolean;
};

/** Closed profile with optional holes (after fill-rule classification). */
export type SectionProfile2D = Profile2D & { tag: string };

type Pose = {
  origin: THREE.Vector3;
  normal: THREE.Vector3;
  xDir: THREE.Vector3;
};

function num(v: Value | undefined, fallback = 0): number {
  return typeof v === "number" ? v : fallback;
}

function asMap(v: Value | undefined): Record<string, Value> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, Value>;
}

function vec3FromValue(
  v: Value | undefined,
  fallback: [number, number, number]
): THREE.Vector3 {
  if (Array.isArray(v) && v.length >= 3) {
    return new THREE.Vector3(Number(v[0]), Number(v[1]), Number(v[2]));
  }
  if (ArrayBuffer.isView(v) && (v as ArrayLike<number>).length >= 3) {
    const a = v as ArrayLike<number>;
    return new THREE.Vector3(Number(a[0]), Number(a[1]), Number(a[2]));
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

/** Build orthonormal frame: X̂ from xDir ∟ N̂, Ŷ = N̂ × X̂. */
export function sectionFrame(
  origin: THREE.Vector3,
  normal: THREE.Vector3,
  xDir: THREE.Vector3
): { origin: THREE.Vector3; x: THREE.Vector3; y: THREE.Vector3; n: THREE.Vector3 } {
  const n = normal.clone();
  if (n.lengthSq() < 1e-12) n.set(0, 0, 1);
  else n.normalize();

  let x = xDir.clone();
  x.addScaledVector(n, -x.dot(n));
  if (x.lengthSq() < 1e-12) {
    x = Math.abs(n.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    x.addScaledVector(n, -x.dot(n));
  }
  x.normalize();
  const y = new THREE.Vector3().crossVectors(n, x).normalize();
  return { origin: origin.clone(), x, y, n };
}

function resolvePose(
  section: Record<string, Value>,
  parent?: Partial<Pose>
): Pose {
  return {
    origin: vec3FromValue(
      section.origin,
      parent?.origin
        ? [parent.origin.x, parent.origin.y, parent.origin.z]
        : [0, 0, 0]
    ),
    normal: vec3FromValue(
      section.normal,
      parent?.normal
        ? [parent.normal.x, parent.normal.y, parent.normal.z]
        : [0, 0, 1]
    ),
    xDir: vec3FromValue(
      section.xDir,
      parent?.xDir
        ? [parent.xDir.x, parent.xDir.y, parent.xDir.z]
        : [1, 0, 0]
    ),
  };
}

const CURVE_SEGS = 12;

function sampleCubic(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  segs: number,
  out: (x: number, y: number) => void
): void {
  for (let s = 1; s <= segs; s++) {
    const t = s / segs;
    const u = 1 - t;
    const x =
      u * u * u * x0 +
      3 * u * u * t * x1 +
      3 * u * t * t * x2 +
      t * t * t * x3;
    const y =
      u * u * u * y0 +
      3 * u * u * t * y1 +
      3 * u * t * t * y2 +
      t * t * t * y3;
    out(x, y);
  }
}

function sampleQuadratic(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  segs: number,
  out: (x: number, y: number) => void
): void {
  for (let s = 1; s <= segs; s++) {
    const t = s / segs;
    const u = 1 - t;
    out(
      u * u * x0 + 2 * u * t * x1 + t * t * x2,
      u * u * y0 + 2 * u * t * y1 + t * t * y2
    );
  }
}

/** Flatten an SVG elliptical arc (endpoint param) into line samples. */
function sampleArc(
  x0: number,
  y0: number,
  rx: number,
  ry: number,
  xAxisRotDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x: number,
  y: number,
  segs: number,
  out: (px: number, py: number) => void
): void {
  if (
    ![x0, y0, rx, ry, xAxisRotDeg, x, y].every(Number.isFinite) ||
    !Number.isFinite(segs)
  ) {
    out(Number.NaN, Number.NaN);
    return;
  }
  if (rx === 0 || ry === 0) {
    out(x, y);
    return;
  }
  const phi = (xAxisRotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  let rxAbs = Math.abs(rx);
  let ryAbs = Math.abs(ry);

  const dx2 = (x0 - x) / 2;
  const dy2 = (y0 - y) / 2;
  let x1p = cosPhi * dx2 + sinPhi * dy2;
  let y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rxAbs * rxAbs) + (y1p * y1p) / (ryAbs * ryAbs);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rxAbs *= s;
    ryAbs *= s;
  }

  const rxSq = rxAbs * rxAbs;
  const rySq = ryAbs * ryAbs;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  let sq =
    (rxSq * rySq - rxSq * y1pSq - rySq * x1pSq) /
    (rxSq * y1pSq + rySq * x1pSq);
  sq = sq < 0 ? 0 : sq;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(sq);
  const cxp = (coef * (rxAbs * y1p)) / ryAbs;
  const cyp = (coef * -(ryAbs * x1p)) / rxAbs;

  const cx = cosPhi * cxp - sinPhi * cyp + (x0 + x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y0 + y) / 2;

  const angle = (
    ux: number,
    uy: number,
    vx: number,
    vy: number
  ): number => {
    const n = Math.sqrt(ux * ux + uy * uy) * Math.sqrt(vx * vx + vy * vy);
    if (n < 1e-12) return 0;
    let a = Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy) / n)));
    if (ux * vy - uy * vx < 0) a = -a;
    return a;
  };

  const start = angle(1, 0, (x1p - cxp) / rxAbs, (y1p - cyp) / ryAbs);
  let delta = angle(
    (x1p - cxp) / rxAbs,
    (y1p - cyp) / ryAbs,
    (-x1p - cxp) / rxAbs,
    (-y1p - cyp) / ryAbs
  );
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;

  const n = Math.max(segs, Math.ceil((Math.abs(delta) / (Math.PI * 2)) * 32));
  for (let s = 1; s <= n; s++) {
    const t = start + (delta * s) / n;
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);
    out(
      cosPhi * rxAbs * cosT - sinPhi * ryAbs * sinT + cx,
      sinPhi * rxAbs * cosT + cosPhi * ryAbs * sinT + cy
    );
  }
}

export type ParsedPolyline2D = {
  points: THREE.Vector2[];
  closed: boolean;
  /**
   * Per profile edge connecting consecutive points (and last→first when closed).
   * `0` = line / hard; `>0` = curve-run id. Smooth shading only where adjacent
   * edges share the same positive id (arc interior). Arc↔line joins stay hard.
   */
  edgeGroups: number[];
};

/** Closing edge group: keep a single closed curve soft; Z-style closes stay hard. */
function appendClosingEdgeGroup(edgeGroups: number[]): void {
  if (edgeGroups.length === 0) {
    edgeGroups.push(0);
    return;
  }
  const first = edgeGroups[0]!;
  const last = edgeGroups[edgeGroups.length - 1]!;
  edgeGroups.push(first > 0 && first === last ? first : 0);
}

/**
 * SVG path → one polyline (first subpath). Prefer `parseSvgPathSubpaths2D`
 * when holes / multiple islands matter.
 */
export function parseSvgPath2D(d: string): ParsedPolyline2D {
  return (
    parseSvgPathSubpaths2D(d)[0] ?? {
      points: [],
      closed: false,
      edgeGroups: [],
    }
  );
}

/**
 * SVG path → one polyline per subpath (split on `M` / `m`).
 * Supports M/L/H/V/Z plus C/S/Q/T/A (and relative forms).
 * Curves are sampled into line segments for extrude / revolve / loft / sweep.
 */
export function parseSvgPathSubpaths2D(d: string): ParsedPolyline2D[] {
  const subpaths: ParsedPolyline2D[] = [];
  let points: THREE.Vector2[] = [];
  let edgeGroups: number[] = [];
  let closed = false;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCx = 0;
  let lastCy = 0;
  let lastWasCubic = false;
  let lastWasQuad = false;
  let lastWasArc = false;
  let curveRun = 0;
  let cubicRun = 0;
  let quadRun = 0;
  let arcRun = 0;
  let invalid = false;

  const tokens =
    d.match(
      /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
    ) ?? [];
  let i = 0;
  let cmd = "M";

  const readNum = (): number => {
    const t = tokens[i++];
    return t != null ? Number(t) : 0;
  };

  const finishSubpath = () => {
    if (invalid) {
      points = [];
      edgeGroups = [];
      closed = false;
      invalid = false;
      return;
    }
    if (
      points.length >= 2 &&
      points[0]!.distanceToSquared(points[points.length - 1]!) < 1e-12
    ) {
      points.pop();
      if (edgeGroups.length > points.length - 1) edgeGroups.pop();
      closed = true;
    }
    if (closed && points.length >= 2 && edgeGroups.length === points.length - 1) {
      appendClosingEdgeGroup(edgeGroups);
    }
    if (points.length >= 2) {
      subpaths.push({
        points: points.slice(),
        closed,
        edgeGroups: edgeGroups.slice(),
      });
    }
    points = [];
    edgeGroups = [];
    closed = false;
  };

  /** `group`: 0 = hard line edge; >0 = curve-run id for this new edge. */
  const push = (x: number, y: number, group: number) => {
    // Mis-expanded path `d` (e.g. bare `var(--H) - var(--D1)/2` without calc)
    // can yield NaN from arc math; refuse the whole path so solids skip the tag.
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      invalid = true;
      return;
    }
    cx = x;
    cy = y;
    const last = points[points.length - 1];
    if (last && last.distanceToSquared(new THREE.Vector2(x, y)) < 1e-16) return;
    if (points.length > 0) edgeGroups.push(group);
    points.push(new THREE.Vector2(x, y));
  };

  while (i < tokens.length) {
    const t = tokens[i]!;
    if (/^[MmLlHhVvCcSsQqTtAaZz]$/.test(t)) {
      cmd = t;
      i++;
    }

    switch (cmd) {
      case "M":
      case "m": {
        const rel = cmd === "m";
        const x = readNum();
        const y = readNum();
        const nx = rel ? cx + x : x;
        const ny = rel ? cy + y : y;
        // New subpath — flush the previous one (do not hard-jump into one ring).
        if (points.length > 0) finishSubpath();
        push(nx, ny, 0);
        startX = nx;
        startY = ny;
        lastWasCubic = false;
        lastWasQuad = false;
        lastWasArc = false;
        cmd = rel ? "l" : "L";
        break;
      }
      case "L":
      case "l": {
        const rel = cmd === "l";
        const x = readNum();
        const y = readNum();
        push(rel ? cx + x : x, rel ? cy + y : y, 0);
        lastWasCubic = false;
        lastWasQuad = false;
        lastWasArc = false;
        break;
      }
      case "H":
      case "h": {
        const rel = cmd === "h";
        const x = readNum();
        push(rel ? cx + x : x, cy, 0);
        lastWasCubic = false;
        lastWasQuad = false;
        lastWasArc = false;
        break;
      }
      case "V":
      case "v": {
        const rel = cmd === "v";
        const y = readNum();
        push(cx, rel ? cy + y : y, 0);
        lastWasCubic = false;
        lastWasQuad = false;
        lastWasArc = false;
        break;
      }
      case "C":
      case "c": {
        const rel = cmd === "c";
        const x1 = readNum();
        const y1 = readNum();
        const x2 = readNum();
        const y2 = readNum();
        const x = readNum();
        const y = readNum();
        const ax1 = rel ? cx + x1 : x1;
        const ay1 = rel ? cy + y1 : y1;
        const ax2 = rel ? cx + x2 : x2;
        const ay2 = rel ? cy + y2 : y2;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        cubicRun = ++curveRun;
        sampleCubic(cx, cy, ax1, ay1, ax2, ay2, ax, ay, CURVE_SEGS, (px, py) =>
          push(px, py, cubicRun)
        );
        lastCx = ax2;
        lastCy = ay2;
        lastWasCubic = true;
        lastWasQuad = false;
        lastWasArc = false;
        break;
      }
      case "S":
      case "s": {
        const rel = cmd === "s";
        const x2 = readNum();
        const y2 = readNum();
        const x = readNum();
        const y = readNum();
        const ax1 = lastWasCubic ? 2 * cx - lastCx : cx;
        const ay1 = lastWasCubic ? 2 * cy - lastCy : cy;
        const ax2 = rel ? cx + x2 : x2;
        const ay2 = rel ? cy + y2 : y2;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        // Smooth cubic continues the previous cubic run (SVG G1).
        if (!lastWasCubic) cubicRun = ++curveRun;
        sampleCubic(cx, cy, ax1, ay1, ax2, ay2, ax, ay, CURVE_SEGS, (px, py) =>
          push(px, py, cubicRun)
        );
        lastCx = ax2;
        lastCy = ay2;
        lastWasCubic = true;
        lastWasQuad = false;
        lastWasArc = false;
        break;
      }
      case "Q":
      case "q": {
        const rel = cmd === "q";
        const x1 = readNum();
        const y1 = readNum();
        const x = readNum();
        const y = readNum();
        const ax1 = rel ? cx + x1 : x1;
        const ay1 = rel ? cy + y1 : y1;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        quadRun = ++curveRun;
        sampleQuadratic(cx, cy, ax1, ay1, ax, ay, CURVE_SEGS, (px, py) =>
          push(px, py, quadRun)
        );
        lastCx = ax1;
        lastCy = ay1;
        lastWasCubic = false;
        lastWasQuad = true;
        lastWasArc = false;
        break;
      }
      case "T":
      case "t": {
        const rel = cmd === "t";
        const x = readNum();
        const y = readNum();
        const ax1 = lastWasQuad ? 2 * cx - lastCx : cx;
        const ay1 = lastWasQuad ? 2 * cy - lastCy : cy;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        if (!lastWasQuad) quadRun = ++curveRun;
        sampleQuadratic(cx, cy, ax1, ay1, ax, ay, CURVE_SEGS, (px, py) =>
          push(px, py, quadRun)
        );
        lastCx = ax1;
        lastCy = ay1;
        lastWasCubic = false;
        lastWasQuad = true;
        lastWasArc = false;
        break;
      }
      case "A":
      case "a": {
        const rel = cmd === "a";
        const rx = readNum();
        const ry = readNum();
        const rot = readNum();
        const large = readNum() !== 0;
        const sweep = readNum() !== 0;
        const x = readNum();
        const y = readNum();
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        // Consecutive arcs share one soft run (圆弧之间平滑); arc↔line stays hard.
        if (!lastWasArc) arcRun = ++curveRun;
        sampleArc(cx, cy, rx, ry, rot, large, sweep, ax, ay, CURVE_SEGS, (px, py) =>
          push(px, py, arcRun)
        );
        lastWasCubic = false;
        lastWasQuad = false;
        lastWasArc = true;
        break;
      }
      case "Z":
      case "z": {
        closed = true;
        cx = startX;
        cy = startY;
        lastWasCubic = false;
        lastWasQuad = false;
        lastWasArc = false;
        finishSubpath();
        break;
      }
      default:
        i++;
        break;
    }
  }

  finishSubpath();
  return subpaths;
}

function shapeToPolylines2D(
  shape: Record<string, Value>,
  circleSegs: number
): ParsedPolyline2D[] {
  const tag = typeof shape.tag === "string" ? shape.tag : "";

  if (tag === "path") {
    const d = typeof shape.d === "string" ? shape.d : "";
    if (!d) return [];
    return parseSvgPathSubpaths2D(d).filter((p) => p.points.length >= 2);
  }

  const one = shapeToPolyline2DLegacy(shape, circleSegs, tag);
  return one ? [one] : [];
}

function shapeToPolyline2DLegacy(
  shape: Record<string, Value>,
  circleSegs: number,
  tag: string
): ParsedPolyline2D | null {
  if (tag === "path") {
    const d = typeof shape.d === "string" ? shape.d : "";
    if (!d) return null;
    const parsed = parseSvgPath2D(d);
    return parsed.points.length >= 2 ? parsed : null;
  }

  if (tag === "circle") {
    const cx = num(shape.cx);
    const cy = num(shape.cy);
    const r = num(shape.r, 1);
    const points: THREE.Vector2[] = [];
    for (let i = 0; i < circleSegs; i++) {
      const a = (i / circleSegs) * Math.PI * 2;
      points.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
    }
    // One closed curve run — fully smooth.
    return { points, closed: true, edgeGroups: Array(points.length).fill(1) };
  }

  if (tag === "ellipse") {
    const cx = num(shape.cx);
    const cy = num(shape.cy);
    const rx = num(shape.rx, 1);
    const ry = num(shape.ry, rx);
    const points: THREE.Vector2[] = [];
    for (let i = 0; i < circleSegs; i++) {
      const a = (i / circleSegs) * Math.PI * 2;
      points.push(new THREE.Vector2(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry));
    }
    return { points, closed: true, edgeGroups: Array(points.length).fill(1) };
  }

  if (tag === "rect") {
    const x = num(shape.x);
    const y = num(shape.y);
    const w = num(shape.width, 1);
    const h = num(shape.height, 1);
    return {
      points: [
        new THREE.Vector2(x, y),
        new THREE.Vector2(x + w, y),
        new THREE.Vector2(x + w, y + h),
        new THREE.Vector2(x, y + h),
      ],
      closed: true,
      edgeGroups: [0, 0, 0, 0],
    };
  }

  if (tag === "polygon" || tag === "polyline") {
    const flat: number[] = [];
    const pts = shape.points;
    if (typeof pts === "string") {
      for (const p of pts.trim().split(/[\s,]+/)) {
        const n = Number(p);
        if (Number.isFinite(n)) flat.push(n);
      }
    } else if (Array.isArray(pts)) {
      for (const x of pts) {
        if (typeof x === "number") flat.push(x);
      }
    }
    const points: THREE.Vector2[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      points.push(new THREE.Vector2(flat[i]!, flat[i + 1]!));
    }
    if (points.length < 2) return null;
    let closed = tag === "polygon";
    if (
      points.length >= 2 &&
      points[0]!.distanceToSquared(points[points.length - 1]!) < 1e-12
    ) {
      points.pop();
      closed = true;
    }
    const edgeCount = closed ? points.length : Math.max(0, points.length - 1);
    return { points, closed, edgeGroups: Array(edgeCount).fill(0) };
  }

  return null;
}

export type Section2DParsed = Section2D & {
  /** Shape tag (`path` / `circle` / …). */
  tag: string;
  /**
   * Per profile edge: `0` = hard line; `>0` = curve-run id.
   * Length = closed ? ring.length : ring.length - 1.
   */
  edgeGroups: number[];
};

export type SectionPolyline3D = {
  points: THREE.Vector3[];
  closed: boolean;
  tag: string;
  /** See `Section2DParsed.edgeGroups`. */
  edgeGroups: number[];
};

/** True when both edges belong to the same curve run (smooth join). */
export function edgesShareSmoothGroup(
  edgeGroups: number[] | undefined,
  ePrev: number,
  eNext: number
): boolean {
  if (!edgeGroups) return false;
  const a = edgeGroups[ePrev] ?? 0;
  const b = edgeGroups[eNext] ?? 0;
  return a > 0 && a === b;
}

/** All SVG shapes in a core `section` map → 2D polylines (document order). */
export function parseSectionShapes2D(
  sectionVal: Value | undefined,
  circleSegs = 32
): Section2DParsed[] {
  const map = asMap(sectionVal);
  if (!map) return [];
  const shapes = map.shapes;
  if (!Array.isArray(shapes) || shapes.length === 0) return [];
  const out: Section2DParsed[] = [];
  for (const raw of shapes) {
    const shape = asMap(raw as Value);
    if (!shape) continue;
    const tag = typeof shape.tag === "string" ? shape.tag : "";
    if (tag === "text") {
      for (const prof of layoutTextProfiles(
        textLayoutFromShape(shape),
        Math.max(4, Math.round(circleSegs / 4))
      )) {
        out.push({
          ring: prof.outer.points,
          closed: true,
          tag,
          edgeGroups: prof.outer.edgeGroups.slice(),
        });
        for (const hole of prof.holes) {
          out.push({
            ring: hole.points,
            closed: true,
            tag,
            edgeGroups: hole.edgeGroups.slice(),
          });
        }
      }
      continue;
    }
    for (const poly of shapeToPolylines2D(shape, circleSegs)) {
      if (poly.points.length < 2) continue;
      out.push({
        ring: poly.points,
        closed: poly.closed,
        tag,
        edgeGroups: poly.edgeGroups.slice(),
      });
    }
  }
  return out;
}

/**
 * SVG shapes → profiles with holes (path subpaths + fill-rule).
 * Sibling tags remain independent profiles (islands).
 */
export function parseSectionProfiles2D(
  sectionVal: Value | undefined,
  circleSegs = 32
): SectionProfile2D[] {
  const map = asMap(sectionVal);
  if (!map) return [];
  const shapes = map.shapes;
  if (!Array.isArray(shapes) || shapes.length === 0) return [];
  const out: SectionProfile2D[] = [];
  for (const raw of shapes) {
    const shape = asMap(raw as Value);
    if (!shape) continue;
    const tag = typeof shape.tag === "string" ? shape.tag : "";
    const fillRule = parseFillRule(shape["fill-rule"]);
    if (tag === "text") {
      for (const prof of layoutTextProfiles(
        textLayoutFromShape(shape),
        Math.max(4, Math.round(circleSegs / 4))
      )) {
        out.push({ ...prof, tag, fillRule: "nonzero" });
      }
      continue;
    }
    const polys = shapeToPolylines2D(shape, circleSegs).filter(
      (p) => p.points.length >= 2
    );
    if (polys.length === 0) continue;
    if (tag === "path") {
      const classified = classifyProfiles2D(polys, fillRule);
      if (classified.length > 0) {
        for (const p of classified) out.push({ ...p, tag });
        continue;
      }
    }
    for (const poly of polys) {
      if (!poly.closed || poly.points.length < 3) continue;
      out.push({ outer: poly, holes: [], fillRule, tag });
    }
  }
  return out;
}

/** First SVG shape in a core `section` map → 2D polyline. */
export function parseSection2D(
  sectionVal: Value | undefined,
  circleSegs = 32
): Section2DParsed | null {
  return parseSectionShapes2D(sectionVal, circleSegs)[0] ?? null;
}

function mapShapeToPolyline3D(
  sec2d: Section2DParsed,
  pose: Pose,
  forceClosed: boolean
): SectionPolyline3D | null {
  const frame = sectionFrame(pose.origin, pose.normal, pose.xDir);
  const points = sec2d.ring.map((uv) =>
    frame.origin.clone().addScaledVector(frame.x, uv.x).addScaledVector(frame.y, uv.y)
  );
  const edgeGroups = sec2d.edgeGroups.slice();
  let closed = sec2d.closed || forceClosed;
  if (
    points.length >= 2 &&
    points[0]!.distanceToSquared(points[points.length - 1]!) < 1e-12
  ) {
    points.pop();
    if (edgeGroups.length > points.length - 1) edgeGroups.pop();
    closed = true;
  }
  if (closed && points.length >= 2 && edgeGroups.length === points.length - 1) {
    appendClosingEdgeGroup(edgeGroups);
  }
  return points.length >= 2
    ? { points, closed, tag: sec2d.tag, edgeGroups }
    : null;
}

/** 3D profile: outer ring + hole rings in the section plane. */
export type SectionProfile3D = {
  outer: SectionPolyline3D;
  holes: SectionPolyline3D[];
  tag: string;
};

/**
 * Resolve `<s3dx:section>` to 3D profiles with holes (fill-rule).
 */
export function sectionToProfiles3D(
  sectionVal: Value | undefined,
  parentPose?: Partial<Pose>,
  opts?: {
    circleSegs?: number;
    forceClosed?: boolean;
    identityFrame?: boolean;
  }
): SectionProfile3D[] {
  const map = asMap(sectionVal);
  if (!map) return [];
  const profiles = parseSectionProfiles2D(sectionVal, opts?.circleSegs ?? 32);
  if (!profiles.length) return [];
  const pose = opts?.identityFrame
    ? { ...SECTION_XY_POSE }
    : resolvePose(map, parentPose);
  const xf = opts?.identityFrame ? sectionTransformMatrix(map) : null;
  const forceClosed = !!opts?.forceClosed;
  const out: SectionProfile3D[] = [];
  for (const p of profiles) {
    const outer2: Section2DParsed = {
      ring: p.outer.points,
      closed: p.outer.closed,
      tag: p.tag,
      edgeGroups: p.outer.edgeGroups.slice(),
    };
    let outer = mapShapeToPolyline3D(outer2, pose, forceClosed);
    if (!outer) continue;
    if (xf) {
      outer = {
        ...outer,
        points: outer.points.map((pt) => pt.clone().applyMatrix4(xf)),
      };
    }
    const holes: SectionPolyline3D[] = [];
    for (const h of p.holes) {
      const h2: Section2DParsed = {
        ring: h.points,
        closed: h.closed,
        tag: p.tag,
        edgeGroups: h.edgeGroups.slice(),
      };
      let hole = mapShapeToPolyline3D(h2, pose, forceClosed);
      if (!hole) continue;
      if (xf) {
        hole = {
          ...hole,
          points: hole.points.map((pt) => pt.clone().applyMatrix4(xf)),
        };
      }
      holes.push(hole);
    }
    if (
      outer.points.every(
        (pt) => Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z)
      )
    ) {
      out.push({ outer, holes, tag: p.tag });
    }
  }
  return out;
}

/**
 * Open (non-closed) section polylines → stroke wires in 3D.
 * Closed rings go to `sectionToProfiles3D` (faces / solid sides); opens draw
 * like ordinary curve primitives so standalone section and construct children match.
 */
export function sectionToOpenCurves3D(
  sectionVal: Value | undefined,
  parentPose?: Partial<Pose>,
  opts?: {
    circleSegs?: number;
    identityFrame?: boolean;
  }
): SectionPolyline3D[] {
  return sectionToPolylines3D(sectionVal, parentPose, {
    circleSegs: opts?.circleSegs,
    forceClosed: false,
    identityFrame: opts?.identityFrame,
  }).filter((p) => !p.closed && p.points.length >= 2);
}

/** Open section curves in revolve body space (same frame rules as profiles). */
export function sectionToRevolveOpenCurves3D(
  sectionVal: Value | undefined,
  opts?: { circleSegs?: number }
): SectionPolyline3D[] {
  return sectionToRevolvePolylines3D(sectionVal, {
    circleSegs: opts?.circleSegs,
    forceClosed: false,
  }).filter((p) => !p.closed && p.points.length >= 2);
}

/**
 * Resolve `<s3dx:section>` (+ optional parent pose) to 3D polylines
 * (one per 2D shape, document order). When `forceClosed`, treat as rings.
 * Prefer `sectionToProfiles3D` when holes matter.
 */
export function sectionToPolylines3D(
  sectionVal: Value | undefined,
  parentPose?: Partial<Pose>,
  opts?: {
    circleSegs?: number;
    forceClosed?: boolean;
    /** Section-local XY at identity; apply `s3dx:transform` only (extrude 0.2). */
    identityFrame?: boolean;
  }
): SectionPolyline3D[] {
  const map = asMap(sectionVal);
  if (!map) return [];
  const shapes = parseSectionShapes2D(sectionVal, opts?.circleSegs ?? 32);
  if (!shapes.length) return [];
  const pose = opts?.identityFrame
    ? { ...SECTION_XY_POSE }
    : resolvePose(map, parentPose);
  const xf = opts?.identityFrame ? sectionTransformMatrix(map) : null;
  const forceClosed = !!opts?.forceClosed;
  const out: SectionPolyline3D[] = [];
  for (const s of shapes) {
    let poly = mapShapeToPolyline3D(s, pose, forceClosed);
    if (poly && xf) {
      poly = {
        ...poly,
        points: poly.points.map((p) => p.clone().applyMatrix4(xf)),
      };
    }
    if (poly && poly.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))) {
      out.push(poly);
    }
  }
  return out;
}

/**
 * Default revolve section `s3dx:transform` (no translation):
 * `matrix(1 0 0  0 0 1  0 -1 0  0 0 0)` — section-local XY → body XOZ
 * `(u,v,0) → (u, 0, v)`. Identity would leave the section on XY (⊥ body Z) → invalid.
 */
export const REVOLVE_DEFAULT_SECTION_XF = [
  1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0,
] as const;

/** Standard section-local XY (used before the revolve default orientation xf). */
const SECTION_XY_POSE: Pose = {
  origin: new THREE.Vector3(0, 0, 0),
  normal: new THREE.Vector3(0, 0, 1),
  xDir: new THREE.Vector3(1, 0, 0),
};

const BODY_Z = new THREE.Vector3(0, 0, 1);

function sectionTransformMatrix(section: Record<string, Value>): THREE.Matrix4 | null {
  const xf = section.transform;
  if (!xf) return null;
  if (Array.isArray(xf) && xf.length >= 12) {
    return mat4x3FromList(xf as number[]);
  }
  const map = asMap(xf as Value);
  if (map && Array.isArray(map.m) && (map.m as number[]).length >= 12) {
    return mat4x3FromList(map.m as number[]);
  }
  return null;
}

function mat4x3FromList(m: ArrayLike<number>): THREE.Matrix4 {
  const mat = new THREE.Matrix4();
  mat.set(
    Number(m[0]), Number(m[3]), Number(m[6]), Number(m[9]),
    Number(m[1]), Number(m[4]), Number(m[7]), Number(m[10]),
    Number(m[2]), Number(m[5]), Number(m[8]), Number(m[11]),
    0, 0, 0, 1
  );
  return mat;
}

function revolveFrameContext(sectionVal: Value | undefined): {
  frame: ReturnType<typeof sectionFrame>;
  xf: THREE.Matrix4 | null;
} | null {
  const map = asMap(sectionVal);
  if (!map) return null;
  const hasPoseAttr =
    map.origin !== undefined || map.normal !== undefined || map.xDir !== undefined;
  const userXf = sectionTransformMatrix(map);
  const pose = resolvePose(map, SECTION_XY_POSE);
  const frame = sectionFrame(pose.origin, pose.normal, pose.xDir);
  const xf =
    userXf ??
    (hasPoseAttr ? null : mat4x3FromList(REVOLVE_DEFAULT_SECTION_XF));
  const nWorld = frame.n.clone();
  if (xf) nWorld.transformDirection(xf);
  if (Math.abs(nWorld.dot(BODY_Z)) > 1e-6) return null;
  return { frame, xf };
}

function mapRingToRevolve3D(
  ring: THREE.Vector2[],
  edgeGroupsIn: number[],
  tag: string,
  frame: ReturnType<typeof sectionFrame>,
  xf: THREE.Matrix4 | null,
  wantClosed: boolean
): SectionPolyline3D | null {
  const points = ring.map((uv) => {
    const p = frame.origin
      .clone()
      .addScaledVector(frame.x, uv.x)
      .addScaledVector(frame.y, uv.y);
    if (xf) p.applyMatrix4(xf);
    return p;
  });
  const edgeGroups = edgeGroupsIn.slice();
  let closed = wantClosed;
  if (
    points.length >= 2 &&
    points[0]!.distanceToSquared(points[points.length - 1]!) < 1e-12
  ) {
    points.pop();
    if (edgeGroups.length > points.length - 1) edgeGroups.pop();
    closed = true;
  }
  if (closed && points.length >= 2 && edgeGroups.length === points.length - 1) {
    appendClosingEdgeGroup(edgeGroups);
  }
  if (
    points.length >= 2 &&
    points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))
  ) {
    return { points, closed, tag, edgeGroups };
  }
  return null;
}

/**
 * Revolve: map section shapes into body-local space.
 * Plane must be parallel to body +Z after pose + transform; else invalid → [].
 * If neither pose attrs nor transform are set, inject REVOLVE_DEFAULT_SECTION_XF.
 */
export function sectionToRevolvePolylines3D(
  sectionVal: Value | undefined,
  opts?: { circleSegs?: number; forceClosed?: boolean }
): SectionPolyline3D[] {
  const ctx = revolveFrameContext(sectionVal);
  if (!ctx) return [];
  const shapes = parseSectionShapes2D(sectionVal, opts?.circleSegs ?? 32);
  if (!shapes.length) return [];
  const forceClosed = !!opts?.forceClosed;
  const out: SectionPolyline3D[] = [];
  for (const s of shapes) {
    const poly = mapRingToRevolve3D(
      s.ring,
      s.edgeGroups,
      s.tag,
      ctx.frame,
      ctx.xf,
      s.closed || forceClosed
    );
    if (poly) out.push(poly);
  }
  return out;
}

/** Revolve profiles with holes (fill-rule). */
export function sectionToRevolveProfiles3D(
  sectionVal: Value | undefined,
  opts?: { circleSegs?: number; forceClosed?: boolean }
): SectionProfile3D[] {
  const ctx = revolveFrameContext(sectionVal);
  if (!ctx) return [];
  const profiles = parseSectionProfiles2D(sectionVal, opts?.circleSegs ?? 32);
  if (!profiles.length) return [];
  const forceClosed = !!opts?.forceClosed;
  const out: SectionProfile3D[] = [];
  for (const p of profiles) {
    const outer = mapRingToRevolve3D(
      p.outer.points,
      p.outer.edgeGroups,
      p.tag,
      ctx.frame,
      ctx.xf,
      p.outer.closed || forceClosed
    );
    if (!outer) continue;
    const holes: SectionPolyline3D[] = [];
    for (const h of p.holes) {
      const hole = mapRingToRevolve3D(
        h.points,
        h.edgeGroups,
        p.tag,
        ctx.frame,
        ctx.xf,
        h.closed || forceClosed
      );
      if (hole) holes.push(hole);
    }
    out.push({ outer, holes, tag: p.tag });
  }
  return out;
}

/**
 * Resolve `<s3dx:section>` (+ optional parent pose) to a 3D polyline
 * (first shape only — prefer `sectionToPolylines3D` for multi-shape).
 */
export function sectionToPolyline3D(
  sectionVal: Value | undefined,
  parentPose?: Partial<Pose>,
  opts?: {
    circleSegs?: number;
    forceClosed?: boolean;
    identityFrame?: boolean;
  }
): SectionPolyline3D | null {
  return sectionToPolylines3D(sectionVal, parentPose, opts)[0] ?? null;
}

/** Closed path or closed circle — eligible for revolve end caps (triangulated). */
export function shapeAllowsRevolveCaps(tag: string, closed: boolean): boolean {
  if (!closed) return false;
  const t = tag.toLowerCase();
  return t === "path" || t === "circle";
}

/** Closed 3D ring (first ≠ last) for extrude / loft. */
export function sectionToRing3D(
  sectionVal: Value | undefined,
  parentPose?: Partial<Pose>,
  circleSegs = 32,
  opts?: { identityFrame?: boolean }
): THREE.Vector3[] | null {
  const poly = sectionToPolyline3D(sectionVal, parentPose, {
    circleSegs,
    forceClosed: true,
    identityFrame: opts?.identityFrame,
  });
  if (!poly || poly.points.length < 3) return null;
  return poly.points;
}
