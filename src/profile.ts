import * as THREE from "three";
import type { ParsedPolyline2D } from "./section.js";

export type FillRule = "nonzero" | "evenodd";

/** One solid profile: outer contour + hole rings (section-local 2D). */
export type Profile2D = {
  outer: ParsedPolyline2D;
  holes: ParsedPolyline2D[];
  fillRule: FillRule;
};

export function parseFillRule(raw: unknown): FillRule {
  if (typeof raw === "string" && /^evenodd$/i.test(raw.trim())) return "evenodd";
  return "nonzero";
}

function ringArea(pts: THREE.Vector2[]): number {
  let a = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % n]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a * 0.5;
}

function pointInRing(pt: THREE.Vector2, ring: THREE.Vector2[]): boolean {
  // Ray cast +X; boundary counts as inside for nesting.
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pi = ring[i]!;
    const pj = ring[j]!;
    const intersect =
      pi.y > pt.y !== pj.y > pt.y &&
      pt.x < ((pj.x - pi.x) * (pt.y - pi.y)) / (pj.y - pi.y + 1e-30) + pi.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ringContainsRing(outer: THREE.Vector2[], inner: THREE.Vector2[]): boolean {
  if (inner.length === 0) return false;
  let hits = 0;
  const step = Math.max(1, Math.floor(inner.length / 4));
  let tested = 0;
  for (let i = 0; i < inner.length; i += step) {
    tested++;
    if (pointInRing(inner[i]!, outer)) hits++;
  }
  return hits * 2 >= tested;
}

type NestNode = {
  index: number;
  parent: number;
  depth: number;
  children: number[];
};

/**
 * Classify closed subpaths into profiles with holes (SVG fill-rule).
 * Open subpaths are ignored. Sibling islands stay separate profiles.
 */
export function classifyProfiles2D(
  subpaths: ParsedPolyline2D[],
  fillRule: FillRule = "nonzero"
): Profile2D[] {
  const closed = subpaths
    .map((sp, index) => ({ sp, index }))
    .filter(({ sp }) => sp.closed && sp.points.length >= 3);
  if (closed.length === 0) return [];

  const pts = closed.map(({ sp }) => sp.points);
  const areas = pts.map((p) => Math.abs(ringArea(p)));

  const parentOf = closed.map(() => -1);
  for (let i = 0; i < closed.length; i++) {
    let best = -1;
    let bestArea = Infinity;
    for (let j = 0; j < closed.length; j++) {
      if (i === j) continue;
      if (!ringContainsRing(pts[j]!, pts[i]!)) continue;
      if (areas[j]! < bestArea) {
        bestArea = areas[j]!;
        best = j;
      }
    }
    parentOf[i] = best;
  }

  const depthOf = closed.map(() => 0);
  for (let i = 0; i < closed.length; i++) {
    let d = 0;
    let p = parentOf[i]!;
    const guard = closed.length + 1;
    while (p >= 0 && d < guard) {
      d++;
      p = parentOf[p]!;
    }
    depthOf[i] = d;
  }

  const nodes: NestNode[] = closed.map((_, i) => ({
    index: i,
    parent: parentOf[i]!,
    depth: depthOf[i]!,
    children: [],
  }));
  for (let i = 0; i < nodes.length; i++) {
    const p = parentOf[i]!;
    if (p >= 0) nodes[p]!.children.push(i);
  }

  const profiles: Profile2D[] = [];

  const windingSign = (pts: THREE.Vector2[]): number => {
    const a = ringArea(pts);
    return a > 0 ? 1 : a < 0 ? -1 : 0;
  };
  // Nonzero fill: a ring is solid when the winding just inside it is non-zero.
  // Islands sitting in a hole (回, 日, 国) have the opposite winding of that hole.
  const winding = closed.map(() => 0);
  const order = closed.map((_, i) => i).sort((a, b) => depthOf[a]! - depthOf[b]!);
  for (const i of order) {
    const parent = parentOf[i]!;
    winding[i] =
      windingSign(pts[i]!) + (parent >= 0 ? winding[parent]! : 0);
  }
  const filled = winding.map((w) => w !== 0);

  if (fillRule === "evenodd") {
    for (let i = 0; i < nodes.length; i++) {
      if (depthOf[i]! % 2 !== 0) continue;
      const holes: ParsedPolyline2D[] = [];
      for (const c of nodes[i]!.children) {
        if (depthOf[c]! === depthOf[i]! + 1) {
          holes.push(closed[c]!.sp);
        }
      }
      profiles.push({ outer: closed[i]!.sp, holes, fillRule });
    }
    return profiles;
  }

  for (let i = 0; i < nodes.length; i++) {
    if (!filled[i]) continue;
    const p = parentOf[i]!;
    if (p >= 0 && filled[p]) continue;
    const holes: ParsedPolyline2D[] = [];
    for (const c of nodes[i]!.children) {
      if (!filled[c]) holes.push(closed[c]!.sp);
    }
    profiles.push({ outer: closed[i]!.sp, holes, fillRule });
  }
  return profiles;
}