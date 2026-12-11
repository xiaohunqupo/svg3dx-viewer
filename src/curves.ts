import * as THREE from "three";
import type { Value } from "./types.js";
import { pointsFromValue } from "./valuePoints.js";

function asMap(v: Value | undefined): Record<string, Value> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, Value>;
}

function num(v: Value | undefined, fallback = 0): number {
  return typeof v === "number" ? v : fallback;
}

function hasParam(params: Record<string, Value>, name: string): boolean {
  if (name in params) return true;
  const lower = name.toLowerCase();
  for (const k of Object.keys(params)) {
    if (k.toLowerCase() === lower) return true;
  }
  return false;
}

function vec3(
  v: Value | undefined,
  fallback?: [number, number, number]
): THREE.Vector3 | null {
  if (Array.isArray(v) && v.length >= 3) {
    return new THREE.Vector3(Number(v[0]), Number(v[1]), Number(v[2]));
  }
  if (ArrayBuffer.isView(v) && (v as ArrayLike<number>).length >= 3) {
    const a = v as ArrayLike<number>;
    return new THREE.Vector3(Number(a[0]), Number(a[1]), Number(a[2]));
  }
  // Trajectory proxy / raw attrs may keep space-separated vectors as strings.
  if (typeof v === "string") {
    const nums = v
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (nums.length >= 3 && nums.every((n) => Number.isFinite(n))) {
      return new THREE.Vector3(nums[0], nums[1], nums[2]);
    }
  }
  if (fallback) return new THREE.Vector3(...fallback);
  return null;
}

function arcFrame(
  center: THREE.Vector3,
  normal: THREE.Vector3,
  xDir?: THREE.Vector3 | null
): { x: THREE.Vector3; y: THREE.Vector3; n: THREE.Vector3 } {
  const n = normal.clone();
  if (n.lengthSq() < 1e-12) n.set(0, 0, 1);
  else n.normalize();

  let x = xDir?.clone() ?? new THREE.Vector3(1, 0, 0);
  x.addScaledVector(n, -x.dot(n));
  if (x.lengthSq() < 1e-12) {
    x = Math.abs(n.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    x.addScaledVector(n, -x.dot(n));
  }
  x.normalize();
  const y = new THREE.Vector3().crossVectors(n, x).normalize();
  return { x, y, n };
}

function angleOnArc(
  p: THREE.Vector3,
  center: THREE.Vector3,
  x: THREE.Vector3,
  y: THREE.Vector3
): number {
  const d = p.clone().sub(center);
  return Math.atan2(d.dot(y), d.dot(x));
}

/** Circumcenter of triangle A–M–B in 3D; null if collinear / degenerate. */
function circumcenter3(
  a: THREE.Vector3,
  m: THREE.Vector3,
  b: THREE.Vector3
): { center: THREE.Vector3; normal: THREE.Vector3; radius: number } | null {
  const u = m.clone().sub(a);
  const v = b.clone().sub(a);
  const n = new THREE.Vector3().crossVectors(u, v);
  const n2 = n.lengthSq();
  if (n2 < 1e-16) return null;
  // C = A + (|u|² (v×n) + |v|² (n×u)) / (2 |n|²)
  const center = new THREE.Vector3()
    .addScaledVector(
      new THREE.Vector3().crossVectors(v, n),
      u.lengthSq()
    )
    .addScaledVector(
      new THREE.Vector3().crossVectors(n, u),
      v.lengthSq()
    )
    .multiplyScalar(1 / (2 * n2))
    .add(a);
  const radius = center.distanceTo(a);
  if (!(radius > 1e-12)) return null;
  n.normalize();
  return { center, normal: n, radius };
}

function normalizeAngleDelta(d: number): number {
  let x = d;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** True when midAngle lies on the directed sweep [start, start+sweep]. */
function angleOnSweep(
  start: number,
  sweep: number,
  midAngle: number,
  eps = 1e-6
): boolean {
  const t = normalizeAngleDelta(midAngle - start);
  if (sweep >= 0) return t >= -eps && t <= sweep + eps;
  return t <= eps && t >= sweep - eps;
}

function sampleCircleArc(
  center: THREE.Vector3,
  normal: THREE.Vector3,
  radius: number,
  from: THREE.Vector3 | null,
  to: THREE.Vector3 | null,
  startAngleRad: number,
  sweepRad: number,
  xDir: THREE.Vector3 | null,
  segs: number,
  major = false
): THREE.Vector3[] | null {
  if (!(radius > 0)) return null;
  const frame = arcFrame(center, normal, xDir);
  let startAngle = startAngleRad;
  let sweep = sweepRad;

  if (from && to) {
    startAngle = angleOnArc(from, center, frame.x, frame.y);
    const endAngle = angleOnArc(to, center, frame.x, frame.y);
    sweep = endAngle - startAngle;
    // Minor arc: |sweep| < π; major="true" takes the long way (same endpoints).
    if (sweep > Math.PI) sweep -= Math.PI * 2;
    if (sweep < -Math.PI) sweep += Math.PI * 2;
    if (major && Math.abs(sweep) > 1e-12) {
      sweep -= Math.sign(sweep) * Math.PI * 2;
    }
  }

  if (!Number.isFinite(sweep) || Math.abs(sweep) < 1e-12) {
    if (!from && !to) return null;
  }

  const n = Math.max(2, Math.ceil(segs * (Math.abs(sweep) / (Math.PI * 2))));
  const out: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const a = startAngle + (sweep * i) / n;
    out.push(
      center
        .clone()
        .addScaledVector(frame.x, Math.cos(a) * radius)
        .addScaledVector(frame.y, Math.sin(a) * radius)
    );
  }
  return out;
}

export type SampleArcOptions = {
  segs?: number;
  /** Path join: when ends-form `from` is omitted, use the previous segment end. */
  prevPoint?: THREE.Vector3 | null;
};

/** Sample a core `arc` map to polyline points (includes endpoints). */
export function sampleArc(
  arc: Record<string, Value>,
  segsOrOpts: number | SampleArcOptions = 32
): THREE.Vector3[] | null {
  const opts: SampleArcOptions =
    typeof segsOrOpts === "number" ? { segs: segsOrOpts } : segsOrOpts;
  const segs = opts.segs ?? 32;
  const prevPoint = opts.prevPoint ?? null;

  const formRaw = typeof arc.form === "string" ? arc.form.trim() : "";
  const centerAttr = vec3(arc.center);
  const from = vec3(arc.from);
  const mid = vec3(arc.mid);
  const to = vec3(arc.to);
  const legacyPlane =
    hasParam(arc, "normal") || hasParam(arc, "xDir");

  const threeForm =
    formRaw === "three" || (!formRaw && !!from && !!mid && !!to);

  if (threeForm && from && mid && to) {
    if (
      from.distanceToSquared(mid) < 1e-16 ||
      mid.distanceToSquared(to) < 1e-16 ||
      from.distanceToSquared(to) < 1e-16
    ) {
      return null;
    }
    const cc = circumcenter3(from, mid, to);
    if (!cc) return null;
    const { center, normal, radius } = cc;
    const tol = Math.max(radius, 1) * 1e-4;
    if (
      Math.abs(center.distanceTo(mid) - radius) > tol ||
      Math.abs(center.distanceTo(to) - radius) > tol
    ) {
      return null;
    }
    // Sweep from→to that passes through mid (picks minor / major / semicircle).
    const xDir = from.clone().sub(center);
    const frame = arcFrame(center, normal, xDir);
    const a0 = angleOnArc(from, center, frame.x, frame.y);
    const am = angleOnArc(mid, center, frame.x, frame.y);
    const a1 = angleOnArc(to, center, frame.x, frame.y);
    let sweep = normalizeAngleDelta(a1 - a0);
    if (!angleOnSweep(a0, sweep, am)) {
      if (Math.abs(sweep) < 1e-12) return null;
      sweep -= Math.sign(sweep) * Math.PI * 2;
      if (!angleOnSweep(a0, sweep, am)) return null;
    }
    return sampleCircleArc(
      center,
      normal,
      radius,
      null,
      null,
      a0,
      sweep,
      xDir,
      segs
    );
  }

  // ends: to required; center defaults to origin; from may join previous path end.
  const fromEnds = from ?? prevPoint;
  const endsForm =
    formRaw === "ends" ||
    (!formRaw && !!to && !mid && (!!from || !!centerAttr || !!prevPoint));

  if (endsForm && to && fromEnds && !legacyPlane) {
    const center = centerAttr ?? new THREE.Vector3(0, 0, 0);
    const r0 = fromEnds.distanceTo(center);
    const r1 = to.distanceTo(center);
    if (r0 < 1e-12 || r1 < 1e-12) return null;
    // ends does not take radius=; use mean of center–endpoint distances.
    const radius = (r0 + r1) / 2;
    const tol = Math.max(radius, 1) * 1e-4;
    if (Math.abs(r0 - r1) > tol) return null;

    // Rotation axis (right-hand): (center→from) × (center→to).
    const normal = new THREE.Vector3()
      .subVectors(fromEnds, center)
      .cross(new THREE.Vector3().subVectors(to, center));
    if (normal.lengthSq() < 1e-16) return null; // collinear / degenerate
    normal.normalize();

    const major =
      arc.major === true ||
      arc.major === 1 ||
      (typeof arc.major === "string" &&
        /^(true|1|yes)$/i.test(arc.major.trim()));

    // ends ignores radius/angle (optimize strips them); sweep from major flag.
    return sampleCircleArc(
      center,
      normal,
      radius,
      fromEnds,
      to,
      0,
      NaN,
      null,
      segs,
      major
    );
  }

  // angles (or 0.1-era center/normal/xDir)
  const center = legacyPlane
    ? vec3(arc.center, [0, 0, 0])
    : centerAttr ?? new THREE.Vector3(0, 0, 0);
  const normal = legacyPlane
    ? vec3(arc.normal, [0, 0, 1])
    : new THREE.Vector3(0, 0, 1);
  if (!center || !normal) return null;
  const xDir = legacyPlane ? vec3(arc.xDir) : null;
  let radius = num(arc.radius, NaN);
  let startAngle = (num(arc.startAngle) * Math.PI) / 180;
  let sweep = (num(arc.angle, NaN) * Math.PI) / 180;

  if (from && to && legacyPlane) {
    const r0 = from.distanceTo(center);
    const r1 = to.distanceTo(center);
    if (!Number.isFinite(radius) || radius <= 0) radius = (r0 + r1) / 2;
    if (typeof arc.angle === "number") {
      const frame = arcFrame(center, normal, xDir);
      startAngle = angleOnArc(from, center, frame.x, frame.y);
      return sampleCircleArc(
        center,
        normal,
        radius,
        null,
        null,
        startAngle,
        (arc.angle * Math.PI) / 180,
        xDir,
        segs
      );
    }
    return sampleCircleArc(
      center,
      normal,
      radius,
      from,
      to,
      startAngle,
      sweep,
      xDir,
      segs
    );
  }

  // angles: radius, startAngle, and angle are all required (no omit defaults).
  if (!Number.isFinite(radius) || radius <= 0) return null;
  if (!hasParam(arc, "startAngle") || !hasParam(arc, "angle")) return null;
  if (!Number.isFinite(sweep) || sweep === 0) return null;

  return sampleCircleArc(
    center,
    normal,
    radius,
    null,
    null,
    startAngle,
    sweep,
    xDir,
    segs
  );
}

/** Resolve line endpoints from `form="length"` or `form="ends"` (with inference). */
export function lineEndpoints(
  params: Record<string, Value>
): { from: THREE.Vector3; to: THREE.Vector3 } | null {
  const formRaw = typeof params.form === "string" ? params.form.trim() : "";
  const fromAttr = vec3(params.from);
  const toAttr = vec3(params.to);
  const inferredEnds = formRaw === "ends" || (!formRaw && !!toAttr);
  if (inferredEnds) {
    const to = toAttr;
    if (!to) return null;
    const from = fromAttr ?? new THREE.Vector3(0, 0, 0);
    if (from.distanceToSquared(to) < 1e-16) return null;
    return { from, to };
  }
  // length form: length is required (no omit default).
  if (!hasParam(params, "length")) return null;
  const length = num(params.length, NaN);
  if (!Number.isFinite(length) || !(length > 0)) return null;
  return {
    from: new THREE.Vector3(0, 0, 0),
    to: new THREE.Vector3(length, 0, 0),
  };
}

export type PathToPointsOptions = {
  /** Full-circle segment budget for arc sampling (90° → ~segs/4). Default 32. */
  arcSegs?: number;
};

function sampleSegment(
  seg: Record<string, Value>,
  prevPoint?: THREE.Vector3 | null,
  opts?: PathToPointsOptions
): THREE.Vector3[] | null {
  const tag = typeof seg.tag === "string" ? seg.tag : "";
  if (tag === "line") {
    // Path children often omit `from` to join the previous end.
    if (
      (typeof seg.form === "string" && seg.form.trim() === "ends") ||
      (!seg.form && vec3(seg.to) && !hasParam(seg, "length"))
    ) {
      const to = vec3(seg.to);
      if (!to) return null;
      const from = vec3(seg.from) ?? prevPoint ?? null;
      if (!from) return [to];
      return [from, to];
    }
    const ends = lineEndpoints(seg);
    if (!ends) return null;
    return [ends.from, ends.to];
  }
  if (tag === "arc") {
    return sampleArc(seg, { prevPoint, segs: opts?.arcSegs ?? 32 });
  }
  return null;
}

/**
 * Resolve a core path value (`points` and/or `segments`) to a 3D polyline.
 * Consecutive segment joints are de-duplicated.
 */
export function pathToPoints(
  pathVal: Value | undefined,
  opts?: PathToPointsOptions
): THREE.Vector3[] {
  if (pathVal == null) return [];
  if (Array.isArray(pathVal)) return pointsFromValue(pathVal);

  const map = asMap(pathVal);
  if (!map) return [];

  const segments = map.segments;
  if (Array.isArray(segments) && segments.length > 0) {
    const out: THREE.Vector3[] = [];
    for (const s of segments) {
      const seg = asMap(s as Value);
      if (!seg) continue;
      const prev = out.length > 0 ? out[out.length - 1]! : null;
      const pts = sampleSegment(seg, prev, opts);
      if (!pts || pts.length === 0) continue;
      for (const p of pts) {
        if (
          out.length === 0 ||
          out[out.length - 1]!.distanceToSquared(p) > 1e-12
        ) {
          out.push(p);
        }
      }
    }
    return out;
  }

  return pointsFromValue(map.points ?? pathVal);
}

export function buildLineGeometry(
  params: Record<string, Value>
): THREE.BufferGeometry | null {
  const ends = lineEndpoints(params);
  if (!ends) return null;
  const g = new THREE.BufferGeometry();
  g.setFromPoints([ends.from, ends.to]);
  return g;
}

export function buildArcGeometry(
  arcParams: Record<string, Value>
): THREE.BufferGeometry | null {
  const pts = sampleArc(arcParams);
  if (!pts || pts.length < 2) return null;
  const g = new THREE.BufferGeometry();
  g.setFromPoints(pts);
  return g;
}

export function buildPathGeometry(
  pathVal: Value | undefined
): THREE.BufferGeometry | null {
  const pts = pathToPoints(pathVal);
  if (pts.length < 2) return null;
  const g = new THREE.BufferGeometry();
  g.setFromPoints(pts);
  return g;
}
