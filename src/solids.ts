import * as THREE from "three";
import type { Value } from "./types.js";
import { pathToPoints } from "./curves.js";
import { applyPathCorners } from "./sweep.js";
import { calcModeWeight } from "./animation/sample.js";
import { ensurePlanarUvs, pushTriangulatedCap } from "./triangulate.js";
import {
  edgesShareSmoothGroup,
  shapeAllowsRevolveCaps,
  sectionToOpenCurves3D,
  sectionToProfiles3D,
  sectionToRevolveOpenCurves3D,
  sectionToRevolveProfiles3D,
  type SectionPolyline3D,
  type SectionProfile3D,
} from "./section.js";

/** Shared flat-shaded triangle accumulator (positions + normals + planar UVs). */
export class FlatMeshBuilder {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];

  pushTri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void {
    const n = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a));
    if (n.lengthSq() < 1e-20) return;
    n.normalize();
    for (const p of [a, b, c]) {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
    }
  }

  pushQuad(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3
  ): void {
    this.pushTri(a, b, c);
    this.pushTri(a, c, d);
  }

  toGeometry(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(this.positions, 3)
    );
    geom.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(this.normals, 3)
    );
    ensurePlanarUvs(geom, this.positions, this.normals);
    return geom;
  }
}

export { ensurePlanarUvs } from "./triangulate.js";

function orthonormalFrame(
  lengthVec: THREE.Vector3,
  widthVec: THREE.Vector3
): { x: THREE.Vector3; y: THREE.Vector3; z: THREE.Vector3 } {
  const x = lengthVec.clone().normalize();
  if (x.lengthSq() < 1e-12) x.set(1, 0, 0);
  let y = widthVec.clone();
  y.addScaledVector(x, -y.dot(x));
  if (y.lengthSq() < 1e-12) {
    y = new THREE.Vector3(0, 1, 0);
    y.addScaledVector(x, -y.dot(x));
    if (y.lengthSq() < 1e-12) {
      y = new THREE.Vector3(0, 0, 1);
      y.addScaledVector(x, -y.dot(x));
    }
  }
  y.normalize();
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  return { x, y, z };
}

/**
 * Rectangular pyramid / frustum.
 * Spec: local origin = base center; height along lengthVec × widthVec.
 */
export function buildPyramidGeometry(
  length: number,
  width: number,
  height: number,
  topLength: number,
  topWidth: number,
  lengthVec: THREE.Vector3,
  widthVec: THREE.Vector3
): THREE.BufferGeometry | null {
  // Spec §3.2.2: length-class attrs must be positive (top* may be 0 = apex).
  if (!(length > 0) || !(width > 0) || !(height > 0)) return null;
  const L = length;
  const W = width;
  const H = height;
  const tL = Math.max(topLength, 0);
  const tW = Math.max(topWidth, 0);
  const { x, y, z } = orthonormalFrame(lengthVec, widthVec);

  const map = (lx: number, ly: number, lz: number) =>
    new THREE.Vector3()
      .addScaledVector(x, lx)
      .addScaledVector(y, ly)
      .addScaledVector(z, lz);

  // Base centered at origin
  const b0 = map(-L / 2, -W / 2, 0);
  const b1 = map(L / 2, -W / 2, 0);
  const b2 = map(L / 2, W / 2, 0);
  const b3 = map(-L / 2, W / 2, 0);

  const mesh = new FlatMeshBuilder();
  // Base (−Z)
  mesh.pushQuad(b0, b3, b2, b1);

  const pointed = tL <= 1e-6 && tW <= 1e-6;
  if (pointed) {
    const apex = map(0, 0, H);
    mesh.pushTri(b0, b1, apex);
    mesh.pushTri(b1, b2, apex);
    mesh.pushTri(b2, b3, apex);
    mesh.pushTri(b3, b0, apex);
  } else {
    const t0 = map(-tL / 2, -tW / 2, H);
    const t1 = map(tL / 2, -tW / 2, H);
    const t2 = map(tL / 2, tW / 2, H);
    const t3 = map(-tL / 2, tW / 2, H);
    mesh.pushQuad(t0, t1, t2, t3); // top +Z
    mesh.pushQuad(b0, b1, t1, t0);
    mesh.pushQuad(b1, b2, t2, t1);
    mesh.pushQuad(b2, b3, t3, t2);
    mesh.pushQuad(b3, b0, t0, t3);
  }
  return mesh.toGeometry();
}

/**
 * Regular n-gonal prism: base center at origin in XY, extrude along +Z.
 * Vertex i at (r cos θᵢ, r sin θᵢ, 0) with θᵢ = 2π i / n (i=0 on +X).
 */
export function buildPrismGeometry(
  sides: number,
  radius: number,
  height: number
): THREE.BufferGeometry | null {
  const n = Math.trunc(sides);
  // Spec §3.2.2: radius and height must be positive.
  if (n < 3 || !(radius > 0) || !(height > 0)) return null;
  const h = height;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const th = (2 * Math.PI * i) / n;
    pts.push(new THREE.Vector3(radius * Math.cos(th), radius * Math.sin(th), 0));
  }
  const top = pts.map((p) => new THREE.Vector3(p.x, p.y, h));
  const mesh = new FlatMeshBuilder();
  const down = new THREE.Vector3(0, 0, -1);
  const up = new THREE.Vector3(0, 0, 1);
  pushTriangulatedCap((a, b, c) => mesh.pushTri(a, b, c), pts, down);
  pushTriangulatedCap((a, b, c) => mesh.pushTri(a, b, c), top, up);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    mesh.pushQuad(pts[i]!, pts[j]!, top[j]!, top[i]!);
  }
  return mesh.toGeometry();
}

/** Distance from point to axis (cylinder radius in the local frame). */
function radiusAboutAxis(
  p: THREE.Vector3,
  origin: THREE.Vector3,
  axis: THREE.Vector3
): number {
  const v = p.clone().sub(origin);
  const axial = axis.dot(v);
  return Math.sqrt(Math.max(0, v.lengthSq() - axial * axial));
}

/** Revolve body axis: always +Z through the body / section origin. */
const REVOLVE_AXIS = new THREE.Vector3(0, 0, 1);
const REVOLVE_ORIGIN = new THREE.Vector3(0, 0, 0);

/**
 * Revolve one XOZ profile about body +Z (CCW for positive angle).
 * Caps (when requested) are triangulated end faces (fan from ring centroid).
 */
function revolveOneProfile(
  poly: SectionPolyline3D,
  angleDeg: number,
  solid: boolean
): THREE.BufferGeometry | null {
  const pts = poly.points;
  if (pts.length < 2) return null;
  const closed = poly.closed;
  const canCap = solid && shapeAllowsRevolveCaps(poly.tag, closed);
  const axis = REVOLVE_AXIS;
  const axisOrigin = REVOLVE_ORIGIN;

  const angle = THREE.MathUtils.clamp(angleDeg, 0, 360);
  // |angle| = 0 is degenerate (same policy as arc): skip, do not emit a flat profile.
  if (!(angle > 1e-9)) return null;
  const full = angle >= 360 - 1e-3;
  const segs = Math.max(32, Math.ceil(96 * (angle / 360)));
  // Positive angle = CCW about +Z (right-hand rule).
  const theta = ((full ? 360 : angle) * Math.PI) / 180;
  const m = pts.length;
  const cols = full ? segs : segs + 1;
  const profileEdges = closed ? m : m - 1;

  const at = (profileIndex: number, col: number): THREE.Vector3 => {
    const a = (col / segs) * theta;
    const q = new THREE.Quaternion().setFromAxisAngle(axis, a);
    return pts[profileIndex]!
      .clone()
      .sub(axisOrigin)
      .applyQuaternion(q)
      .add(axisOrigin);
  };

  /**
   * Lift a (r,z)-plane outward normal (nr, nz) to 3D at point p:
   * n = nr·radialHat + nz·axis.
   * For a CCW profile edge, (nr, nz) = (dz, −dr).
   */
  const liftRzNormal = (
    p: THREE.Vector3,
    nr: number,
    nz: number
  ): THREE.Vector3 => {
    const v = p.clone().sub(axisOrigin);
    const axial = axis.dot(v);
    const radial = v.addScaledVector(axis, -axial);
    const rLen = radial.length();
    const radialHat =
      rLen > 1e-10
        ? radial.multiplyScalar(1 / rLen)
        : new THREE.Vector3(1, 0, 0);
    const n = new THREE.Vector3()
      .addScaledVector(radialHat, nr)
      .addScaledVector(axis, nz);
    if (n.lengthSq() < 1e-16) return radialHat.clone();
    return n.normalize();
  };

  const rz = pts.map((p) => {
    const v = p.clone().sub(axisOrigin);
    return { r: radiusAboutAxis(p, axisOrigin, axis), z: axis.dot(v) };
  });

  let areaRz = 0;
  for (let i = 0; i < m; i++) {
    const a = rz[i]!;
    const b = rz[(i + 1) % m]!;
    areaRz += a.r * b.z - a.z * b.r;
  }
  const ccw = areaRz >= 0;

  // Per-edge outward normals in the (r,z) half-plane (oriented CCW).
  const edgeNr: number[] = [];
  const edgeNz: number[] = [];
  for (let e = 0; e < profileEdges; e++) {
    const j0 = e;
    const j1 = closed ? (e + 1) % m : e + 1;
    const ra = rz[j0]!;
    const rb = rz[j1]!;
    const r0 = ccw ? ra.r : rb.r;
    const z0 = ccw ? ra.z : rb.z;
    const r1 = ccw ? rb.r : ra.r;
    const z1 = ccw ? rb.z : ra.z;
    const dr = r1 - r0;
    const dz = z1 - z0;
    const len = Math.hypot(dz, -dr);
    if (len < 1e-12) {
      edgeNr.push(1);
      edgeNz.push(0);
    } else {
      edgeNr.push(dz / len);
      edgeNz.push(-dr / len);
    }
  }

  // Smooth only inside the same curve run (arc/C/Q…). Arc↔line joins stay hard.
  const groups = poly.edgeGroups;

  /** (r,z) normal at profile vertex `j` for strip `edge` (or hard-edge fallback). */
  const vertexRzNormal = (
    j: number,
    edge: number
  ): { nr: number; nz: number } => {
    const hard = { nr: edgeNr[edge]!, nz: edgeNz[edge]! };
    let ePrev = -1;
    let eNext = -1;
    if (closed) {
      ePrev = (j - 1 + profileEdges) % profileEdges;
      eNext = j % profileEdges;
    } else {
      if (j > 0) ePrev = j - 1;
      if (j < profileEdges) eNext = j;
    }
    if (ePrev < 0 || eNext < 0) return hard;
    if (!edgesShareSmoothGroup(groups, ePrev, eNext)) return hard;
    const nr = edgeNr[ePrev]! + edgeNr[eNext]!;
    const nz = edgeNz[ePrev]! + edgeNz[eNext]!;
    const len = Math.hypot(nr, nz);
    if (len < 1e-12) return hard;
    return { nr: nr / len, nz: nz / len };
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let base = 0;

  for (let e = 0; e < profileEdges; e++) {
    const j0 = e;
    const j1 = closed ? (e + 1) % m : e + 1;
    const row0 = ccw ? j0 : j1;
    const row1 = ccw ? j1 : j0;
    // Match strip row endpoints to the profile vertices they came from.
    const nRz0 = vertexRzNormal(row0, e);
    const nRz1 = vertexRzNormal(row1, e);

    for (let col = 0; col < cols; col++) {
      const p0 = at(row0, col);
      const p1 = at(row1, col);
      const n0 = liftRzNormal(p0, nRz0.nr, nRz0.nz);
      const n1 = liftRzNormal(p1, nRz1.nr, nRz1.nz);
      positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      normals.push(n0.x, n0.y, n0.z, n1.x, n1.y, n1.z);
    }
    for (let i = 0; i < segs; i++) {
      const i0 = i;
      const i1 = full ? (i + 1) % segs : i + 1;
      const a = base + i0 * 2;
      const b = base + i0 * 2 + 1;
      const c = base + i1 * 2 + 1;
      const d = base + i1 * 2;
      indices.push(a, d, c, a, c, b);
    }
    base += cols * 2;
  }

  const side = new THREE.BufferGeometry();
  side.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  side.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  side.setIndex(indices);
  ensurePlanarUvs(side);

  if (!canCap || full || !closed) return side;

  // Ear-clip end caps (concave-safe), not a centroid fan.
  const caps = new FlatMeshBuilder();
  const ringAt = (col: number): THREE.Vector3[] => {
    const out: THREE.Vector3[] = [];
    for (let j = 0; j < m; j++) out.push(at(j, col));
    return out;
  };
  const rStart = ringAt(0);
  const rEnd = ringAt(cols - 1);
  const nStart = sectionBasis(rStart).normal;
  const nEnd = sectionBasis(rEnd).normal;
  pushTriangulatedCap(
    (a, b, c) => caps.pushTri(a, b, c),
    rStart,
    nStart.clone().negate()
  );
  pushTriangulatedCap((a, b, c) => caps.pushTri(a, b, c), rEnd, nEnd);
  const capGeom = caps.toGeometry();
  if (!capGeom) return side;
  return mergeGeometriesKeepNormals(side, capGeom);
}

/**
 * Revolve section 2D shapes in the revolve body frame.
 *
 * - Axis = body +Z through body origin; positive `angle` = CCW
 * - Section pose / `transform` relative to the body; plane must ∥ body Z
 * - Multiple 2D shapes each revolve independently (no union)
 * - Closed path / circle get triangulated end caps when `solid` and angle < 360°
 */
export function buildRevolveGeometry(
  sectionVal: Value | undefined,
  angleDeg: number,
  solidRaw?: Value | undefined
): THREE.BufferGeometry | null {
  const solid = solidRaw === false || solidRaw === "false" ? false : true;
  const profiles = sectionToRevolveProfiles3D(sectionVal, {
    forceClosed: false,
  });
  if (!profiles.length) return null;

  const angle = THREE.MathUtils.clamp(angleDeg, 0, 360);
  const full = angle >= 360 - 1e-3;

  let merged: THREE.BufferGeometry | null = null;
  for (const prof of profiles) {
    const outer = revolveOneProfile(prof.outer, angleDeg, false);
    if (outer) {
      merged = merged ? mergeGeometriesKeepNormals(merged, outer) : outer;
    }
    for (const hole of prof.holes) {
      const hg = revolveOneProfile(hole, angleDeg, false);
      if (hg) merged = merged ? mergeGeometriesKeepNormals(merged, hg) : hg;
    }
    const canCap =
      solid &&
      !full &&
      shapeAllowsRevolveCaps(prof.tag, prof.outer.closed);
    if (canCap && angle > 1e-9) {
      const caps = new FlatMeshBuilder();
      const theta = (angle * Math.PI) / 180;
      const qEnd = new THREE.Quaternion().setFromAxisAngle(REVOLVE_AXIS, theta);
      const startRing = prof.outer.points;
      const endRing = startRing.map((p) =>
        p.clone().sub(REVOLVE_ORIGIN).applyQuaternion(qEnd).add(REVOLVE_ORIGIN)
      );
      const startHoles = prof.holes.map((h) => h.points);
      const endHoles = startHoles.map((hr) =>
        hr.map((p) =>
          p.clone().sub(REVOLVE_ORIGIN).applyQuaternion(qEnd).add(REVOLVE_ORIGIN)
        )
      );
      const nStart = new THREE.Vector3(0, -1, 0);
      const nEnd = new THREE.Vector3(0, 1, 0);
      pushTriangulatedCap(
        (a, b, c) => caps.pushTri(a, b, c),
        startRing,
        nStart,
        false,
        startHoles
      );
      pushTriangulatedCap(
        (a, b, c) => caps.pushTri(a, b, c),
        endRing,
        nEnd,
        false,
        endHoles
      );
      const capGeom = caps.toGeometry();
      if (capGeom) {
        merged = merged ? mergeGeometriesKeepNormals(merged, capGeom) : capGeom;
      }
    }
  }
  return merged;
}

function mergeGeometriesKeepNormals(
  a: THREE.BufferGeometry,
  b: THREE.BufferGeometry
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const append = (g: THREE.BufferGeometry) => {
    ensurePlanarUvs(g);
    const p = g.getAttribute("position");
    let n = g.getAttribute("normal");
    if (!n) {
      g.computeVertexNormals();
      n = g.getAttribute("normal");
    }
    const uv = g.getAttribute("uv");
    const idx = g.getIndex();
    const pushVert = (vi: number) => {
      pos.push(p.getX(vi), p.getY(vi), p.getZ(vi));
      nrm.push(n.getX(vi), n.getY(vi), n.getZ(vi));
      if (uv) uvs.push(uv.getX(vi), uv.getY(vi));
      else uvs.push(0, 0);
    };
    if (idx) {
      for (let i = 0; i < idx.count; i++) pushVert(idx.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) pushVert(i);
    }
    g.dispose();
  };
  append(a);
  append(b);
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  const uvAttr = new THREE.Float32BufferAttribute(uvs, 2);
  out.setAttribute("uv", uvAttr);
  out.setAttribute("uv2", uvAttr.clone());
  return out;
}

function centroid(pts: THREE.Vector3[]): THREE.Vector3 {
  const c = new THREE.Vector3();
  for (const p of pts) c.add(p);
  return c.multiplyScalar(1 / Math.max(pts.length, 1));
}

function ringCentroid(ring: THREE.Vector3[]): THREE.Vector3 {
  const c = new THREE.Vector3();
  for (const p of ring) c.add(p);
  return c.multiplyScalar(1 / Math.max(ring.length, 1));
}

function sectionBasis(ring: THREE.Vector3[]): {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
} {
  const center = ringCentroid(ring);
  let normal = new THREE.Vector3();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!.clone().sub(center);
    const b = ring[(i + 1) % ring.length]!.clone().sub(center);
    normal.add(new THREE.Vector3().crossVectors(a, b));
  }
  if (normal.lengthSq() < 1e-12) normal.set(0, 0, 1);
  else normal.normalize();

  let u = new THREE.Vector3(1, 0, 0);
  if (Math.abs(normal.dot(u)) > 0.9) u.set(0, 1, 0);
  u.addScaledVector(normal, -u.dot(normal)).normalize();
  const v = new THREE.Vector3().crossVectors(normal, u).normalize();
  return { center, normal, u, v };
}

/** Ensure ring is CCW when viewed along −normal (u×v frame). */
function ensureCcw(
  ring: THREE.Vector3[],
  u: THREE.Vector3,
  v: THREE.Vector3,
  edgeGroups?: number[]
): THREE.Vector3[] {
  const c = ringCentroid(ring);
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!.clone().sub(c);
    const b = ring[(i + 1) % ring.length]!.clone().sub(c);
    area += a.dot(u) * b.dot(v) - a.dot(v) * b.dot(u);
  }
  if (area >= 0) return ring;
  if (edgeGroups && edgeGroups.length === ring.length) edgeGroups.reverse();
  return ring.slice().reverse();
}

/**
 * Densify a ring by splitting line edges into `perEdge` equal segments.
 * Original vertices (corners) are kept exactly — no polar chamfering.
 *
 * Curve runs (`edgeGroups > 0`) are **not** chord-subdivided: they are already
 * sampled, and mid-chord points would get flat face normals (same edgeT on
 * both sides), breaking smooth shading between arc samples. Line edges still
 * densify so rect→circle morph panels shade smoothly.
 *
 * With `softLineEdges`, each original line edge (`0`) gets its own positive
 * run id so densified samples on one face shade smoothly while corners between
 * different segs stay hard.
 */
function densifyRing(
  ring: THREE.Vector3[],
  perEdge: number,
  edgeGroups?: number[],
  softLineEdges = false
): { points: THREE.Vector3[]; edgeGroups: number[] } {
  const lineDiv = Math.max(1, perEdge);
  const out: THREE.Vector3[] = [];
  const groups: number[] = [];
  const n = ring.length;
  let maxCurve = 0;
  if (softLineEdges && edgeGroups) {
    for (const g of edgeGroups) if (g > maxCurve) maxCurve = g;
  }
  let nextLineRun = maxCurve;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const raw = edgeGroups?.[i] ?? 0;
    let g = raw;
    if (softLineEdges) {
      // Unique soft run per original line edge; keep shared curve-run ids.
      g = raw > 0 ? raw : ++nextLineRun;
    }
    // Arc/circle/curve samples: keep one edge per sample (smooth vertex normals).
    const div = raw > 0 ? 1 : lineDiv;
    for (let k = 0; k < div; k++) {
      out.push(new THREE.Vector3().lerpVectors(a, b, k / div));
      groups.push(g);
    }
  }
  return { points: out, edgeGroups: groups };
}

/**
 * Best cyclic start index so `target[(i+rot)%n]` lines up with `driver[i]`.
 * Angles are taken in each ring's own plane (not a shared UV) so reoriented
 * sections (elbow loft) still match by profile parameter.
 */
function bestRingRotation(
  driver: THREE.Vector3[],
  target: THREE.Vector3[]
): number {
  const n = driver.length;
  if (target.length !== n || n === 0) return 0;
  const bd = sectionBasis(driver);
  const bt = sectionBasis(target);
  const cd = ringCentroid(driver);
  const ct = ringCentroid(target);
  const angD = driver.map((p) => polarAngle(p, cd, bd.u, bd.v));
  const angT = target.map((p) => polarAngle(p, ct, bt.u, bt.v));
  let bestRot = 0;
  let bestScore = Infinity;
  for (let rot = 0; rot < n; rot++) {
    let score = 0;
    for (let i = 0; i < n; i++) {
      let d = angD[i]! - angT[(i + rot) % n]!;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      score += d * d;
    }
    if (score < bestScore) {
      bestScore = score;
      bestRot = rot;
    }
  }
  return bestRot;
}

/**
 * Same vertex count: densify `target` edge-by-edge in lockstep with `driver`
 * so corners map to corners (fixes twisted rect↔rect loft from polar matching).
 * Subdivision per edge matches `densifyRing` (curve runs → 1, lines → `perEdge`).
 */
function densifyRingMatchedToDriver(
  driver: THREE.Vector3[],
  target: THREE.Vector3[],
  perEdge: number,
  driverEdgeGroups?: number[]
): THREE.Vector3[] {
  const n = driver.length;
  const rot = bestRingRotation(driver, target);
  const lineDiv = Math.max(1, perEdge);
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const b0 = target[(i + rot) % n]!;
    const b1 = target[(i + rot + 1) % n]!;
    const raw = driverEdgeGroups?.[i] ?? 0;
    const div = raw > 0 ? 1 : lineDiv;
    for (let k = 0; k < div; k++) {
      out.push(new THREE.Vector3().lerpVectors(b0, b1, k / div));
    }
  }
  return out;
}

/** Ray from `origin` in direction (cosθ·u + sinθ·v) → first hit on ring. */
function hitRingAtAngle(
  ring: THREE.Vector3[],
  origin: THREE.Vector3,
  u: THREE.Vector3,
  v: THREE.Vector3,
  theta: number
): THREE.Vector3 {
  const dx = Math.cos(theta);
  const dy = Math.sin(theta);
  let hit: THREE.Vector3 | null = null;
  let bestS = Infinity;
  const n = ring.length;

  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const ax = a.clone().sub(origin).dot(u);
    const ay = a.clone().sub(origin).dot(v);
    const bx = b.clone().sub(origin).dot(u);
    const by = b.clone().sub(origin).dot(v);
    const ex = bx - ax;
    const ey = by - ay;
    const det = ex * dy - ey * dx;
    if (Math.abs(det) < 1e-14) continue;
    const s = (ex * ay - ey * ax) / det;
    const t = (dx * ay - dy * ax) / det;
    if (t < -1e-8 || t > 1 + 1e-8 || s <= 1e-8) continue;
    if (s < bestS) {
      bestS = s;
      hit = new THREE.Vector3().lerpVectors(
        a,
        b,
        THREE.MathUtils.clamp(t, 0, 1)
      );
    }
  }
  if (hit) return hit;

  const dir = new THREE.Vector3()
    .addScaledVector(u, dx)
    .addScaledVector(v, dy);
  let best = ring[0]!;
  let bestDot = -Infinity;
  for (const p of ring) {
    const d = p.clone().sub(origin).dot(dir);
    if (d > bestDot) {
      bestDot = d;
      best = p;
    }
  }
  return best.clone();
}

function polarAngle(
  p: THREE.Vector3,
  origin: THREE.Vector3,
  u: THREE.Vector3,
  v: THREE.Vector3
): number {
  const d = p.clone().sub(origin);
  return Math.atan2(d.dot(v), d.dot(u));
}

/**
 * Standalone `<s3dx:section>` → zero-thickness planar face(s)
 * (outer + holes via fill-rule). Params are the section map (`shapes`, …).
 * Open shapes are not included — use `buildSectionOpenCurveGeometries`.
 */
export function buildSectionFaceGeometry(
  sectionVal: Value | undefined
): THREE.BufferGeometry | null {
  const profiles = sectionToProfiles3D(sectionVal, undefined, {
    circleSegs: 48,
    forceClosed: true,
    identityFrame: true,
  }).filter((prof) => prof.outer.points.length >= 3);
  if (profiles.length === 0) return null;

  let merged: THREE.BufferGeometry | null = null;
  for (const prof of profiles) {
    const holes = prof.holes
      .map((h) => h.points)
      .filter((pts) => pts.length >= 3);
    const n = new THREE.Vector3(0, 0, 1);
    const mesh = new FlatMeshBuilder();
    pushTriangulatedCap(
      (a, b, c) => mesh.pushTri(a, b, c),
      prof.outer.points,
      n,
      false,
      holes
    );
    // Back face for two-sided appearance under single-sided materials.
    pushTriangulatedCap(
      (a, b, c) => mesh.pushTri(a, b, c),
      prof.outer.points,
      n.clone().negate(),
      false,
      holes
    );
    const part = mesh.toGeometry();
    if (!part) continue;
    merged = merged ? mergeGeometriesKeepNormals(merged, part) : part;
  }
  return merged;
}

/** Line geometries for open SVG shapes in a section (identity XY + section xf). */
export function buildSectionOpenCurveGeometries(
  sectionVal: Value | undefined
): THREE.BufferGeometry[] {
  return sectionOpenCurveGeometries(
    sectionToOpenCurves3D(sectionVal, undefined, {
      circleSegs: 48,
      identityFrame: true,
    })
  );
}

/** Line geometries for open shapes in revolve body space. */
export function buildRevolveSectionOpenCurveGeometries(
  sectionVal: Value | undefined
): THREE.BufferGeometry[] {
  return sectionOpenCurveGeometries(
    sectionToRevolveOpenCurves3D(sectionVal, { circleSegs: 48 })
  );
}

function sectionOpenCurveGeometries(
  curves: ReturnType<typeof sectionToOpenCurves3D>
): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (const curve of curves) {
    if (curve.points.length < 2) continue;
    const geom = new THREE.BufferGeometry().setFromPoints(curve.points);
    out.push(geom);
  }
  return out;
}

/** Extrude closed section(s) along dir × length (each profile = island; path holes preserved). */
export function buildExtrudeGeometry(
  sectionVal: Value | undefined,
  dirVal: Value | undefined,
  length: number
): THREE.BufferGeometry | null {
  const profiles = sectionToProfiles3D(sectionVal, undefined, {
    circleSegs: 32,
    forceClosed: true,
    identityFrame: true,
  }).filter(
    (prof) =>
      prof.outer.points.length >= 3 &&
      prof.outer.points.every(
        (p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
      )
  );
  if (profiles.length === 0) return null;

  let dir = new THREE.Vector3(0, 0, 1);
  if (
    (Array.isArray(dirVal) || ArrayBuffer.isView(dirVal)) &&
    (dirVal as ArrayLike<number>).length >= 3
  ) {
    const a = dirVal as ArrayLike<number>;
    dir.set(Number(a[0]), Number(a[1]), Number(a[2]));
  }
  if (dir.lengthSq() < 1e-12) dir.set(0, 0, 1);
  else dir.normalize();

  // Spec §3.2.2: length-class attrs must be positive (do not clamp 0 → ε).
  if (!(length > 0) || !Number.isFinite(length)) return null;
  const h = length;
  let merged: THREE.BufferGeometry | null = null;
  for (const prof of profiles) {
    const part = extrudeOneProfile(prof, dir, h);
    if (!part) continue;
    merged = merged ? mergeGeometriesKeepNormals(merged, part) : part;
  }
  return merged;
}

function extrudeOneProfile(
  prof: SectionProfile3D,
  dir: THREE.Vector3,
  h: number
): THREE.BufferGeometry | null {
  const ring = prof.outer.points;
  const groups = prof.outer.edgeGroups;
  const holes = prof.holes.filter((hh) => hh.points.length >= 3);
  const holeRings = holes.map((hh) => hh.points);
  const top = ring.map((p) => p.clone().addScaledVector(dir, h));
  const holeTops = holeRings.map((hr) =>
    hr.map((p) => p.clone().addScaledVector(dir, h))
  );

  const caps = new FlatMeshBuilder();
  pushTriangulatedCap(
    (a, b, c) => caps.pushTri(a, b, c),
    ring,
    dir.clone().negate(),
    false,
    holeRings
  );
  pushTriangulatedCap(
    (a, b, c) => caps.pushTri(a, b, c),
    top,
    dir,
    false,
    holeTops
  );

  let merged: THREE.BufferGeometry | null = extrudeSideWalls(ring, groups, dir, h);
  const capGeom = caps.toGeometry();
  if (capGeom) {
    merged = merged ? mergeGeometriesKeepNormals(merged, capGeom) : capGeom;
  }
  for (const hole of holes) {
    const holeSide = extrudeSideWalls(hole.points, hole.edgeGroups, dir, h, true);
    if (holeSide) {
      merged = merged ? mergeGeometriesKeepNormals(merged, holeSide) : holeSide;
    }
  }
  return merged;
}

/** Side walls for one ring; `flip` reverses winding/normals for inner hole walls. */
function extrudeSideWalls(
  ring: THREE.Vector3[],
  groups: number[] | undefined,
  dir: THREE.Vector3,
  h: number,
  flip = false
): THREE.BufferGeometry | null {
  if (ring.length < 3) return null;
  const top = ring.map((p) => p.clone().addScaledVector(dir, h));
  const m = ring.length;

  const edgeN: THREE.Vector3[] = [];
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const e = new THREE.Vector3().subVectors(ring[j]!, ring[i]!);
    const n = new THREE.Vector3().crossVectors(e, dir);
    if (n.lengthSq() < 1e-16) n.copy(e).cross(new THREE.Vector3(0, 0, 1));
    if (n.lengthSq() < 1e-16) n.set(1, 0, 0);
    else n.normalize();
    if (flip) n.negate();
    edgeN.push(n);
  }

  const vertexSideNormal = (j: number, edge: number): THREE.Vector3 => {
    const hard = edgeN[edge]!;
    const ePrev = (j - 1 + m) % m;
    const eNext = j % m;
    if (!edgesShareSmoothGroup(groups, ePrev, eNext)) return hard.clone();
    const n = edgeN[ePrev]!.clone().add(edgeN[eNext]!);
    if (n.lengthSq() < 1e-16) return hard.clone();
    return n.normalize();
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let base = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const n0 = vertexSideNormal(i, i);
    const n1 = vertexSideNormal(j, i);
    const p0 = ring[i]!;
    const p1 = ring[j]!;
    const p2 = top[j]!;
    const p3 = top[i]!;
    const u0 = i / m;
    const u1 = (i + 1) / m;
    if (flip) {
      positions.push(
        p0.x, p0.y, p0.z,
        p3.x, p3.y, p3.z,
        p2.x, p2.y, p2.z,
        p1.x, p1.y, p1.z
      );
      normals.push(
        n0.x, n0.y, n0.z,
        n0.x, n0.y, n0.z,
        n1.x, n1.y, n1.z,
        n1.x, n1.y, n1.z
      );
    } else {
      positions.push(
        p0.x, p0.y, p0.z,
        p1.x, p1.y, p1.z,
        p2.x, p2.y, p2.z,
        p3.x, p3.y, p3.z
      );
      normals.push(
        n0.x, n0.y, n0.z,
        n1.x, n1.y, n1.z,
        n1.x, n1.y, n1.z,
        n0.x, n0.y, n0.z
      );
    }
    uvs.push(u0, 0, u1, 0, u1, 1, u0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }

  const side = new THREE.BufferGeometry();
  side.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  side.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  const uvAttr = new THREE.Float32BufferAttribute(uvs, 2);
  side.setAttribute("uv", uvAttr);
  side.setAttribute("uv2", uvAttr.clone());
  side.setIndex(indices);
  return side;
}

/** Loft blend law: same set as animation `calcMode` (§3.2 / §10.1). */
function applyLoftBlend(t: number, blend: string): number {
  return calcModeWeight(blend, t);
}

function asSectionMap(v: Value | undefined): Record<string, Value> | null {
  if (v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v)) {
    return v as Record<string, Value>;
  }
  return null;
}

/** Section-frame origin from `s3dx:transform` translation (identity → 0). */
function sectionOriginFromValue(sectionVal: Value | undefined): THREE.Vector3 {
  const map = asSectionMap(sectionVal);
  if (!map) return new THREE.Vector3();
  const xf = map.transform;
  let m: ArrayLike<number> | null = null;
  if (Array.isArray(xf) && xf.length >= 12) {
    m = xf as number[];
  } else {
    const xfMap = asSectionMap(xf as Value | undefined);
    if (xfMap && Array.isArray(xfMap.m) && (xfMap.m as number[]).length >= 12) {
      m = xfMap.m as number[];
    }
  }
  if (!m) return new THREE.Vector3();
  return new THREE.Vector3(Number(m[9]), Number(m[10]), Number(m[11]));
}

/** Arc-length table for a polyline (cumulative lengths; last = total). */
function polylineArcTable(pts: THREE.Vector3[]): number[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1]! + pts[i - 1]!.distanceTo(pts[i]!));
  }
  return cum;
}

/** Closest point on polyline → arc-length parameter in [0, total]. */
function projectOntoPolyline(
  pts: THREE.Vector3[],
  cum: number[],
  p: THREE.Vector3
): number {
  let bestDist = Infinity;
  let bestS = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const ab = b.clone().sub(a);
    const lenSq = ab.lengthSq();
    let t = 0;
    if (lenSq > 1e-20) {
      t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / lenSq, 0, 1);
    }
    const q = a.clone().addScaledVector(ab, t);
    const d = q.distanceToSquared(p);
    if (d < bestDist) {
      bestDist = d;
      bestS = cum[i]! + Math.sqrt(lenSq) * t;
    }
  }
  return bestS;
}

/** Sample polyline at arc-length s (clamped). */
function samplePolylineAtArc(
  pts: THREE.Vector3[],
  cum: number[],
  s: number
): THREE.Vector3 {
  const total = cum[cum.length - 1] ?? 0;
  if (total < 1e-12) return pts[0]!.clone();
  const target = THREE.MathUtils.clamp(s, 0, total);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = cum[i]!;
    const b = cum[i + 1]!;
    if (target <= b || i === pts.length - 2) {
      const span = b - a;
      const t = span > 1e-12 ? (target - a) / span : 0;
      return new THREE.Vector3().lerpVectors(pts[i]!, pts[i + 1]!, t);
    }
  }
  return pts[pts.length - 1]!.clone();
}

/**
 * Tangent at a polyline vertex. Interior points use the in/out bisector —
 * the same frame tangent sweep uses on a round path — so a circular arc's
 * vertex tangent matches the curve instead of either adjacent chord.
 */
function polylineVertexTangent(pts: THREE.Vector3[], i: number): THREE.Vector3 {
  const last = pts.length - 1;
  if (pts.length < 2) return new THREE.Vector3(1, 0, 0);
  if (i <= 0) {
    const seg = pts[1]!.clone().sub(pts[0]!);
    return seg.lengthSq() > 1e-20 ? seg.normalize() : new THREE.Vector3(1, 0, 0);
  }
  if (i >= last) {
    const seg = pts[last]!.clone().sub(pts[last - 1]!);
    return seg.lengthSq() > 1e-20 ? seg.normalize() : new THREE.Vector3(1, 0, 0);
  }
  const tin = pts[i]!.clone().sub(pts[i - 1]!);
  const tout = pts[i + 1]!.clone().sub(pts[i]!);
  if (tin.lengthSq() > 1e-20) tin.normalize();
  if (tout.lengthSq() > 1e-20) tout.normalize();
  const sum = tin.add(tout);
  if (sum.lengthSq() > 1e-12) return sum.normalize();
  return tout.lengthSq() > 1e-20 ? tout : new THREE.Vector3(1, 0, 0);
}

/**
 * cos(35°). A bisector farther than 35° off the chord is a sharp miter:
 * sweeping it along the whole edge would tilt a long straight leg.
 * 35° sits between a coarse arc (half-step ≲ 22°) and a 90° corner (45°).
 */
const FRAME_TANGENT_SHARP_DOT = Math.cos((35 * Math.PI) / 180);

/**
 * Section-frame tangent at arc-length `s` — used for both the skin position
 * and the vertex normal.
 *
 * Gentle chords lerp the endpoint bisectors so the ring turns *inside* the
 * chord. A raw chord tangent is constant on the chord; painting a rotating
 * normal onto that frozen plane makes normal azimuth step evenly while the
 * vertices' angles do not, so dN/ds pulses and the specular bands.
 *
 * Sharp miters keep the chord tangent (exact interior vertex still uses the
 * bisector, same as sweep).
 */
function polylineFrameTangentAt(
  pts: THREE.Vector3[],
  cum: number[],
  s: number
): THREE.Vector3 {
  const total = cum[cum.length - 1] ?? 0;
  if (pts.length < 2 || total < 1e-12) return new THREE.Vector3(1, 0, 0);
  const target = THREE.MathUtils.clamp(s, 0, total);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = cum[i]!;
    const b = cum[i + 1]!;
    if (target <= b + 1e-9 || i === pts.length - 2) {
      const ta = polylineVertexTangent(pts, i);
      const tb = polylineVertexTangent(pts, i + 1);
      const seg = pts[i + 1]!.clone().sub(pts[i]!);
      const chord =
        seg.lengthSq() > 1e-20 ? seg.normalize() : new THREE.Vector3(1, 0, 0);
      const gentle =
        chord.dot(ta) >= FRAME_TANGENT_SHARP_DOT &&
        chord.dot(tb) >= FRAME_TANGENT_SHARP_DOT;
      if (!gentle) {
        if (i > 0 && Math.abs(target - a) < 1e-7) return ta;
        return chord;
      }
      const span = b - a;
      const t =
        span > 1e-12 ? THREE.MathUtils.clamp((target - a) / span, 0, 1) : 0;
      const mixed = ta.lerp(tb, t);
      return mixed.lengthSq() > 1e-12 ? mixed.normalize() : tb;
    }
  }
  return polylineVertexTangent(pts, pts.length - 1);
}

function projectPerpToTangent(
  v: THREE.Vector3,
  t: THREE.Vector3
): THREE.Vector3 | null {
  const p = v.clone().addScaledVector(t, -v.dot(t));
  return p.lengthSq() > 1e-12 ? p.normalize() : null;
}

/** Rotate `v` by the same rotation that takes unit `from` → unit `to`. */
function rotateAlignVec(
  v: THREE.Vector3,
  from: THREE.Vector3,
  to: THREE.Vector3
): THREE.Vector3 {
  const f = from.clone().normalize();
  const t = to.clone().normalize();
  const dot = THREE.MathUtils.clamp(f.dot(t), -1, 1);
  if (dot > 1 - 1e-8) return v.clone();
  if (dot < -1 + 1e-8) {
    let axis = new THREE.Vector3(0, 1, 0).cross(f);
    if (axis.lengthSq() < 1e-12) axis = new THREE.Vector3(1, 0, 0).cross(f);
    axis.normalize();
    return v.clone().applyAxisAngle(axis, Math.PI);
  }
  const axis = new THREE.Vector3().crossVectors(f, t).normalize();
  return v.clone().applyAxisAngle(axis, Math.acos(dot));
}

function loftFallbackNormal(t: THREE.Vector3): THREE.Vector3 {
  let n = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), t);
  if (n.lengthSq() < 1e-12) {
    n = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), t);
  }
  return n.lengthSq() > 1e-12 ? n.normalize() : new THREE.Vector3(0, 1, 0);
}

/**
 * Parallel-transport profile axes along the guide (sweep Follow Path).
 * Keeps the loft face ⊥ path through polyline kinks — slerp of end poses cannot.
 */
function transportGuideAxes(
  pathPts: THREE.Vector3[],
  cum: number[],
  s: number,
  prevT: THREE.Vector3 | null,
  prevN: THREE.Vector3 | null,
  prevB: THREE.Vector3 | null,
  seedN: THREE.Vector3 | null
): { t: THREE.Vector3; n: THREE.Vector3; b: THREE.Vector3 } {
  const t = polylineFrameTangentAt(pathPts, cum, s);
  let n: THREE.Vector3;
  if (prevN && prevT) {
    n = rotateAlignVec(prevN, prevT, t);
  } else if (seedN) {
    n = projectPerpToTangent(seedN, t) ?? loftFallbackNormal(t);
  } else {
    n = loftFallbackNormal(t);
  }
  let b = new THREE.Vector3().crossVectors(t, n);
  if (b.lengthSq() < 1e-12) {
    n = loftFallbackNormal(t);
    b = new THREE.Vector3().crossVectors(t, n);
  }
  b.normalize();
  n = new THREE.Vector3().crossVectors(b, t).normalize();
  if (prevB && b.dot(prevB) < 0) {
    b.negate();
    n.negate();
  }
  return { t, n, b };
}

/**
 * Guide centerline between section origins: sample path subspan, then snap ends.
 * C(t) = Q(t) + (1-t)(O0-Q0) + t(O1-Q1). Returns null if projection order fails.
 */
function guideCenterAt(
  pathPts: THREE.Vector3[],
  cum: number[],
  o0: THREE.Vector3,
  o1: THREE.Vector3,
  t: number
): THREE.Vector3 | null {
  const s0 = projectOntoPolyline(pathPts, cum, o0);
  const s1 = projectOntoPolyline(pathPts, cum, o1);
  if (!(s1 > s0 + 1e-9)) return null;
  const s = s0 + (s1 - s0) * t;
  const q = samplePolylineAtArc(pathPts, cum, s);
  const q0 = samplePolylineAtArc(pathPts, cum, s0);
  const q1 = samplePolylineAtArc(pathPts, cum, s1);
  return q
    .addScaledVector(o0.clone().sub(q0), 1 - t)
    .addScaledVector(o1.clone().sub(q1), t);
}

/**
 * Loft / thru-sections between ≥2 sections (each carries its own pose).
 *
 * Shape: fewest-vertex ring is the driver (keeps true corners via edge densify).
 * Same vertex count (e.g. rect↔rect): match edge-by-edge so corners stay
 * aligned — polar rays twist when aspect ratios differ. Different counts
 * (e.g. rect↔circle): match by polar angle.
 *
 * Lighting: without a guide, normals follow the morphing skin (∂profile × ∂loft).
 * With a guide, each ring's frame (position and vertex normal) uses the same
 * tangent: bisectors lerped along a gentle chord, so the section turns with
 * the curve. Normals-only alignment left the ring locked to the chord, and
 * the specular slope pulsed inside every path sample.
 * Around the profile: line segs densify as soft runs (rect→circle panels smooth);
 * curve runs keep sample density so arc/circle vertex normals stay continuous.
 * Joins between segs / arc↔line stay hard. The closing ring uses that same
 * path frame (not the raw section plane). Caps are flat on the terminal
 * rings — ±path tangent, a hard edge against the side.
 * Intermediate sections densify along the loft so non-planar quads don't facet.
 * `blend` only remaps shape morph weight (趋近律) — it does not change normals.
 */
export function buildLoftGeometry(
  sectionsVal: Value | undefined,
  solidRaw: Value | undefined,
  blendRaw: Value | undefined,
  pathVal?: Value | undefined
): THREE.BufferGeometry | null {
  if (!Array.isArray(sectionsVal) || sectionsVal.length < 2) return null;
  const solid = solidRaw === false || solidRaw === "false" ? false : true;
  const blend =
    typeof blendRaw === "string" ? blendRaw.toLowerCase() : "linear";

  // Dense arcs (inner elbow ridges came from ~8 chords on a 90° arc).
  // Polyline-only guides get round fillets; segment paths (line+arc) stay as authored.
  const guideRaw = pathToPoints(pathVal, { arcSegs: 96 });
  const pathMap =
    pathVal && typeof pathVal === "object" && !Array.isArray(pathVal)
      ? (pathVal as Record<string, unknown>)
      : null;
  const isPolylineGuide =
    !!pathMap &&
    pathMap.points != null &&
    !(Array.isArray(pathMap.segments) && (pathMap.segments as unknown[]).length > 0);
  let guidePts = guideRaw;
  if (isPolylineGuide && guideRaw.length >= 3) {
    let minEdge = Infinity;
    for (let i = 0; i < guideRaw.length - 1; i++) {
      minEdge = Math.min(minEdge, guideRaw[i]!.distanceTo(guideRaw[i + 1]!));
    }
    const fillet = Number.isFinite(minEdge) ? Math.max(minEdge * 0.4, 1e-6) : undefined;
    guidePts = applyPathCorners(guideRaw, "round", fillet);
  }
  const guideCum = guidePts.length >= 2 ? polylineArcTable(guidePts) : null;
  const useGuide = !!(guideCum && (guideCum[guideCum.length - 1] ?? 0) > 1e-9);

  // Each section → profiles (outer + holes). Match profile index across
  // sections; within a profile loft outer and each hole as separate rails.
  const perSection: SectionProfile3D[][] = [];
  const sectionOrigins: THREE.Vector3[] = [];
  for (const p of sectionsVal) {
    const profiles = sectionToProfiles3D(p as Value, undefined, {
      circleSegs: 96,
      forceClosed: true,
      identityFrame: true,
    }).filter((prof) => prof.outer.points.length >= 3);
    if (profiles.length === 0) return null;
    perSection.push(profiles);
    sectionOrigins.push(sectionOriginFromValue(p as Value));
  }
  const shapeCount = Math.max(...perSection.map((s) => s.length));
  const shapeMin = Math.min(...perSection.map((s) => s.length));
  if (shapeMin !== shapeCount) {
    console.warn(
      `[svg3dx-viewer] loft sections have unequal profile counts (${shapeMin}–${shapeCount}); padding with the last profile per section`
    );
  }
  let loftMerged: THREE.BufferGeometry | null = null;
  for (let shapeIdx = 0; shapeIdx < shapeCount; shapeIdx++) {
    const chain: SectionProfile3D[] = [];
    for (const shapes of perSection) {
      chain.push(shapes[Math.min(shapeIdx, shapes.length - 1)]!);
    }
    const outers = chain.map((p) => p.outer);
    const part = buildLoftGeometryFromRings(
      outers,
      sectionOrigins,
      guidePts,
      guideCum,
      useGuide,
      false,
      blend
    );
    if (part) {
      loftMerged = loftMerged
        ? mergeGeometriesKeepNormals(loftMerged, part)
        : part;
    }

    const holeCount = Math.max(...chain.map((p) => p.holes.length));
    const holeMin = Math.min(...chain.map((p) => p.holes.length));
    if (holeMin !== holeCount && holeCount > 0) {
      console.warn(
        `[svg3dx-viewer] loft profile ${shapeIdx}: unequal hole counts (${holeMin}–${holeCount}); padding/truncating`
      );
    }
    for (let hi = 0; hi < holeCount; hi++) {
      const holeChain: SectionPolyline3D[] = [];
      for (const prof of chain) {
        if (prof.holes.length === 0) continue;
        holeChain.push(prof.holes[Math.min(hi, prof.holes.length - 1)]!);
      }
      if (holeChain.length < 2) continue;
      const holePart = buildLoftGeometryFromRings(
        holeChain,
        sectionOrigins,
        guidePts,
        guideCum,
        useGuide,
        false,
        blend
      );
      if (holePart) {
        loftMerged = loftMerged
          ? mergeGeometriesKeepNormals(loftMerged, holePart)
          : holePart;
      }
    }

    if (solid) {
      const first = chain[0]!;
      const last = chain[chain.length - 1]!;
      const caps = new FlatMeshBuilder();
      const n0 = sectionBasis(first.outer.points).normal.clone().negate();
      const n1 = sectionBasis(last.outer.points).normal.clone();
      pushTriangulatedCap(
        (a, b, c) => caps.pushTri(a, b, c),
        first.outer.points,
        n0,
        false,
        first.holes.map((h) => h.points)
      );
      pushTriangulatedCap(
        (a, b, c) => caps.pushTri(a, b, c),
        last.outer.points,
        n1,
        false,
        last.holes.map((h) => h.points)
      );
      const capGeom = caps.toGeometry();
      if (capGeom) {
        loftMerged = loftMerged
          ? mergeGeometriesKeepNormals(loftMerged, capGeom)
          : capGeom;
      }
    }
  }
  return loftMerged;
}

/** Skin one matched ring chain (one island across loft sections). */
function buildLoftGeometryFromRings(
  rawPolys: SectionPolyline3D[],
  sectionOrigins: THREE.Vector3[],
  guidePts: THREE.Vector3[],
  guideCum: number[] | null,
  useGuide: boolean,
  solid: boolean,
  blend: string
): THREE.BufferGeometry | null {
  // CCW / ring rotation use each section's own plane — projecting a tilted
  // ring onto the first section UV collapses it (elbow loft mid-pinch).
  const oriented: THREE.Vector3[][] = [];
  const orientedGroups: number[][] = [];
  for (const poly of rawPolys) {
    const own = sectionBasis(poly.points);
    const groups = poly.edgeGroups.slice();
    oriented.push(ensureCcw(poly.points, own.u, own.v, groups));
    orientedGroups.push(groups);
  }

  let driverIdx = 0;
  for (let i = 1; i < oriented.length; i++) {
    if (oriented[i]!.length < oriented[driverIdx]!.length) driverIdx = i;
  }
  const driver = oriented[driverIdx]!;
  const driverGroups = orientedGroups[driverIdx]!;
  const driverBasis = sectionBasis(driver);
  const nEdges = driver.length;
  const perEdge = Math.max(16, Math.ceil(96 / Math.max(nEdges, 1)));
  // softLineEdges: one smooth run per original line seg so densified panels
  // (rect→circle morph) aren't faceted; corners between segs stay hard.
  // Curve runs stay at sample density (no chord densify → no flat mid normals).
  const dense = densifyRing(driver, perEdge, driverGroups, true);
  const driverDense = dense.points;
  const groups = dense.edgeGroups;
  const count = driverDense.length;
  const driverCenter = ringCentroid(driver);

  const angles = driverDense.map((p) =>
    polarAngle(p, driverCenter, driverBasis.u, driverBasis.v)
  );
  for (let i = 1; i < angles.length; i++) {
    while (angles[i]! - angles[i - 1]! > Math.PI) angles[i]! -= Math.PI * 2;
    while (angles[i]! - angles[i - 1]! < -Math.PI) angles[i]! += Math.PI * 2;
  }

  const rings: THREE.Vector3[][] = oriented.map((r, idx) => {
    if (idx === driverIdx) return driverDense;
    // Same topology: edge-param match (corner→corner). Else polar (天圆地方)
    // in the *target* plane — driver UV collapses reoriented / non-coplanar rings.
    if (r.length === driver.length) {
      return densifyRingMatchedToDriver(driver, r, perEdge, driverGroups);
    }
    const c = ringCentroid(r);
    const tb = sectionBasis(r);
    return angles.map((theta) => hitRingAtAngle(r, c, tb.u, tb.v, theta));
  });

  const S = rings.length;
  // No guide: travel between ring centroids. With guide: travel between
  // section-frame origins along the path.
  const centers = useGuide
    ? sectionOrigins.map((o, i) =>
        o.lengthSq() > 1e-20 ? o.clone() : ringCentroid(rings[i]!)
      )
    : rings.map((r) => ringCentroid(r));
  // No path: UV in section plane + pose slerp.
  // With path: UV in Follow Path frames + Kabsch-align end UV (no residual
  // frame roll — that spun generators into a visible spiral / “twist”).
  const bases = rings.map((r) => sectionBasis(r));
  const sectionFrames: { n: THREE.Vector3; b: THREE.Vector3 }[] = [];
  if (useGuide && guidePts && guideCum) {
    let prevT: THREE.Vector3 | null = null;
    let prevN: THREE.Vector3 | null = null;
    let prevB: THREE.Vector3 | null = null;
    const seedN = bases[0]!.u.clone();
    for (let i = 0; i < S; i++) {
      const si = projectOntoPolyline(guidePts, guideCum, centers[i]!);
      const fr = transportGuideAxes(
        guidePts,
        guideCum,
        si,
        prevT,
        prevN,
        prevB,
        i === 0 ? seedN : null
      );
      sectionFrames.push({ n: fr.n.clone(), b: fr.b.clone() });
      prevT = fr.t;
      prevN = fr.n;
      prevB = fr.b;
    }
  }
  const uvs: { u: number; v: number }[][] = rings.map((r, ri) => {
    const c = centers[ri]!;
    if (useGuide && sectionFrames[ri]) {
      const fr = sectionFrames[ri]!;
      return r.map((p) => {
        const d = p.clone().sub(c);
        return { u: d.dot(fr.n), v: d.dot(fr.b) };
      });
    }
    const b = bases[ri]!;
    return r.map((p) => {
      const d = p.clone().sub(c);
      return { u: d.dot(b.u), v: d.dot(b.v) };
    });
  });
  // Cyclic-shift (and optional reverse) end UV onto the start — keeps vertices
  // on the authored ring so the final world-row join doesn’t shear/twist.
  if (useGuide) {
    for (let s = 0; s < S - 1; s++) {
      const a = uvs[s]!;
      const b = uvs[s + 1]!;
      let bestOff = 0;
      let bestRev = false;
      let bestScore = -Infinity;
      for (const rev of [false, true]) {
        for (let off = 0; off < count; off++) {
          let score = 0;
          for (let i = 0; i < count; i++) {
            const j = rev
              ? (count - 1 - ((i + off) % count) + count) % count
              : (i + off) % count;
            score += a[i]!.u * b[j]!.u + a[i]!.v * b[j]!.v;
          }
          if (score > bestScore) {
            bestScore = score;
            bestOff = off;
            bestRev = rev;
          }
        }
      }
      if (bestOff === 0 && !bestRev) continue;
      const reorder = <T,>(arr: T[]): T[] => {
        const out: T[] = new Array(count);
        for (let i = 0; i < count; i++) {
          const j = bestRev
            ? (count - 1 - ((i + bestOff) % count) + count) % count
            : (i + bestOff) % count;
          out[i] = arr[j]!;
        }
        return out;
      };
      uvs[s + 1] = reorder(b);
      rings[s + 1] = reorder(rings[s + 1]!);
    }
  }
  const quats = bases.map((b) => {
    const m = new THREE.Matrix4().makeBasis(b.u, b.v, b.normal);
    return new THREE.Quaternion().setFromRotationMatrix(m);
  });

  const guideLen =
    useGuide && guideCum ? (guideCum[guideCum.length - 1] ?? 0) : 0;
  const loftDiv = useGuide
    ? Math.max(48, Math.ceil(guideLen / 6))
    : Math.max(16, Math.ceil(64 / Math.max(S - 1, 1)));
  const skin: THREE.Vector3[][] = [];
  // Path rows: same frame builds the ring and the vertex normals.
  const guideShade: ({
    x: THREE.Vector3;
    y: THREE.Vector3;
    t: THREE.Vector3;
    c: THREE.Vector3;
    uv: { u: number; v: number }[];
  } | null)[] = [];
  const xAxis = new THREE.Vector3();
  const yAxis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  for (let s = 0; s < S - 1; s++) {
    const q0 = quats[s]!;
    const q1 = quats[s + 1]!.clone();
    if (q0.dot(q1) < 0) q1.set(-q1.x, -q1.y, -q1.z, -q1.w);
    let prevT: THREE.Vector3 | null = null;
    let prevN: THREE.Vector3 | null = null;
    let prevB: THREE.Vector3 | null = null;
    const s0 =
      useGuide && guidePts && guideCum
        ? projectOntoPolyline(guidePts, guideCum, centers[s]!)
        : 0;
    const s1 =
      useGuide && guidePts && guideCum
        ? projectOntoPolyline(guidePts, guideCum, centers[s + 1]!)
        : 0;
    if (useGuide && sectionFrames[s] && guidePts && guideCum) {
      prevN = sectionFrames[s]!.n.clone();
      prevB = sectionFrames[s]!.b.clone();
      prevT = polylineFrameTangentAt(guidePts, guideCum, s0);
    }
    // Last span includes t=1 so the closing ring is the path frame, same as
    // every interior ring. A raw section here sits on a different plane and
    // the last strip tears (normals swing toward the cap).
    const steps = s === S - 2 ? loftDiv + 1 : loftDiv;
    for (let ti = 0; ti < steps; ti++) {
      const t = ti / loftDiv;
      const shapeW = applyLoftBlend(t, blend);
      let c: THREE.Vector3 | null = null;
      if (useGuide && guidePts && guideCum) {
        c = guideCenterAt(
          guidePts,
          guideCum,
          centers[s]!,
          centers[s + 1]!,
          t
        );
      }
      if (!c) {
        c = new THREE.Vector3().lerpVectors(centers[s]!, centers[s + 1]!, t);
      }
      let pending: {
        x: THREE.Vector3;
        y: THREE.Vector3;
        t: THREE.Vector3;
      } | null = null;
      if (useGuide && guidePts && guideCum && s1 > s0 + 1e-9) {
        const sArc = s0 + (s1 - s0) * t;
        const fr = transportGuideAxes(
          guidePts,
          guideCum,
          sArc,
          prevT,
          prevN,
          prevB,
          null
        );
        xAxis.copy(fr.n);
        yAxis.copy(fr.b);
        prevT = fr.t;
        prevN = fr.n;
        prevB = fr.b;
        // Same frame as the ring. A second rotation onto a shading tangent
        // leaves positions on a different plane than the normals.
        pending = {
          x: xAxis.clone(),
          y: yAxis.clone(),
          t: fr.t.clone(),
        };
      } else {
        // No path: pose slerps with centerline t; blend only remaps UV morph.
        q.copy(q0).slerp(q1, t);
        m.makeRotationFromQuaternion(q);
        xAxis.setFromMatrixColumn(m, 0);
        yAxis.setFromMatrixColumn(m, 1);
      }
      const row: THREE.Vector3[] = [];
      const rowUv: { u: number; v: number }[] = [];
      for (let i = 0; i < count; i++) {
        const a = uvs[s]![i]!;
        const b = uvs[s + 1]![i]!;
        const u = a.u + (b.u - a.u) * shapeW;
        const v = a.v + (b.v - a.v) * shapeW;
        rowUv.push({ u, v });
        row.push(
          c
            .clone()
            .addScaledVector(xAxis, u)
            .addScaledVector(yAxis, v)
        );
      }
      if (pending) {
        guideShade.push({ ...pending, c: c.clone(), uv: rowUv });
      } else {
        guideShade.push(null);
      }
      skin.push(row);
    }
  }

  const rows = skin.length;

  /**
   * Outward normal for profile edge `e` at loft row `s`, vertex `vi` on that edge.
   * Guide rows use the same frame that placed the ring (sweep-style).
   * Other rows use the tessellated skin (∂profile × ∂loft).
   * The first and last rows take a one-sided loft step, so the wall normal
   * stays on the side and is not blended with the flat cap.
   */
  const edgeNormalAt = (
    s: number,
    e: number,
    vi: number
  ): THREE.Vector3 => {
    const j = (e + 1) % count;
    const shade = guideShade[s];
    if (shade) {
      const a = shade.uv[e]!;
      const b = shade.uv[j]!;
      const edge = new THREE.Vector3()
        .addScaledVector(shade.x, b.u - a.u)
        .addScaledVector(shade.y, b.v - a.v);
      const s0 = Math.max(0, s - 1);
      const s1 = Math.min(rows - 1, s + 1);
      const sh0 = guideShade[s0];
      const sh1 = guideShade[s1];
      const loft = shade.t.clone();
      if (sh0 && sh1) {
        const p0 = sh0.uv[vi]!;
        const p1 = sh1.uv[vi]!;
        const chord = Math.max(sh0.c.distanceTo(sh1.c), 1e-8);
        loft
          .multiplyScalar(chord)
          .addScaledVector(shade.x, p1.u - p0.u)
          .addScaledVector(shade.y, p1.v - p0.v);
      }
      const n = new THREE.Vector3().crossVectors(edge, loft);
      if (n.lengthSq() < 1e-16) n.crossVectors(edge, shade.t);
      if (n.lengthSq() < 1e-16) n.set(1, 0, 0);
      else n.normalize();
      return n;
    }
    const row = skin[s]!;
    const edgeT = new THREE.Vector3().subVectors(row[j]!, row[e]!);
    const s0 = Math.max(0, s - 1);
    const s1 = Math.min(rows - 1, s + 1);
    const loftT = new THREE.Vector3().subVectors(
      skin[s1]![vi]!,
      skin[s0]![vi]!
    );
    const n = new THREE.Vector3().crossVectors(edgeT, loftT);
    if (n.lengthSq() < 1e-16) {
      // Degenerate loft step — fall back to section-plane outward.
      n.crossVectors(edgeT, driverBasis.normal);
    }
    if (n.lengthSq() < 1e-16) n.set(1, 0, 0);
    else n.normalize();
    return n;
  };

  /**
   * Profile-aware normal at vertex `j` for strip of edge `e`.
   * Soft only inside the same curve run; seg corners stay hard.
   */
  const stripVertexNormal = (
    s: number,
    j: number,
    e: number
  ): THREE.Vector3 => {
    const hard = edgeNormalAt(s, e, j);
    const ePrev = (j - 1 + count) % count;
    const eNext = j % count;
    if (!edgesShareSmoothGroup(groups, ePrev, eNext)) return hard;
    const n = edgeNormalAt(s, ePrev, j).add(edgeNormalAt(s, eNext, j));
    if (n.lengthSq() < 1e-16) return hard;
    return n.normalize();
  };

  // One strip per densified profile edge — hard joins keep distinct normals;
  // soft joins get matching averaged normals. Rows share the loft morph.
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let base = 0;
  for (let e = 0; e < count; e++) {
    const j = (e + 1) % count;
    for (let s = 0; s < rows; s++) {
      const p0 = skin[s]![e]!;
      const p1 = skin[s]![j]!;
      const n0 = stripVertexNormal(s, e, e);
      const n1 = stripVertexNormal(s, j, e);
      positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      normals.push(n0.x, n0.y, n0.z, n1.x, n1.y, n1.z);
    }
    for (let s = 0; s < rows - 1; s++) {
      const a = base + s * 2;
      const b = base + s * 2 + 1;
      const c = base + (s + 1) * 2 + 1;
      const d = base + (s + 1) * 2;
      indices.push(a, b, c, a, c, d);
    }
    base += rows * 2;
  }

  const side = new THREE.BufferGeometry();
  side.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  side.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  side.setIndex(indices);

  if (!solid) {
    ensurePlanarUvs(side);
    return side;
  }

  // Caps on the terminal skin rings (same vertices as the side) so the
  // junction is a hard edge: flat ±path tangent, not blended into the side.
  // No guide: section plane of those rings (pose slerp already lands on it).
  const caps = new FlatMeshBuilder();
  const first = skin[0]!;
  const last = skin[rows - 1]!;
  const sh0 = guideShade[0];
  const shN = guideShade[rows - 1];
  const nStart = sh0
    ? sh0.t.clone().negate()
    : sectionBasis(first).normal.clone().negate();
  const nEnd = shN ? shN.t.clone() : sectionBasis(last).normal.clone();
  pushTriangulatedCap((a, b, c) => caps.pushTri(a, b, c), first, nStart);
  pushTriangulatedCap((a, b, c) => caps.pushTri(a, b, c), last, nEnd);
  ensurePlanarUvs(side);
  const capGeom = caps.toGeometry();
  if (!capGeom) return side;
  return mergeGeometriesKeepNormals(side, capGeom);
}
