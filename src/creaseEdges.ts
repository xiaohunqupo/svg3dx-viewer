import * as THREE from "three";
import type { ResolvedAppearance } from "./materials.js";
import { toThreeLineMaterial } from "./materials.js";

/**
 * Dihedral threshold for feature / crease edges (degrees).
 * Used by `wireframe` / `hidden-line` model modes — keep hard CAD edges, drop
 * dense tessellation lines that make full triangle wireframes unreadable.
 */
export const CREASE_EDGE_DEGREES = 24;

/** Feature edges of a mesh (not every triangle side). */
export function creaseEdgesGeometry(
  geometry: THREE.BufferGeometry,
  thresholdAngle = CREASE_EDGE_DEGREES
): THREE.EdgesGeometry {
  return new THREE.EdgesGeometry(geometry, thresholdAngle);
}

/**
 * Wrap a solid mesh for `<s3dx:model mode>`:
 * - `wireframe` → hide faces + crease edge lines (appearance color)
 * - `hidden-line` → shaded mesh + dark crease edge overlay
 * - otherwise → mesh unchanged
 *
 * Mesh stays in the graph for raycast / OutlinePass selection.
 */
export function applyModelDisplayMode(
  mesh: THREE.Mesh,
  mode: string,
  appearance: ResolvedAppearance
): THREE.Object3D {
  if (mode !== "wireframe" && mode !== "hidden-line") return mesh;
  if (!mesh.geometry) return mesh;

  const edges = creaseEdgesGeometry(mesh.geometry);
  const lineMat =
    mode === "wireframe"
      ? toThreeLineMaterial(appearance)
      : new THREE.LineBasicMaterial({ color: 0x222222 });
  const line = new THREE.LineSegments(edges, lineMat);
  line.userData.svg3dxCreaseEdges = true;

  if (mode === "wireframe") {
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) {
      if (!m) continue;
      m.visible = false;
      m.needsUpdate = true;
    }
  }

  const g = new THREE.Group();
  g.add(mesh);
  g.add(line);
  return g;
}
