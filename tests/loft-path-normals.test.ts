import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildLoftGeometry } from "../src/solids.js";
import type { Value } from "../src/types.js";

function section(shape: Value, transform: number[]): Value {
  return { shapes: [shape], transform };
}

function circle(r: number): Value {
  return { tag: "circle", cx: 0, cy: 0, r };
}

function elbowLoft(): THREE.BufferGeometry {
  const startXf = [0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0];
  const endXf = [0, 1, 0, -1, 0, 0, 0, 0, 1, 270, 0, 270];
  const path: Value = {
    segments: [
      { tag: "line", form: "ends", from: [0, 0, 0], to: [90, 0, 0] },
      {
        tag: "arc",
        center: [90, 0, 180],
        from: [90, 0, 0],
        to: [270, 0, 180],
      },
      {
        tag: "line",
        form: "ends",
        from: [270, 0, 180],
        to: [270, 0, 270],
      },
    ],
  };
  const geo = buildLoftGeometry(
    [section(circle(40), startXf), section(circle(40), endXf)],
    true,
    "linear",
    path
  );
  if (!geo) throw new Error("elbow loft missing");
  return geo;
}

/** Outer-equator samples on the 90° arc, sorted by angle around the bend. */
function outerChain(geo: THREE.BufferGeometry): { ang: number; nAz: number }[] {
  const pos = geo.getAttribute("position");
  const nrm = geo.getAttribute("normal");
  const center = new THREE.Vector3(90, 0, 180);
  const clusters = new Map<string, { ang: number; nAz: number }>();
  for (let i = 0; i < pos.count; i++) {
    const p = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (Math.abs(p.y) > 1.5) continue;
    const d = Math.hypot(p.x - center.x, p.z - center.z);
    if (d < 210 || d > 230) continue;
    const key = `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`;
    if (clusters.has(key)) continue;
    const n = new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
    if (n.lengthSq() < 1e-8) continue;
    n.normalize();
    const ang = Math.atan2(p.z - center.z, p.x - center.x);
    clusters.set(key, { ang, nAz: Math.atan2(n.z, n.x) });
  }
  return [...clusters.values()].sort((a, b) => a.ang - b.ang);
}

describe("loft path normals", () => {
  it("matches normal steps to surface steps along the middle of an arc", () => {
    const chain = outerChain(elbowLoft());
    const bend = chain.filter((c) => {
      const deg = (c.ang * 180) / Math.PI;
      return deg > -70 && deg < -20;
    });
    expect(bend.length).toBeGreaterThan(12);
    const ratios: number[] = [];
    for (let i = 1; i < bend.length; i++) {
      const dAng = ((bend[i]!.ang - bend[i - 1]!.ang) * 180) / Math.PI;
      let dN = ((bend[i]!.nAz - bend[i - 1]!.nAz) * 180) / Math.PI;
      while (dN > 180) dN -= 360;
      while (dN < -180) dN += 360;
      // Skip a duplicated sample. Real chords are ~1°+.
      if (dAng < 0.4) continue;
      ratios.push(dN / dAng);
      const err =
        (Math.acos(
          THREE.MathUtils.clamp(
            Math.cos(bend[i]!.nAz) * Math.cos(bend[i]!.ang) +
              Math.sin(bend[i]!.nAz) * Math.sin(bend[i]!.ang),
            -1,
            1
          )
        ) *
          180) /
        Math.PI;
      expect(err).toBeLessThan(1.5);
    }
    expect(ratios.length).toBeGreaterThan(8);
    // Chord-locked rings with a lerped shading tangent keep dN even while
    // d(position)/ds alternates (~0.85 then ~1.22). Specular slope follows
    // dN/ds, so that pulse is the mid-path band. Both steps must stay together.
    const min = Math.min(...ratios);
    const max = Math.max(...ratios);
    expect(min).toBeGreaterThan(0.9);
    expect(max).toBeLessThan(1.1);
    expect(max / min).toBeLessThan(1.15);
  });

  it("does not pre-tilt a straight leg into a sharp corner", () => {
    const startXf = [0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0];
    const endXf = [0, 1, 0, -1, 0, 0, 0, 0, 1, 100, 0, 100];
    const path: Value = {
      segments: [
        { tag: "line", form: "ends", from: [0, 0, 0], to: [100, 0, 0] },
        { tag: "line", form: "ends", from: [100, 0, 0], to: [100, 0, 100] },
      ],
    };
    const geo = buildLoftGeometry(
      [section(circle(30), startXf), section(circle(30), endXf)],
      true,
      "linear",
      path
    );
    expect(geo).toBeTruthy();
    const pos = geo!.getAttribute("position");
    const nrm = geo!.getAttribute("normal");
    let hits = 0;
    let worstAlong = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      // Midpoint of the +X leg, outer point toward +Z (in the bend plane).
      if (x < 35 || x > 65) continue;
      if (Math.abs(y) > 1.5) continue;
      if (z < 25 || z > 36) continue;
      const n = new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
      if (n.lengthSq() < 1e-8) continue;
      n.normalize();
      worstAlong = Math.max(worstAlong, Math.abs(n.x));
      expect(n.z).toBeGreaterThan(0.95);
      hits++;
    }
    expect(hits).toBeGreaterThan(4);
    expect(worstAlong).toBeLessThan(0.08);
  });

  it("keeps square profile corners hard along a path", () => {
    const xf0 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const xf1 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 80];
    const rect: Value = { tag: "rect", x: -20, y: -20, width: 40, height: 40 };
    const path: Value = {
      segments: [
        { tag: "line", form: "ends", from: [0, 0, 0], to: [0, 0, 80] },
      ],
    };
    const geo = buildLoftGeometry(
      [section(rect, xf0), section(rect, xf1)],
      true,
      "linear",
      path
    );
    expect(geo).toBeTruthy();
    const pos = geo!.getAttribute("position");
    const nrm = geo!.getAttribute("normal");
    const at = (x: number, y: number) => {
      const normals: THREE.Vector3[] = [];
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(pos.getZ(i) - 40) > 2) continue;
        if (Math.abs(pos.getX(i) - x) > 0.2) continue;
        if (Math.abs(pos.getY(i) - y) > 0.2) continue;
        const n = new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
        if (n.lengthSq() < 1e-8) continue;
        n.normalize();
        if (!normals.some((o) => o.dot(n) > 0.99)) normals.push(n);
      }
      return normals;
    };
    const corner = at(20, 20);
    expect(corner.length).toBeGreaterThanOrEqual(2);
    let worst = 0;
    for (let i = 0; i < corner.length; i++) {
      for (let j = i + 1; j < corner.length; j++) {
        const deg =
          (Math.acos(THREE.MathUtils.clamp(corner[i]!.dot(corner[j]!), -1, 1)) *
            180) /
          Math.PI;
        if (deg > worst) worst = deg;
      }
    }
    expect(worst).toBeGreaterThan(60);
    const face = at(20, 0);
    expect(face.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < face.length; i++) {
      expect(face[0]!.dot(face[i]!)).toBeGreaterThan(0.95);
    }
    // Densified rect cap stays flat on +Z; the wall at the same rim does not.
    let cap = 0;
    let wall = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(pos.getZ(i) - 80) > 0.05) continue;
      const n = new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
      if (n.lengthSq() < 1e-8) continue;
      n.normalize();
      if (n.z > 0.98) cap++;
      else if (Math.abs(pos.getX(i) - 20) < 0.2 && Math.abs(pos.getY(i)) < 0.2) {
        expect(Math.abs(n.z)).toBeLessThan(0.08);
        expect(n.x).toBeGreaterThan(0.95);
        wall++;
      }
    }
    expect(cap).toBeGreaterThan(0);
    expect(wall).toBeGreaterThan(0);
  });

  it("keeps an unguided cylinder's side normals outward", () => {
    const xf0 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const xf1 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 80];
    const geo = buildLoftGeometry(
      [section(circle(30), xf0), section(circle(30), xf1)],
      true,
      "linear",
      undefined
    );
    expect(geo).toBeTruthy();
    const pos = geo!.getAttribute("position");
    const nrm = geo!.getAttribute("normal");
    let hits = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (Math.abs(z - 40) > 3) continue;
      if (Math.hypot(x, y) < 28) continue;
      const n = new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
      const radial = new THREE.Vector3(x, y, 0);
      if (radial.lengthSq() < 1e-6 || n.lengthSq() < 1e-8) continue;
      expect(n.dot(radial)).toBeGreaterThan(0);
      hits++;
    }
    expect(hits).toBeGreaterThan(10);
  });

  it("tilts normals when a path loft changes radius", () => {
    const xf0 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const xf1 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 80];
    const path: Value = {
      segments: [
        { tag: "line", form: "ends", from: [0, 0, 0], to: [0, 0, 80] },
      ],
    };
    const geo = buildLoftGeometry(
      [section(circle(40), xf0), section(circle(20), xf1)],
      true,
      "linear",
      path
    );
    expect(geo).toBeTruthy();
    const pos = geo!.getAttribute("position");
    const nrm = geo!.getAttribute("normal");
    const tangent = new THREE.Vector3(0, 0, 1);
    let tilted = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(pos.getZ(i) - 40) > 4) continue;
      if (Math.hypot(pos.getX(i), pos.getY(i)) < 20) continue;
      const n = new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
      if (n.lengthSq() < 1e-8) continue;
      n.normalize();
      // Narrowing along +Z leans the outward normal forward.
      expect(n.dot(tangent)).toBeGreaterThan(0.05);
      tilted++;
    }
    expect(tilted).toBeGreaterThan(8);
  });

  it("closes a tilted end section on the path frame with a hard cap", () => {
    const c = Math.cos((20 * Math.PI) / 180);
    const s = Math.sin((20 * Math.PI) / 180);
    const xf0 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    // End circle tilted 20° off the path-perpendicular plane.
    const xf1 = [1, 0, 0, 0, c, s, 0, -s, c, 0, 0, 80];
    const path: Value = {
      segments: [
        { tag: "line", form: "ends", from: [0, 0, 0], to: [0, 0, 80] },
      ],
    };
    const geo = buildLoftGeometry(
      [section(circle(40), xf0), section(circle(40), xf1)],
      true,
      "linear",
      path
    );
    expect(geo).toBeTruthy();
    const end = terminalJunction(
      geo!,
      new THREE.Vector3(0, 0, 80),
      new THREE.Vector3(0, 0, 1)
    );
    // Cap is flat along the path, not the tilted section plane.
    expect(end.capAlong).toBeGreaterThan(0.98);
    expect(end.capTris).toBeGreaterThan(8);
    // Side normals stay on the wall: not flipped, not swung onto the cap.
    expect(end.sideSamples).toBeGreaterThan(16);
    expect(end.sideMaxAlong).toBeLessThan(0.2);
    expect(end.sideMinRadial).toBeGreaterThan(0.9);
    expect(end.minFaceVert).toBeGreaterThan(0.9);
    // Same vertices as the side ring — no torn lip off the cap plane.
    expect(end.maxPlane).toBeLessThan(0.05);
    expect(end.maxGap).toBeLessThan(1e-3);
  });

  it("keeps an arc-ended loft cap on the path tangent", () => {
    const startXf = [0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0];
    const endXf = [0, 1, 0, -1, 0, 0, 0, 0, 1, 100, 0, 100];
    const path: Value = {
      segments: [
        {
          tag: "arc",
          center: [0, 0, 100],
          from: [0, 0, 0],
          to: [100, 0, 100],
        },
      ],
    };
    const geo = buildLoftGeometry(
      [section(circle(40), startXf), section(circle(40), endXf)],
      true,
      "linear",
      path
    );
    expect(geo).toBeTruthy();
    const end = terminalJunction(
      geo!,
      new THREE.Vector3(100, 0, 100),
      new THREE.Vector3(0, 0, 1)
    );
    expect(end.capAlong).toBeGreaterThan(0.98);
    expect(end.sideSamples).toBeGreaterThan(16);
    expect(end.sideMaxAlong).toBeLessThan(0.2);
    expect(end.sideMinRadial).toBeGreaterThan(0.9);
    expect(end.minFaceVert).toBeGreaterThan(0.9);
    expect(end.maxPlane).toBeLessThan(0.05);
    expect(end.maxGap).toBeLessThan(1e-3);
  });
});

/** Cap vs side at one loft end. `axis` is the expected outward path tangent. */
function terminalJunction(
  geo: THREE.BufferGeometry,
  origin: THREE.Vector3,
  axis: THREE.Vector3
) {
  const t = axis.clone().normalize();
  const pos = geo.getAttribute("position");
  const nrm = geo.getAttribute("normal");
  type Tri = {
    p: THREE.Vector3[];
    n: THREE.Vector3[];
    fn: THREE.Vector3;
    c: THREE.Vector3;
  };
  const tris: Tri[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const p = [0, 1, 2].map(
      (k) => new THREE.Vector3(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k))
    );
    const n = [0, 1, 2].map((k) =>
      new THREE.Vector3(nrm.getX(i + k), nrm.getY(i + k), nrm.getZ(i + k)).normalize()
    );
    const fn = new THREE.Vector3()
      .subVectors(p[1]!, p[0]!)
      .cross(new THREE.Vector3().subVectors(p[2]!, p[0]!));
    if (fn.lengthSq() < 1e-12) continue;
    fn.normalize();
    const c = p[0]!.clone().add(p[1]!).add(p[2]!).multiplyScalar(1 / 3);
    tris.push({ p, n, fn, c });
  }
  const cap = tris.filter((tri) => {
    if (tri.c.distanceTo(origin) > 50) return false;
    if (tri.n[0]!.dot(tri.n[1]!) < 0.99) return false;
    if (tri.n[0]!.dot(tri.n[2]!) < 0.99) return false;
    return Math.abs(tri.n[0]!.dot(t)) > 0.85;
  });
  const capN = new THREE.Vector3();
  const capPts: THREE.Vector3[] = [];
  for (const tri of cap) {
    capN.add(tri.fn);
    capPts.push(...tri.p);
  }
  if (capN.lengthSq() > 0) capN.normalize();
  const planeN = capN.lengthSq() > 0 ? capN : t;
  const onCap = (p: THREE.Vector3) => {
    const d = p.clone().sub(origin);
    return Math.abs(d.dot(planeN)) < 0.2 && d.length() < 55;
  };
  let sideMaxAlong = 0;
  let sideMinRadial = 1;
  let minFaceVert = 1;
  let sideSamples = 0;
  let maxPlane = 0;
  let maxGap = 0;
  const sidePts: THREE.Vector3[] = [];
  for (const tri of tris) {
    const ends = tri.p.map((p) => onCap(p));
    if (!ends.some(Boolean) || ends.every(Boolean)) continue;
    for (let k = 0; k < 3; k++) {
      if (!ends[k]) continue;
      minFaceVert = Math.min(minFaceVert, tri.fn.dot(tri.n[k]!));
      const p = tri.p[k]!;
      const n = tri.n[k]!;
      if (Math.abs(n.dot(planeN)) > 0.85) continue;
      const d = p.clone().sub(origin);
      const along = d.dot(planeN);
      d.addScaledVector(planeN, -along);
      maxPlane = Math.max(maxPlane, Math.abs(along));
      if (d.lengthSq() < 1e-6) continue;
      const radial = d.normalize();
      sideMaxAlong = Math.max(sideMaxAlong, Math.abs(n.dot(planeN)));
      sideMinRadial = Math.min(sideMinRadial, n.dot(radial));
      sidePts.push(p);
      sideSamples++;
    }
  }
  for (const p of capPts) {
    let best = Infinity;
    for (const q of sidePts) best = Math.min(best, p.distanceToSquared(q));
    maxGap = Math.max(maxGap, Math.sqrt(best));
  }
  return {
    capTris: cap.length,
    capAlong: capN.dot(t),
    sideSamples,
    sideMaxAlong,
    sideMinRadial,
    minFaceVert,
    maxPlane,
    maxGap,
  };
}
