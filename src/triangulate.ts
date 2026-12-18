import * as THREE from "three";

/** Box-projected UVs from positions (+ copy to uv2 for aoMap). */
export function ensurePlanarUvs(
  geom: THREE.BufferGeometry,
  positions?: number[],
  normals?: number[]
): void {
  if (geom.getAttribute("uv")) {
    if (!geom.getAttribute("uv2")) {
      geom.setAttribute("uv2", geom.getAttribute("uv").clone());
    }
    return;
  }
  const pos =
    positions ??
    Array.from(
      (geom.getAttribute("position") as THREE.BufferAttribute)
        .array as ArrayLike<number>
    );
  const nrm =
    normals ??
    (geom.getAttribute("normal")
      ? Array.from(
          (geom.getAttribute("normal") as THREE.BufferAttribute)
            .array as ArrayLike<number>
        )
      : null);
  const count = pos.length / 3;
  if (count === 0) return;

  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = pos[i * 3]!,
      y = pos[i * 3 + 1]!,
      z = pos[i * 3 + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const sx = Math.max(maxX - minX, 1e-6);
  const sy = Math.max(maxY - minY, 1e-6);
  const sz = Math.max(maxZ - minZ, 1e-6);

  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = pos[i * 3]!;
    const y = pos[i * 3 + 1]!;
    const z = pos[i * 3 + 2]!;
    let ax = 0,
      ay = 0,
      az = 1;
    if (nrm && nrm.length >= (i + 1) * 3) {
      ax = Math.abs(nrm[i * 3]!);
      ay = Math.abs(nrm[i * 3 + 1]!);
      az = Math.abs(nrm[i * 3 + 2]!);
    }
    let u: number, v: number;
    if (ax >= ay && ax >= az) {
      u = (z - minZ) / sz;
      v = (y - minY) / sy;
    } else if (ay >= ax && ay >= az) {
      u = (x - minX) / sx;
      v = (z - minZ) / sz;
    } else {
      u = (x - minX) / sx;
      v = (y - minY) / sy;
    }
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  const attr = new THREE.Float32BufferAttribute(uvs, 2);
  geom.setAttribute("uv", attr);
  geom.setAttribute("uv2", attr.clone());
}

/**
 * Ear-clip / ShapeUtils triangulation for a closed 3D polygon lying roughly
 * on a plane with the given outward normal. Optional `holes` are inner rings
 * (same plane). Returns flat triangle verts suitable for FlatMeshBuilder.pushTri.
 */
export function triangulatePolygon3D(
  ring: THREE.Vector3[],
  normal: THREE.Vector3,
  holes: THREE.Vector3[][] = []
): THREE.Vector3[][] {
  if (ring.length < 3) return [];
  const n = normal.clone();
  if (n.lengthSq() < 1e-16) n.set(0, 0, 1);
  else n.normalize();

  // Orthonormal basis on the polygon plane.
  let u = Math.abs(n.z) < 0.9
    ? new THREE.Vector3().crossVectors(n, new THREE.Vector3(0, 0, 1))
    : new THREE.Vector3().crossVectors(n, new THREE.Vector3(0, 1, 0));
  if (u.lengthSq() < 1e-16) u.set(1, 0, 0);
  else u.normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();

  const origin = ring[0]!;
  const to2 = (p: THREE.Vector3) => {
    const d = p.clone().sub(origin);
    return new THREE.Vector2(d.dot(u), d.dot(v));
  };
  const contour: THREE.Vector2[] = ring.map(to2);
  const hole2: THREE.Vector2[][] = holes
    .filter((h) => h.length >= 3)
    .map((h) => h.map(to2));

  // ShapeUtils indexes into contour.concat(...holes).
  const allPts: THREE.Vector3[] = ring.slice();
  for (const h of holes) {
    if (h.length >= 3) allPts.push(...h);
  }

  let faces: number[][];
  try {
    faces = THREE.ShapeUtils.triangulateShape(contour, hole2);
  } catch {
    return [];
  }
  if (!faces.length) return [];

  const tris: THREE.Vector3[][] = [];
  for (const face of faces) {
    const a = allPts[face[0]!];
    const b = allPts[face[1]!];
    const c = allPts[face[2]!];
    if (!a || !b || !c) continue;
    // Keep winding consistent with requested normal.
    const fn = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a));
    if (fn.dot(n) < 0) tris.push([a, c, b]);
    else tris.push([a, b, c]);
  }
  return tris;
}

/** Fan-free cap: triangulate `ring` (+ optional holes) and push tris. */
export function pushTriangulatedCap(
  pushTri: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => void,
  ring: THREE.Vector3[],
  normal: THREE.Vector3,
  flip = false,
  holes: THREE.Vector3[][] = []
): void {
  const tris = triangulatePolygon3D(ring, normal, holes);
  for (const [a, b, c] of tris) {
    if (!a || !b || !c) continue;
    if (flip) pushTri(a, c, b);
    else pushTri(a, b, c);
  }
}
