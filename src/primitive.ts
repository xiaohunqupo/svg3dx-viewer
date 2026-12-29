import * as THREE from "three";
import type { EvaluationResult, GeometryInstruction, Value } from "./types.js";
import type { SceneBuildHooks } from "./sceneBuild.js";
import { mat4x3ToMatrix4 } from "./transform.js";
import { buildBoolOp } from "./bool.js";
import { getPickData, remapAsModelUse, setPickData } from "./pick.js";
import { buildPipeGeometry } from "./sweep.js";
import {
  buildArcGeometry,
  buildLineGeometry,
  buildPathGeometry,
} from "./curves.js";
import {
  buildPrismGeometry,
  buildPyramidGeometry,
  buildSectionFaceGeometry,
  buildSectionOpenCurveGeometries,
} from "./solids.js";
import {
  type MaterialLibrary,
  materialLibraryFromResult,
  resolveAppearance,
  toThreeLineMaterial,
  toThreeMaterial,
} from "./materials.js";
import { applyModelDisplayMode } from "./creaseEdges.js";
import {
  SVG3DX_GLTF_ELEMENT_ID,
  SVG3DX_GLTF_PENDING,
  type GltfPendingData,
} from "./gltf.js";
import { resolveActiveModel } from "./model.js";
import {
  buildConstructSolidParts,
  isConstructLiveKind,
  SVG3DX_CONSTRUCT_LIVE,
  type ConstructLiveData,
} from "./liveConstruct.js";
import { buildDimensionObject, buildLabelObject } from "./annotations.js";

let warnedInstancePlaceholder = false;
let warnedMissingNested = false;

function mergeMaterialLibraries(
  parent: MaterialLibrary,
  nested: MaterialLibrary
): MaterialLibrary {
  if (!nested.size) return parent;
  if (!parent.size) return nested;
  const out: MaterialLibrary = new Map(parent);
  for (const [id, desc] of nested) out.set(id, desc);
  return out;
}

/** Expand a nested EvaluationResult under an opaque svg3dx_ref group. */
function appendNestedGeometry(
  parent: THREE.Group,
  nested: EvaluationResult,
  mode: string,
  treePath: string | undefined,
  library: MaterialLibrary,
  hooks: SceneBuildHooks,
  preferredModelId: string
): void {
  const nestedLib = mergeMaterialLibraries(
    library,
    materialLibraryFromResult(nested.materials)
  );
  const model =
    nested.models.find((m) => m.id === preferredModelId) ??
    resolveActiveModel(nested);
  const nestedMode = model?.mode ?? mode;

  if (model && model.uses.length > 0) {
    const groupsById = new Map<string, GeometryInstruction>();
    for (const inst of nested.instructions) {
      if (inst.type === "group" && inst.id) groupsById.set(inst.id, inst);
    }
    for (let i = 0; i < model.uses.length; i++) {
      const use = model.uses[i]!;
      if (!use.group_id) continue;
      const src = groupsById.get(use.group_id);
      if (!src) continue;
      const defsPath = treePath
        ? `${treePath}.use:${use.group_id}`
        : `defs:${use.group_id}`;
      const obj = buildThreeObject(src, nestedMode, defsPath, nestedLib, hooks);
      if (!obj) continue;
      obj.name = `use:${use.group_id}`;
      remapAsModelUse(obj, defsPath, use.group_id);
      if (use.transform?.m?.length) {
        obj.applyMatrix4(mat4x3ToMatrix4(use.transform.m));
      }
      obj.userData.svg3dxGroupId = use.group_id;
      parent.add(obj);
    }
    return;
  }

  for (let i = 0; i < nested.instructions.length; i++) {
    const child = nested.instructions[i]!;
    const childPath = treePath ? `${treePath}.${i}` : undefined;
    const obj = buildThreeObject(child, nestedMode, childPath, nestedLib, hooks);
    if (obj) parent.add(obj);
  }
}

function num(v: Value | undefined, fallback = 0): number {
  return typeof v === "number" ? v : fallback;
}

/** Spec §3.2.2: length / diameter / radius (and axial height) must be > 0. */
function isPositive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

/** Non-negative finite (cone tip `topDiameter="0"`). */
function isNonNegative(n: number): boolean {
  return Number.isFinite(n) && n >= 0;
}

/**
 * Look up a param by SVG attr name (spec §3.2 lowerCamelCase).
 * Also accepts PascalCase leftovers for older hosts.
 */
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

/** Param present in the instruction map (0.1 dual-read heuristic). */
function hasParam(params: Record<string, Value>, name: string): boolean {
  if (name in params) return true;
  const lower = name.toLowerCase();
  for (const k of Object.keys(params)) {
    if (k.toLowerCase() === lower) return true;
  }
  return false;
}

/** Shift Z-up solid so bottom face sits at z=0 (geometry centered on axis). */
function settleZBottomAtOrigin(geometry: THREE.BufferGeometry, height: number): void {
  geometry.translate(0, 0, height / 2);
}

/** Cylinder along +Z with bottom at origin (Three.js Y-up source). */
function buildZAxisCylinderGeometry(
  radiusBottom: number,
  radiusTop: number,
  height: number,
  radialSegments = 32
): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(
    radiusTop,
    radiusBottom,
    height,
    radialSegments
  );
  geometry.rotateX(Math.PI / 2);
  settleZBottomAtOrigin(geometry, height);
  return geometry;
}

/**
 * Near-cylinders are fine at 32; sharp tapers need more azimuth samples or
 * facet ridges show even with correct shared vertex normals.
 */
function coneRadialSegments(radiusBottom: number, radiusTop: number): number {
  const hi = Math.max(radiusBottom, radiusTop, 1e-9);
  const lo = Math.min(radiusBottom, radiusTop);
  const ratio = lo <= 1e-12 ? Infinity : hi / lo;
  if (ratio <= 1.25) return 32;
  if (ratio <= 3) return 48;
  if (ratio <= 10) return 64;
  return 96;
}

/**
 * Z-up cone / frustum: bottom at z=0, top at z=height.
 *
 * Analytical side normals (smooth around θ). Caps are hard-edged (duplicate
 * rim verts). Tips use a shared min-radius ring — never a per-sector apex fan —
 * plus a few height stacks so tip quads stay well-conditioned.
 */
function buildZAxisConeGeometry(
  radiusBottom: number,
  radiusTop: number,
  height: number,
  radialSegments?: number
): THREE.BufferGeometry {
  const h = height;
  const rb = Math.max(radiusBottom, 0);
  const rt = Math.max(radiusTop, 0);
  const segs = Math.max(3, radialSegments ?? coneRadialSegments(rb, rt));
  // Side tip thinner than ~1% of radius → zero-area strip triangles and flat
  // shading artifacts. Treat as pointed: tip ring + no cap (avoids rim mismatch).
  const minSideR = Math.max(Math.max(rb, rt, 1) * 0.01, h * 1e-3, 1e-3);
  const pointedTop = rt <= minSideR;
  const pointedBottom = rb <= minSideR;
  const rbSide = pointedBottom ? minSideR : rb;
  const rtSide = pointedTop ? minSideR : rt;

  const genLen = Math.hypot(h, rbSide - rtSide);
  const nr = genLen > 1e-12 ? h / genLen : 1;
  const nz = genLen > 1e-12 ? (rbSide - rtSide) / genLen : 0;

  const taper = Math.abs(rbSide - rtSide) / Math.max(rbSide, rtSide, 1e-9);
  const stacks = Math.max(1, Math.min(8, Math.ceil(1 + taper * 4)));

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const push = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz_: number
  ): number => {
    const i = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz_);
    return i;
  };

  const rings: number[][] = [];
  for (let iz = 0; iz <= stacks; iz++) {
    const t = iz / stacks;
    const z = t * h;
    const r = rbSide + (rtSide - rbSide) * t;
    const ring: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      ring.push(push(r * c, r * s, z, nr * c, nr * s, nz));
    }
    rings.push(ring);
  }
  for (let iz = 0; iz < stacks; iz++) {
    const ring0 = rings[iz]!;
    const ring1 = rings[iz + 1]!;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const i00 = ring0[i]!;
      const i10 = ring0[j]!;
      const i11 = ring1[j]!;
      const i01 = ring1[i]!;
      indices.push(i00, i10, i11, i00, i11, i01);
    }
  }

  if (!pointedBottom) {
    const cBottom = push(0, 0, 0, 0, 0, -1);
    const rim: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      rim.push(push(rb * Math.cos(a), rb * Math.sin(a), 0, 0, 0, -1));
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      indices.push(cBottom, rim[j]!, rim[i]!);
    }
  }

  if (!pointedTop) {
    const cTop = push(0, 0, h, 0, 0, 1);
    const rim: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      rim.push(push(rt * Math.cos(a), rt * Math.sin(a), h, 0, 0, 1));
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      indices.push(cTop, rim[i]!, rim[j]!);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(indices);
  return geom;
}

function vec3(
  v: Value | undefined,
  fallback: [number, number, number] = [0, 0, 0]
): THREE.Vector3 {
  if (Array.isArray(v) && v.length >= 3 && typeof v[0] === "number") {
    return new THREE.Vector3(v[0], v[1] as number, v[2] as number);
  }
  // TypedArray from wasm before revive (defensive)
  if (ArrayBuffer.isView(v) && (v as ArrayLike<number>).length >= 3) {
    const a = v as ArrayLike<number>;
    return new THREE.Vector3(Number(a[0]), Number(a[1]), Number(a[2]));
  }
  return new THREE.Vector3(...fallback);
}

/** Align a Y-up cylinder so its axis runs from `from` to `to`. */
function alignAxisY(
  geometry: THREE.BufferGeometry,
  from: THREE.Vector3,
  to: THREE.Vector3
): void {
  const dir = new THREE.Vector3().subVectors(to, from);
  const height = dir.length() || 1;
  dir.normalize();
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir
  );
  const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
  geometry.translate(0, 0, 0);
  // CylinderGeometry is centered on Y; keep centered then rotate+translate via matrix
  const m = new THREE.Matrix4();
  m.compose(mid, quat, new THREE.Vector3(1, 1, 1));
  // bake: geometry is already height along Y centered at origin
  void height;
  geometry.applyMatrix4(m);
}

/**
 * Align Z-up sector geometry (θ=0 along local +X) so local +Z runs `from`→`to`.
 * Azimuth zero follows world +X projected into the plane ⊥ axis (OCC Ax2 style);
 * if axis ∥ +X, fall back to +Y.
 */
function alignAxisZ(
  geometry: THREE.BufferGeometry,
  from: THREE.Vector3,
  to: THREE.Vector3
): void {
  const zAxis = new THREE.Vector3().subVectors(to, from);
  if (zAxis.lengthSq() < 1e-20) zAxis.set(0, 0, 1);
  else zAxis.normalize();

  let xAxis = new THREE.Vector3(1, 0, 0);
  xAxis.addScaledVector(zAxis, -xAxis.dot(zAxis));
  if (xAxis.lengthSq() < 1e-12) {
    xAxis.set(0, 1, 0);
    xAxis.addScaledVector(zAxis, -xAxis.dot(zAxis));
  }
  xAxis.normalize();
  // Local Z-up RH: +Z→axis, +X→xRef, +Y→axis×xRef (so X×Y=Z).
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

  const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
  const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  m.setPosition(mid);
  geometry.applyMatrix4(m);
}

function tagObject(
  obj: THREE.Object3D,
  treePath: string,
  opts: { groupId?: string; nodeId?: string; defsPath?: string } = {}
): void {
  const data = {
    treePath,
    defsPath: opts.defsPath ?? (treePath.startsWith("defs:") ? treePath : undefined),
    groupId: opts.groupId,
    nodeId: opts.nodeId,
  };
  obj.traverse((c) => {
    // Do not overwrite a more specific child path already set.
    const prev = c.userData?.svg3dx as { treePath?: string } | undefined;
    if (c !== obj && prev?.treePath && prev.treePath !== treePath) return;
    setPickData(c, data);
  });
}

/** Map a single instruction tree node to a THREE.Object3D. */
export function buildThreeObject(
  inst: GeometryInstruction,
  mode: string = "solid",
  treePath?: string,
  library: MaterialLibrary = new Map(),
  hooks: SceneBuildHooks = {}
): THREE.Object3D | null {
  if (hooks.acceptInstruction && !hooks.acceptInstruction(inst)) return null;

  switch (inst.type) {
    case "primitive": {
      const obj = buildPrimitive(
        inst.kind,
        inst.params,
        inst.transform.m,
        mode,
        inst.styles,
        library
      );
      if (obj) {
        if (inst.id) obj.name = inst.id;
        if (inst.kind === "gltf") {
          obj.userData[SVG3DX_GLTF_ELEMENT_ID] = inst.id?.trim() ?? "";
        }
        if (treePath) {
          tagObject(obj, treePath, {
            groupId: inst.id ?? undefined,
            nodeId: inst.node_id,
          });
        }
        if (isConstructLiveKind(inst.kind)) {
          const live: ConstructLiveData = {
            kind: inst.kind,
            params: inst.params,
            styles: inst.styles,
            mode,
          };
          obj.userData[SVG3DX_CONSTRUCT_LIVE] = live;
        }
        hooks.afterObjectBuilt?.(obj, inst);
      }
      return obj;
    }
    case "group": {
      const g = new THREE.Group();
      if (inst.id) g.name = inst.id;
      const groupPath =
        treePath ?? (inst.id ? `defs:${inst.id}` : undefined);
      if (groupPath) {
        tagObject(g, groupPath, {
          groupId: inst.id ?? undefined,
          nodeId: inst.node_id,
        });
      }
      for (let i = 0; i < inst.children.length; i++) {
        const child = inst.children[i]!;
        const childPath = groupPath ? `${groupPath}.${i}` : undefined;
        const obj = buildThreeObject(child, mode, childPath, library, hooks);
        if (obj) {
          if (childPath) {
            const ownGroup = getPickData(obj)?.groupId;
            tagObject(obj, childPath, {
              // An inlined use already carries the target group id. Do not
              // replace it with the parent group's id — that hides the use.
              groupId: ownGroup ?? inst.id ?? undefined,
              nodeId: child.node_id,
            });
          }
          g.add(obj);
        }
      }
      g.updateMatrix();
      g.applyMatrix4(mat4x3ToMatrix4(inst.transform.m));
      // retainInactive keeps skipped if/if-not trees; hide unless a host reveals.
      if (inst.inactive) {
        g.visible = false;
        g.userData.conditionInactive = true;
        g.traverse((child) => {
          child.userData.conditionInactive = true;
        });
      }
      hooks.afterObjectBuilt?.(g, inst);
      return g;
    }
    case "bool_op": {
      // Outer group carries `s3dx:transform` (gizmo target). CSG/operands stay
      // in the bool-local frame — same contract as `group` / `if` wrappers.
      const g = new THREE.Group();
      g.name = `bool-${inst.op}`;
      if (treePath) {
        tagObject(g, treePath, { nodeId: inst.node_id });
      }
      const obj = buildBoolOp(
        inst,
        mode,
        (child, m, i) =>
          buildThreeObject(
            child,
            m ?? mode,
            treePath ? `${treePath}.${i}` : undefined,
            library,
            hooks
          ),
        library
      );
      if (obj) g.add(obj);
      g.updateMatrix();
      if (inst.transform?.m?.length === 12) {
        g.applyMatrix4(mat4x3ToMatrix4(inst.transform.m));
      }
      hooks.afterObjectBuilt?.(g, inst);
      return g;
    }
    case "instance": {
      // Core currently inlines `<s3dx:use>` as group trees; Instance is latent.
      if (!warnedInstancePlaceholder) {
        warnedInstancePlaceholder = true;
        console.warn(
          "[svg3dx-viewer] GeometryInstruction `instance` has no defs resolve yet; empty placeholder"
        );
      }
      const g = new THREE.Group();
      g.name = `use:${inst.group_id}`;
      if (treePath) {
        tagObject(g, treePath, {
          groupId: inst.group_id,
          nodeId: inst.node_id,
        });
      }
      g.applyMatrix4(mat4x3ToMatrix4(inst.transform.m));
      hooks.afterObjectBuilt?.(g, inst);
      return g;
    }
    case "svg3dx_ref": {
      const g = new THREE.Group();
      g.name = inst.id?.trim() ? inst.id : `svg3dx:${inst.href}`;
      g.userData.svg3dxNestedKey = inst.nested_key;
      g.userData.svg3dxHref = inst.href;
      g.userData.svg3dxModel = inst.model;
      if (treePath) {
        tagObject(g, treePath, { nodeId: inst.node_id });
      }
      const nested = hooks.resolveNested?.(inst.nested_key);
      if (nested) {
        appendNestedGeometry(
          g,
          nested,
          mode,
          treePath,
          library,
          hooks,
          inst.model
        );
      } else if (!warnedMissingNested) {
        warnedMissingNested = true;
        console.warn(
          `[svg3dx-viewer] svg3dx_ref missing nested result for '${inst.nested_key}'`
        );
      }
      g.updateMatrix();
      g.applyMatrix4(mat4x3ToMatrix4(inst.transform.m));
      hooks.afterObjectBuilt?.(g, inst);
      return g;
    }
    default:
      return null;
  }
}

export function buildPrimitive(
  kind: string,
  params: Record<string, Value>,
  transform: number[],
  mode: string,
  styles: Record<string, Value> = {},
  library: MaterialLibrary = new Map()
): THREE.Object3D | null {
  let geometry: THREE.BufferGeometry | null = null;

  if (isConstructLiveKind(kind)) {
    const parts = buildConstructSolidParts(kind, params);
    if (!parts) return null;
    const hasVertexColors = !!parts.geometry.getAttribute("color");
    const solid = meshFromGeometry(
      parts.geometry,
      transform,
      mode,
      styles,
      library,
      hasVertexColors
    );
    return attachOpenCurveLines(solid, parts.openCurves, styles, library);
  }

  switch (kind) {
    case "box": {
      const l = num(param(params, "length"), 1);
      const w = num(param(params, "width"), 1);
      const h = num(param(params, "height"), 1);
      // Spec §3.2.2: length-class attrs must be positive → skip + warn.
      if (!isPositive(l) || !isPositive(w) || !isPositive(h)) return null;
      if (hasParam(params, "lengthVec") || hasParam(params, "widthVec")) {
        const lengthDir = vec3(param(params, "lengthVec"), [1, 0, 0]);
        const widthDir = vec3(param(params, "widthVec"), [0, 1, 0]);
        geometry = bakeBoxInLengthWidthFrame(l, w, h, lengthDir, widthDir);
      } else {
        geometry = new THREE.BoxGeometry(l, w, h);
        geometry.translate(l / 2, w / 2, h / 2);
      }
      break;
    }
    case "sphere": {
      // radius is required (nsdef / spec §3.2.3). Recommended insert is
      // default="50" — not a when-omitted evaluator value. Missing/invalid → skip.
      if (!hasParam(params, "radius")) return null;
      const r = num(param(params, "radius"), NaN);
      if (!isPositive(r)) return null;
      // Icosahedron detail 9 ≈ UV 32×32 triangle count, but edges are
      // near-uniform so the silhouette stays round from every angle.
      // CSG (three-bvh-csg @ three-mesh-bvh 0.10+) stays watertight.
      geometry = new THREE.IcosahedronGeometry(r, 9);
      if (hasParam(params, "center")) {
        const center = vec3(param(params, "center"));
        geometry.translate(center.x, center.y, center.z);
      }
      break;
    }
    case "cylinder": {
      const d = num(param(params, "diameter"), 1);
      if (!isPositive(d)) return null;
      if (
        hasParam(params, "bottomCenterPt") ||
        hasParam(params, "topCenterPt")
      ) {
        const bottom = vec3(param(params, "bottomCenterPt"));
        const top = vec3(param(params, "topCenterPt"), [0, 0, 1]);
        const height = bottom.distanceTo(top);
        if (!isPositive(height)) return null;
        geometry = new THREE.CylinderGeometry(d / 2, d / 2, height, 32);
        alignAxisY(geometry, bottom, top);
      } else {
        const height = num(param(params, "height"), 1);
        if (!isPositive(height)) return null;
        geometry = buildZAxisCylinderGeometry(d / 2, d / 2, height);
      }
      break;
    }
    case "sector-cylinder":
    case "cutcylinder": {
      // Spec: `sector-cylinder` (OCC MakeCylinder(r, h, angle)).
      // `cutcylinder` is a legacy alias. θ=0 at +X, CCW about axis.
      const d = num(param(params, "diameter"), 1);
      if (!isPositive(d)) return null;
      const angleDeg = THREE.MathUtils.clamp(
        num(param(params, "angle"), 360),
        0,
        360
      );
      // angle=0 is degenerate (no swept volume).
      if (!(angleDeg > 0)) return null;
      if (
        hasParam(params, "bottomCenterPt") ||
        hasParam(params, "topCenterPt")
      ) {
        const bottom = vec3(param(params, "bottomCenterPt"));
        const top = vec3(param(params, "topCenterPt"), [0, 0, 1]);
        const height = bottom.distanceTo(top);
        if (!isPositive(height)) return null;
        geometry = buildSectorCylinderGeometry(d / 2, height, angleDeg);
        alignAxisZ(geometry, bottom, top);
      } else {
        const height = num(param(params, "height"), 1);
        if (!isPositive(height)) return null;
        geometry = buildSectorCylinderGeometry(d / 2, height, angleDeg);
        settleZBottomAtOrigin(geometry, height);
      }
      break;
    }
    case "cone": {
      // Spec: diameters/radii positive; `topDiameter="0"` tip is allowed.
      const bottomD = num(param(params, "bottomDiameter"), 1);
      const topD = num(param(params, "topDiameter"), 0);
      if (!isPositive(bottomD) || !isNonNegative(topD)) return null;
      const rb = bottomD / 2;
      const rt = topD / 2;
      if (
        hasParam(params, "bottomCenterPt") ||
        hasParam(params, "topCenterPt")
      ) {
        const bottom = vec3(param(params, "bottomCenterPt"));
        const top = vec3(param(params, "topCenterPt"), [0, 0, 1]);
        const height = bottom.distanceTo(top);
        if (!isPositive(height)) return null;
        // Builder is bottom-at-z=0; alignAxisZ expects a centered Z-up solid.
        geometry = buildZAxisConeGeometry(rb, rt, height);
        geometry.translate(0, 0, -height / 2);
        alignAxisZ(geometry, bottom, top);
      } else {
        const height = num(param(params, "height"), 1);
        if (!isPositive(height)) return null;
        geometry = buildZAxisConeGeometry(rb, rt, height);
      }
      break;
    }
    case "torus": {
      const d1 = num(param(params, "diameter1"), 1);
      const d2 = num(param(params, "diameter2"), 0.2);
      if (!isPositive(d1) || !isPositive(d2)) return null;
      const angleDeg = THREE.MathUtils.clamp(
        num(param(params, "angle"), 360),
        0,
        360
      );
      // angle=0 is degenerate (no toroidal sweep).
      if (!(angleDeg > 0)) return null;
      geometry = new THREE.TorusGeometry(
        d1 / 2,
        d2 / 2,
        16,
        48,
        (angleDeg * Math.PI) / 180
      );
      if (hasParam(params, "torusCenterPt") || hasParam(params, "normal")) {
        const center = vec3(param(params, "torusCenterPt"));
        const normal = vec3(param(params, "normal"), [0, 0, 1]).normalize();
        const quat = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          normal
        );
        geometry.applyQuaternion(quat);
        geometry.translate(center.x, center.y, center.z);
      }
      break;
    }
    case "wedge": {
      // Spec §3.2 / AutoCAD WEDGE: taper along length toward the thin end.
      // topLength = upper-face length from the thick end (0 → pointed).
      const l = num(param(params, "length"), 1);
      const w = num(param(params, "width"), 1);
      const h = num(param(params, "height"), 1);
      if (!isPositive(l) || !isPositive(w) || !isPositive(h)) return null;
      const topL = THREE.MathUtils.clamp(num(param(params, "topLength"), 0), 0, l);
      const lengthDir = hasParam(params, "lengthVec")
        ? vec3(param(params, "lengthVec"), [1, 0, 0])
        : new THREE.Vector3(1, 0, 0);
      const widthDir = hasParam(params, "widthVec")
        ? vec3(param(params, "widthVec"), [0, 1, 0])
        : new THREE.Vector3(0, 1, 0);
      geometry = buildWedgeGeometry(l, w, h, topL, lengthDir, widthDir);
      break;
    }
    case "pyramid": {
      const l = num(param(params, "length"), 1);
      const w = num(param(params, "width"), 1);
      const h = num(param(params, "height"), 1);
      if (!isPositive(l) || !isPositive(w) || !isPositive(h)) return null;
      const topL = Math.max(num(param(params, "topLength"), 0), 0);
      const topWRaw = param(params, "topWidth");
      const topW =
        topWRaw === undefined ? topL : Math.max(num(topWRaw, topL), 0);
      const lengthDir = hasParam(params, "lengthVec")
        ? vec3(param(params, "lengthVec"), [1, 0, 0])
        : new THREE.Vector3(1, 0, 0);
      const widthDir = hasParam(params, "widthVec")
        ? vec3(param(params, "widthVec"), [0, 1, 0])
        : new THREE.Vector3(0, 1, 0);
      geometry = buildPyramidGeometry(
        l,
        w,
        h,
        topL,
        topW,
        lengthDir,
        widthDir
      );
      if (!geometry) return null;
      break;
    }
    case "prism": {
      geometry = buildPrismGeometry(
        num(param(params, "sides"), 6),
        num(param(params, "radius"), 50),
        num(param(params, "height"), 100)
      );
      if (!geometry) return null;
      break;
    }
    case "point": {
      // Positioning points are not drawn by the viewer (no mesh).
      return null;
    }
    case "line": {
      geometry = buildLineGeometry(params);
      if (!geometry) return null;
      return curveFromGeometry(geometry, transform, styles, library);
    }
    case "arc": {
      geometry = buildArcGeometry(params);
      if (!geometry) return null;
      return curveFromGeometry(geometry, transform, styles, library);
    }
    case "path": {
      geometry = buildPathGeometry(params);
      if (!geometry) return null;
      return curveFromGeometry(geometry, transform, styles, library);
    }
    case "section": {
      // Closed → planar face(s); open → stroke wires (same paint as curves).
      return buildSectionObject(
        params as Value,
        transform,
        mode,
        styles,
        library
      );
    }
    case "label": {
      return buildLabelObject(
        params as Record<string, Value>,
        transform,
        styles,
        library
      );
    }
    case "dimension": {
      return buildDimensionObject(
        params as Record<string, Value>,
        transform,
        styles,
        library
      );
    }
    case "text": {
      // Text transparency is fill alpha × material color alpha; opacity is ignored.
      const textStyles = { ...styles };
      delete textStyles.opacity;
      return buildSectionObject(
        {
          shapes: [
            {
              tag: "text",
              text: param(params, "text") ?? "",
              x: param(params, "x") ?? 0,
              y: param(params, "y") ?? 0,
              "font-size": param(params, "font-size") ?? 16,
              "font-family": param(params, "font-family") ?? "Noto Sans SC",
              "text-anchor": param(params, "text-anchor") ?? "start",
              "dominant-baseline":
                param(params, "dominant-baseline") ?? "alphabetic",
            },
          ],
        } as Value,
        transform,
        mode,
        textStyles,
        library
      );
    }
    case "pipe": {
      const outerR = num(param(params, "radius"), 1);
      if (!isPositive(outerR)) return null;
      const inner = param(params, "innerRadius");
      geometry = buildPipeGeometry(
        outerR,
        inner === undefined ? undefined : num(inner, 0),
        param(params, "path"),
        param(params, "outerCorner"),
        param(params, "innerCorner"),
        param(params, "outerCornerRadius"),
        param(params, "innerCornerRadius"),
        param(params, "miterLimit")
      );
      if (!geometry) return null;
      break;
    }
    case "gltf": {
      const hrefVal = param(params, "href");
      const href =
        typeof hrefVal === "string"
          ? hrefVal
          : hrefVal != null
            ? String(hrefVal)
            : "";
      const clipVal = param(params, "clip");
      const clip =
        typeof clipVal === "string"
          ? clipVal.trim()
          : clipVal != null
            ? String(clipVal).trim()
            : "";
      const g = new THREE.Group();
      g.name = "gltf";
      const pending: GltfPendingData = { href, styles, mode, clip };
      g.userData[SVG3DX_GLTF_PENDING] = pending;
      g.applyMatrix4(mat4x3ToMatrix4(transform));
      return g;
    }
    default:
      console.warn(`[svg3dx-three] unsupported primitive: ${kind}`);
      return null;
  }

  const hasVertexColors = !!geometry.getAttribute("color");
  return meshFromGeometry(
    geometry,
    transform,
    mode,
    styles,
    library,
    hasVertexColors
  );
}

/** Standalone section: closed faces + open stroke wires under one transform. */
function buildSectionObject(
  sectionVal: Value,
  transform: number[],
  mode: string,
  styles: Record<string, Value>,
  library: MaterialLibrary
): THREE.Object3D | null {
  const face = buildSectionFaceGeometry(sectionVal);
  const opens = buildSectionOpenCurveGeometries(sectionVal);
  if (!face && opens.length === 0) return null;

  const appearance = resolveAppearance(styles, library);
  const group = new THREE.Group();
  if (face) {
    const material =
      mode === "wireframe"
        ? new THREE.MeshBasicMaterial({ visible: false })
        : toThreeMaterial(appearance, "solid");
    const mesh = new THREE.Mesh(face, material);
    group.add(applyModelDisplayMode(mesh, mode, appearance));
  }
  for (const geom of opens) {
    // Own material per line so dispose on rebuild/refresh is safe.
    const line = new THREE.Line(geom, toThreeLineMaterial(appearance));
    line.userData.svg3dxSectionOpenCurve = true;
    group.add(line);
  }
  group.applyMatrix4(mat4x3ToMatrix4(transform));
  return group;
}

function attachOpenCurveLines(
  solid: THREE.Object3D,
  geoms: THREE.BufferGeometry[],
  styles: Record<string, Value>,
  library: MaterialLibrary
): THREE.Object3D {
  if (!geoms.length) return solid;
  const appearance = resolveAppearance(styles, library);
  // Parent lines under the solid so they share the construct transform.
  // Own material per line so dispose on rebuild/refresh is safe.
  for (const geom of geoms) {
    const line = new THREE.Line(geom, toThreeLineMaterial(appearance));
    line.userData.svg3dxSectionOpenCurve = true;
    solid.add(line);
  }
  return solid;
}

/** Box corner at local origin; optional non-axis-aligned frame (0.1). */
function bakeBoxInLengthWidthFrame(
  length: number,
  width: number,
  height: number,
  lengthVec: THREE.Vector3,
  widthVec: THREE.Vector3
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(length, width, height);
  geometry.translate(length / 2, width / 2, height / 2);

  const xAxis = lengthVec.clone().normalize();
  if (xAxis.lengthSq() < 1e-12) xAxis.set(1, 0, 0);
  let yAxis = widthVec.clone();
  yAxis.addScaledVector(xAxis, -yAxis.dot(xAxis));
  if (yAxis.lengthSq() < 1e-12) {
    yAxis = new THREE.Vector3(0, 1, 0);
    yAxis.addScaledVector(xAxis, -yAxis.dot(xAxis));
  }
  yAxis.normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  geometry.applyMatrix4(m);
  return geometry;
}

/**
 * AutoCAD-style wedge in local length×width×height, then baked into
 * lengthVec / widthVec / (lengthVec×widthVec) world axes.
 *
 * Corner at origin; thick face at length=0; thin end at +length.
 * `topLength` is the top-face extent along length from the thick end
 * (OCC `ltx`); 0 collapses the top to the thick-end ridge.
 *
 * Each triangle owns its own verts + flat normal so sharp edges light correctly.
 */
function buildWedgeGeometry(
  length: number,
  width: number,
  height: number,
  topLength: number,
  lengthVec: THREE.Vector3,
  widthVec: THREE.Vector3
): THREE.BufferGeometry {
  const xAxis = lengthVec.clone().normalize();
  if (xAxis.lengthSq() < 1e-12) xAxis.set(1, 0, 0);

  let yAxis = widthVec.clone();
  yAxis.addScaledVector(xAxis, -yAxis.dot(xAxis));
  if (yAxis.lengthSq() < 1e-12) {
    yAxis = new THREE.Vector3(0, 1, 0);
    yAxis.addScaledVector(xAxis, -yAxis.dot(xAxis));
    if (yAxis.lengthSq() < 1e-12) {
      yAxis = new THREE.Vector3(0, 0, 1);
      yAxis.addScaledVector(xAxis, -yAxis.dot(xAxis));
    }
  }
  yAxis.normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();

  const map = (lx: number, ly: number, lz: number): THREE.Vector3 =>
    new THREE.Vector3()
      .addScaledVector(xAxis, lx)
      .addScaledVector(yAxis, ly)
      .addScaledVector(zAxis, lz);

  // Corner labels in local (length, width, height):
  //   a000 -------- aL00          top ridge / top face at z=height
  //    |  bottom z=0  |
  //   a0W0 -------- aLW0
  const a000 = map(0, 0, 0);
  const aL00 = map(length, 0, 0);
  const aLW0 = map(length, width, 0);
  const a0W0 = map(0, width, 0);
  const a00H = map(0, 0, height);
  const a0WH = map(0, width, height);

  const positions: number[] = [];
  const normals: number[] = [];

  /** a→b→c must be CCW when viewed from outside; normal = (b−a)×(c−a). */
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const n = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a));
    if (n.lengthSq() < 1e-20) return;
    n.normalize();
    for (const p of [a, b, c]) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }
  };

  /** a→b→c→d CCW from outside. */
  const pushQuad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3
  ) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };

  // Bottom (−Z): a000 → a0W0 → aLW0 → aL00
  pushQuad(a000, a0W0, aLW0, aL00);
  // Thick end (−X): a000 → a00H → a0WH → a0W0
  pushQuad(a000, a00H, a0WH, a0W0);

  if (topLength <= 1e-6) {
    // Slope: a00H → aL00 → aLW0 → a0WH
    pushQuad(a00H, aL00, aLW0, a0WH);
    // −Y / +Y triangular sides
    pushTri(a000, aL00, a00H);
    pushTri(a0W0, a0WH, aLW0);
  } else {
    const aT0H = map(topLength, 0, height);
    const aTWH = map(topLength, width, height);
    // Top (+Z)
    pushQuad(a00H, aT0H, aTWH, a0WH);
    // Slope
    pushQuad(aT0H, aL00, aLW0, aTWH);
    // −Y / +Y
    pushQuad(a000, aL00, aT0H, a00H);
    pushQuad(a0W0, a0WH, aTWH, aLW0);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geom;
}

/**
 * Closed sector-cylinder in Z-up local frame (OCC-style):
 * - axis along +Z, centered at origin
 * - θ=0 at +X: (r·cosθ, r·sinθ, z); CCW toward +Y about +Z
 * - curved wall + sector caps + two radial cut faces
 */
function buildSectorCylinderGeometry(
  radius: number,
  height: number,
  angleDeg: number
): THREE.BufferGeometry {
  const angle = THREE.MathUtils.clamp(angleDeg, 0, 360);
  const radialSegments = Math.max(8, Math.ceil(32 * (angle / 360)));

  if (angle >= 360 - 1e-3) {
    // Full cylinder: Three is Y-up — rotate to Z-up for alignAxisZ.
    const full = new THREE.CylinderGeometry(
      radius,
      radius,
      height,
      radialSegments
    );
    full.rotateX(Math.PI / 2);
    return full;
  }

  const thetaLength = (angle * Math.PI) / 180;
  return mergeBufferGeometries([
    sectorCurvedWall(radius, height, thetaLength, radialSegments),
    sectorCapFace(radius, height / 2, thetaLength, radialSegments, true),
    sectorCapFace(radius, -height / 2, thetaLength, radialSegments, false),
    radialCutFace(radius, height, 0, true),
    radialCutFace(radius, height, thetaLength, false),
  ]);
}

/** Lateral wall: θ from 0..thetaLength, z from −h/2..+h/2. */
function sectorCurvedWall(
  radius: number,
  height: number,
  thetaLength: number,
  segments: number
): THREE.BufferGeometry {
  const z0 = -height / 2;
  const z1 = height / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * thetaLength;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const x = radius * c;
    const y = radius * s;
    positions.push(x, y, z0, x, y, z1);
    normals.push(c, s, 0, c, s, 0);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 3;
    const d = a + 2;
    indices.push(a, d, c, a, c, b);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(indices);
  return geom;
}

/** Flat sector disk at z = ±height/2 (θ=0 at +X). */
function sectorCapFace(
  radius: number,
  z: number,
  thetaLength: number,
  segments: number,
  top: boolean
): THREE.BufferGeometry {
  const positions: number[] = [0, 0, z];
  const nz = top ? 1 : -1;
  const normals: number[] = [0, 0, nz];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * thetaLength;
    positions.push(
      radius * Math.cos(theta),
      radius * Math.sin(theta),
      z
    );
    normals.push(0, 0, nz);
  }
  for (let i = 0; i < segments; i++) {
    if (top) indices.push(0, i + 1, i + 2);
    else indices.push(0, i + 2, i + 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(indices);
  return geom;
}

/**
 * Radial cut wall from axis to rim at `theta` (θ=0 → +X).
 * `atStart`: outward = −tangent (−Y at θ=0); else +tangent.
 */
function radialCutFace(
  radius: number,
  height: number,
  theta: number,
  atStart: boolean
): THREE.BufferGeometry {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const z0 = -height / 2;
  const z1 = height / 2;
  // Tangent ∂/∂θ = (−r sin, r cos) → unit (−s, c); outward for start = −tangent.
  const nx = atStart ? s : -s;
  const ny = atStart ? -c : c;

  const positions = new Float32Array([
    0,
    0,
    z0,
    radius * c,
    radius * s,
    z0,
    radius * c,
    radius * s,
    z1,
    0,
    0,
    z1,
  ]);
  const normals = new Float32Array([
    nx,
    ny,
    0,
    nx,
    ny,
    0,
    nx,
    ny,
    0,
    nx,
    ny,
    0,
  ]);
  const indices = atStart ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geom.setIndex(indices);
  return geom;
}

function mergeBufferGeometries(
  geoms: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (const g of geoms) {
    const pos = g.getAttribute("position");
    const nrm = g.getAttribute("normal");
    if (!pos) continue;
    if (!nrm) g.computeVertexNormals();
    const nrmAttr = g.getAttribute("normal");
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (nrmAttr) {
        normals.push(nrmAttr.getX(i), nrmAttr.getY(i), nrmAttr.getZ(i));
      } else {
        normals.push(0, 1, 0);
      }
    }
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        indices.push(idx.getX(i) + vertexOffset);
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices.push(vertexOffset + i);
      }
    }
    vertexOffset += pos.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  out.setIndex(indices);
  return out;
}

function meshFromGeometry(
  geometry: THREE.BufferGeometry,
  transform: number[],
  mode: string,
  styles: Record<string, Value>,
  library: MaterialLibrary,
  vertexColors = false
): THREE.Object3D {
  const appearance = resolveAppearance(styles, library);
  // Shade as solid; wireframe / hidden-line add crease edges in applyModelDisplayMode.
  const material =
    mode === "wireframe"
      ? new THREE.MeshBasicMaterial({ visible: false })
      : toThreeMaterial(appearance, "solid", { vertexColors });
  const mesh = new THREE.Mesh(geometry, material);
  const obj = applyModelDisplayMode(mesh, mode, appearance);
  obj.applyMatrix4(mat4x3ToMatrix4(transform));
  return obj;
}

function curveFromGeometry(
  geometry: THREE.BufferGeometry,
  transform: number[],
  styles: Record<string, Value>,
  library: MaterialLibrary
): THREE.Object3D {
  const appearance = resolveAppearance(styles, library);
  const line = new THREE.Line(geometry, toThreeLineMaterial(appearance));
  line.applyMatrix4(mat4x3ToMatrix4(transform));
  return line;
}
