import * as THREE from "three";
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from "three-bvh-csg";
import type { GeometryInstruction, Value } from "./types.js";
import {
  type MaterialLibrary,
  resolveAppearance,
  toThreeMaterial,
} from "./materials.js";
import { applyModelDisplayMode } from "./creaseEdges.js";
import { SVG3DX_GLTF_PENDING } from "./gltf.js";

type BuildFn = (
  inst: GeometryInstruction,
  mode?: string,
  operandIndex?: number
) => THREE.Object3D | null;

type BoolOpName = "union" | "subtract" | "intersect";

const OP_MAP = {
  union: ADDITION,
  subtract: SUBTRACTION,
  intersect: INTERSECTION,
} as const;

/**
 * Boolean ops via three-bvh-csg.
 * On success: CSG result + hidden operand meshes (Studio reveals them when
 * drilling into the bool). On glTF-pending / CSG failure: operands only.
 * Result appearance uses the bool container's styles (fill × material).
 */
export function buildBoolOp(
  inst: Extract<GeometryInstruction, { type: "bool_op" }>,
  mode: string,
  build: BuildFn,
  library: MaterialLibrary = new Map()
): THREE.Object3D | null {
  const operands: THREE.Object3D[] = [];
  for (let i = 0; i < inst.operands.length; i++) {
    const child = inst.operands[i]!;
    const obj = build(child, mode, i);
    if (obj) operands.push(obj);
  }
  if (operands.length === 0) return null;
  // Single operand: wrap for Studio drill-in; not a CSG failure.
  if (operands.length === 1) {
    return assembleBoolGroup(inst.op, operands, null, inst.styles, false);
  }

  // glTF triangles exist only after hydrate; fall back and retry after load (§3.3).
  if (operands.some(hasGltfPending)) {
    console.warn(
      "[svg3dx-three] boolean with s3dx:gltf deferred until after mesh load — showing operands meantime"
    );
    return assembleBoolGroup(inst.op, operands, null, inst.styles);
  }

  try {
    const result = csgFromOperands(
      operands,
      inst.op,
      mode,
      library,
      inst.styles
    );
    if (!result) return assembleBoolGroup(inst.op, operands, null, inst.styles);
    return assembleBoolGroup(inst.op, operands, result, inst.styles);
  } catch (err) {
    console.warn("[svg3dx-three] CSG failed, showing operands:", err);
    return assembleBoolGroup(inst.op, operands, null, inst.styles);
  }
}

/**
 * After glTF hydrate, re-run CSG on deferred boolean fallback groups.
 * Deepest groups first so nested bools resolve inside-out.
 * Keeps operands as hidden siblings of the CSG result for Studio drill-in.
 */
export function recomputeBoolFallbacks(
  root: THREE.Object3D,
  mode: string,
  library: MaterialLibrary
): void {
  root.updateMatrixWorld(true);
  const groups: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.userData?.svg3dxBoolFallback) groups.push(obj);
  });
  groups.sort((a, b) => objectDepth(b) - objectDepth(a));

  for (const g of groups) {
    if (hasGltfPending(g)) continue;

    const op = (g.userData.svg3dxBoolOp as BoolOpName | undefined) ?? "union";
    const styles = (g.userData.svg3dxBoolStyles ?? {}) as Record<string, Value>;
    const operands = [...g.children];
    if (operands.length < 2) continue;

    let result: THREE.Object3D | null = null;
    try {
      result = csgFromOperands(operands, op, mode, library, styles);
    } catch (err) {
      console.warn("[svg3dx-three] deferred CSG failed, keeping operands:", err);
      continue;
    }
    if (!result) continue;

    // CSG brushes used matrixWorld → result is in world space; convert to group local.
    g.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    result.applyMatrix4(inv);
    stampResult(result, op);
    g.userData.svg3dxBoolHasResult = true;
    delete g.userData.svg3dxBoolFallback;
    // Keep operands as hidden siblings for Studio drill-in.
    for (const o of operands) g.remove(o);
    g.add(result);
    for (let i = 0; i < operands.length; i++) {
      g.add(stampOperand(operands[i]!, i, op, true));
    }
  }
}

function csgFromOperands(
  operands: THREE.Object3D[],
  op: BoolOpName,
  mode: string,
  library: MaterialLibrary,
  styles: Record<string, Value> | undefined
): THREE.Object3D | null {
  const evaluator = new Evaluator();
  const csgOp = OP_MAP[op];

  /** All meshes under an operand, unioned into one brush (groups / glTF). */
  const toBrush = (obj: THREE.Object3D): Brush | null => {
    const meshes: THREE.Mesh[] = [];
    obj.traverse((c) => {
      if ((c as THREE.Mesh).isMesh && (c as THREE.Mesh).geometry) {
        meshes.push(c as THREE.Mesh);
      }
    });
    if (meshes.length === 0) return null;

    let acc: Brush | null = null;
    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      const brush = new Brush(mesh.geometry.clone());
      brush.material = mesh.material;
      brush.applyMatrix4(mesh.matrixWorld);
      brush.updateMatrixWorld(true);
      if (!acc) {
        acc = brush;
        continue;
      }
      acc = evaluator.evaluate(acc, brush, ADDITION);
    }
    return acc;
  };

  let acc = toBrush(operands[0]!);
  if (!acc) return null;

  let combined = false;
  for (let i = 1; i < operands.length; i++) {
    const next = toBrush(operands[i]!);
    if (!next) continue;
    acc = evaluator.evaluate(acc, next, csgOp);
    combined = true;
  }
  if (!combined) return null;

  const appearance = resolveAppearance(styles, library);
  const material =
    mode === "wireframe"
      ? new THREE.MeshBasicMaterial({ visible: false })
      : toThreeMaterial(appearance, "solid");
  const out = new THREE.Mesh(acc.geometry, material);
  out.name = `bool-${op}-result`;
  return applyModelDisplayMode(out, mode, appearance);
}

function hasGltfPending(obj: THREE.Object3D): boolean {
  let found = false;
  obj.traverse((c) => {
    if (c.userData?.[SVG3DX_GLTF_PENDING]) found = true;
  });
  return found;
}

function objectDepth(obj: THREE.Object3D): number {
  let d = 0;
  let p: THREE.Object3D | null = obj;
  while (p) {
    d++;
    p = p.parent;
  }
  return d;
}

function stampResult(obj: THREE.Object3D, op: BoolOpName): void {
  obj.userData.svg3dxBoolResult = true;
  obj.userData.svg3dxBoolOp = op;
  if (!obj.name) obj.name = `bool-${op}-result`;
}

function stampOperand(
  obj: THREE.Object3D,
  index: number,
  op: BoolOpName,
  hideUnlessEditing = false
): THREE.Object3D {
  obj.userData.svg3dxBoolOperandIndex = index;
  obj.userData.svg3dxBoolOp = op;
  obj.userData.svg3dxBoolHasResult = hideUnlessEditing;
  if (hideUnlessEditing) obj.visible = false;
  return obj;
}

/** CSG result (optional) + operands. Operands stay pick-tagged for Studio. */
function assembleBoolGroup(
  op: BoolOpName,
  operands: THREE.Object3D[],
  result: THREE.Object3D | null,
  styles: Record<string, Value> | undefined,
  /** When true (default), mark deferred/failed CSG for later recompute. */
  markFallback = true
): THREE.Group {
  const g = new THREE.Group();
  g.name = `bool-${op}`;
  g.userData.svg3dxBoolOp = op;
  g.userData.svg3dxBoolStyles = styles ?? {};
  const hideOperands = !!result;
  if (result) {
    stampResult(result, op);
    g.userData.svg3dxBoolHasResult = true;
    g.add(result);
  } else if (markFallback) {
    g.userData.svg3dxBoolFallback = true;
  }
  for (let i = 0; i < operands.length; i++) {
    g.add(stampOperand(operands[i]!, i, op, hideOperands));
  }
  return g;
}
