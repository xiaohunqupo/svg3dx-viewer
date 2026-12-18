import * as THREE from "three";
import type { Value } from "./types.js";
import {
  buildExtrudeGeometry,
  buildLoftGeometry,
  buildRevolveGeometry,
  buildRevolveSectionOpenCurveGeometries,
  buildSectionOpenCurveGeometries,
} from "./solids.js";
import { buildSweepGeometry } from "./sweep.js";
import {
  type MaterialLibrary,
  resolveAppearance,
  toThreeLineMaterial,
} from "./materials.js";
import {
  CREASE_EDGE_DEGREES,
  creaseEdgesGeometry,
} from "./creaseEdges.js";

/** userData key: eval snapshot for live section-drag rebuild. */
export const SVG3DX_CONSTRUCT_LIVE = "svg3dxConstructLive";

export type ConstructLiveData = {
  kind: string;
  params: Record<string, Value>;
  styles: Record<string, Value>;
  mode: string;
};

const CONSTRUCT_KINDS = new Set([
  "extrude",
  "polylinestretch",
  "revolve",
  "loft",
  "sweep",
]);

export function isConstructLiveKind(kind: string): boolean {
  return CONSTRUCT_KINDS.has(kind);
}

function asMap(v: Value | undefined): Record<string, Value> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, Value>;
}

function num(v: Value | undefined, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function param(
  params: Record<string, Value>,
  name: string
): Value | undefined {
  if (name in params) return params[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(params)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/** Deep-ish clone of a section map with `transform.m` replaced. */
function withSectionTransformM(
  sectionVal: Value | undefined,
  transformM: number[]
): Value | null {
  const sec = asMap(sectionVal);
  if (!sec) return null;
  return {
    ...sec,
    transform: { m: transformM.slice(0, 12) },
  };
}

/**
 * Patch construct params so the edited section child carries `transformM`.
 * `sectionChildIndex` is the child index under the construct (loft: which section).
 */
export function patchConstructSectionTransform(
  kind: string,
  params: Record<string, Value>,
  sectionChildIndex: number,
  transformM: number[]
): Record<string, Value> | null {
  if (kind === "loft") {
    const raw = param(params, "sections");
    if (!Array.isArray(raw) || sectionChildIndex < 0 || sectionChildIndex >= raw.length) {
      return null;
    }
    const nextSections = raw.slice() as Value[];
    const patched = withSectionTransformM(nextSections[sectionChildIndex], transformM);
    if (!patched) return null;
    nextSections[sectionChildIndex] = patched;
    return { ...params, sections: nextSections };
  }

  const patched = withSectionTransformM(param(params, "section"), transformM);
  if (!patched) return null;
  return { ...params, section: patched };
}

export type ConstructSolidParts = {
  geometry: THREE.BufferGeometry;
  openCurves: THREE.BufferGeometry[];
};

/** Build solid + open section wires for a construct kind (no Object3D transform). */
export function buildConstructSolidParts(
  kind: string,
  params: Record<string, Value>
): ConstructSolidParts | null {
  let geometry: THREE.BufferGeometry | null = null;
  let openCurves: THREE.BufferGeometry[] = [];

  switch (kind) {
    case "extrude":
    case "polylinestretch": {
      const length = num(param(params, "length"), 1);
      if (!(length > 0)) return null;
      geometry = buildExtrudeGeometry(
        param(params, "section"),
        param(params, "dir"),
        length
      );
      openCurves = buildSectionOpenCurveGeometries(param(params, "section"));
      break;
    }
    case "revolve": {
      geometry = buildRevolveGeometry(
        param(params, "section"),
        num(param(params, "angle"), 360),
        param(params, "solid")
      );
      openCurves = buildRevolveSectionOpenCurveGeometries(
        param(params, "section")
      );
      break;
    }
    case "loft": {
      geometry = buildLoftGeometry(
        param(params, "sections"),
        param(params, "solid"),
        param(params, "blend"),
        param(params, "path")
      );
      {
        const sectionsVal = param(params, "sections");
        if (Array.isArray(sectionsVal)) {
          openCurves = [];
          for (const sec of sectionsVal) {
            openCurves.push(...buildSectionOpenCurveGeometries(sec as Value));
          }
        }
      }
      break;
    }
    case "sweep": {
      geometry = buildSweepGeometry(
        param(params, "section"),
        param(params, "path"),
        param(params, "refDir"),
        param(params, "solid"),
        param(params, "outerCorner"),
        param(params, "innerCorner"),
        param(params, "outerCornerRadius"),
        param(params, "innerCornerRadius"),
        param(params, "miterLimit")
      );
      openCurves = buildSectionOpenCurveGeometries(param(params, "section"));
      break;
    }
    default:
      return null;
  }

  if (!geometry) {
    for (const g of openCurves) g.dispose();
    return null;
  }
  return { geometry, openCurves };
}

function findPrimaryMesh(root: THREE.Object3D): THREE.Mesh | null {
  const mesh = root as THREE.Mesh;
  if (mesh.isMesh && !root.userData?.svg3dxCreaseEdges) return mesh;
  let found: THREE.Mesh | null = null;
  root.traverse((c) => {
    if (found) return;
    const m = c as THREE.Mesh;
    if (
      m.isMesh &&
      !c.userData?.svg3dxCreaseEdges &&
      !c.userData?.svg3dxSectionOpenCurve
    ) {
      found = m;
    }
  });
  return found;
}

function disposeObject3D(obj: THREE.Object3D): void {
  const mesh = obj as THREE.Mesh & THREE.Line;
  if (mesh.geometry) mesh.geometry.dispose();
  const mat = mesh.material;
  if (mat) {
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat.dispose();
  }
}

/**
 * In-place rebuild of a construct solid after a live section transform edit.
 * Keeps the Object3D (and gizmo target siblings) intact — only swaps geometry.
 */
export function refreshConstructSectionTransform(
  root: THREE.Object3D,
  sectionChildIndex: number,
  transformM: number[],
  library: MaterialLibrary = new Map()
): boolean {
  const live = root.userData?.[SVG3DX_CONSTRUCT_LIVE] as
    | ConstructLiveData
    | undefined;
  if (!live || !isConstructLiveKind(live.kind)) return false;
  if (!transformM || transformM.length < 12) return false;

  const patched = patchConstructSectionTransform(
    live.kind,
    live.params,
    sectionChildIndex,
    transformM
  );
  if (!patched) return false;

  const parts = buildConstructSolidParts(live.kind, patched);
  if (!parts) return false;

  const mesh = findPrimaryMesh(root);
  if (!mesh) {
    parts.geometry.dispose();
    for (const g of parts.openCurves) g.dispose();
    return false;
  }

  const oldGeom = mesh.geometry;
  mesh.geometry = parts.geometry;
  oldGeom?.dispose();

  // Drop previous open wires + crease overlays (rebuild below).
  const remove: THREE.Object3D[] = [];
  root.traverse((c) => {
    if (c === root || c === mesh) return;
    if (c.userData?.svg3dxSectionOpenCurve || c.userData?.svg3dxCreaseEdges) {
      remove.push(c);
    }
  });
  for (const c of remove) {
    c.parent?.remove(c);
    disposeObject3D(c);
  }

  const appearance = resolveAppearance(live.styles, library);
  if (live.mode === "wireframe" || live.mode === "hidden-line") {
    const edges = creaseEdgesGeometry(parts.geometry, CREASE_EDGE_DEGREES);
    const lineMat =
      live.mode === "wireframe"
        ? toThreeLineMaterial(appearance)
        : new THREE.LineBasicMaterial({ color: 0x222222 });
    const line = new THREE.LineSegments(edges, lineMat);
    line.userData.svg3dxCreaseEdges = true;
    const host = mesh.parent && mesh.parent !== root ? mesh.parent : root;
    host.add(line);
  }

  for (const geom of parts.openCurves) {
    // Own material per line so dispose on the next refresh is safe.
    const line = new THREE.Line(geom, toThreeLineMaterial(appearance));
    line.userData.svg3dxSectionOpenCurve = true;
    root.add(line);
  }

  return true;
}
