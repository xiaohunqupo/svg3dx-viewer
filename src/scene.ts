import * as THREE from "three";
import { DEFAULT_EYE_OFFSET, WORLD_UP } from "./coords.js";
import { browseFitClipPlanes } from "./browseOrbit.js";
import { buildThreeObject } from "./primitive.js";
import { resolveActiveModel } from "./model.js";
import { mat4x3ToMatrix4 } from "./transform.js";
import { getPickData, setPickData, remapAsModelUse } from "./pick.js";
import {
  materialLibraryFromResult,
  rebindAppearanceMaps,
  type MaterialLibrary,
} from "./materials.js";
import { buildSvg2dObjects } from "./svg2d.js";
import { recomputeBoolFallbacks } from "./bool.js";
import {
  hydrateGltfPlaceholders,
  SVG3DX_GLTF_INSTANCE,
  type GltfAssetUrlMap,
} from "./gltf.js";
import { TextureRuntime, withTextureLookup } from "./textures.js";
import {
  defaultFontReady,
  ensureDefaultFont,
  syncDocumentFonts,
} from "./fontOutlines.js";
import type {
  EvaluationResult,
  GeometryInstruction,
  ModelDesc,
  NodeChange,
} from "./types.js";
import type { SceneBuildHooks } from "./sceneBuild.js";

export type { SceneBuildHooks } from "./sceneBuild.js";

export interface FitCameraOptions {
  /**
   * Eye offset from target (default: CAD iso).
   * Use `TOP_EYE_OFFSET` for the ViewHelper +Z (top-down) home.
   */
  eyeOffset?: THREE.Vector3;
  /** Frame this object instead of the whole scene root. */
  object?: THREE.Object3D;
}

/** Framing pose for fit / progressive camera tracking. */
export type FitPose = {
  center: THREE.Vector3;
  eye: THREE.Vector3;
  dist: number;
  radius: number;
  near: number;
  far: number;
  empty: boolean;
};

type ProgressiveBindState = {
  mode: string;
  library: MaterialLibrary;
  model: ModelDesc | null;
  groupsById: Map<string, GeometryInstruction>;
  /** group_id → first use index already placed (for multi-use later). */
  placedUses: Set<string>;
};

/** Low-level scene binder: EvaluationResult → THREE objects. */
export class Svg3dxViewer {
  readonly scene: THREE.Scene;
  readonly root: THREE.Group;
  /**
   * With a model active, also keep each defs group — hidden — at that group's
   * own transform (host may show one definition in world space).
   */
  includeDefsWorld = false;
  /** Optional host hooks for instruction → Object3D construction. */
  buildHooks: SceneBuildHooks = {};
  /** Document texture runtime (procedural bake + external image load). */
  readonly textures = new TextureRuntime();
  private progressive: ProgressiveBindState | null = null;
  /** Flattened nested `<s3dx:svg3dx>` results from the last EvaluationResult. */
  private nestedByKey: Record<string, EvaluationResult> = {};
  /** False when progressive batches meshed text before fonts were ready. */
  private fontsReadyForBind = false;

  constructor(scene?: THREE.Scene) {
    this.scene = scene ?? new THREE.Scene();
    this.root = new THREE.Group();
    this.root.name = "svg3dx";
    this.scene.add(this.root);
  }

  /** Hooks with nested lookup filled from the current evaluation result. */
  private effectiveBuildHooks(): SceneBuildHooks {
    const nested = this.nestedByKey;
    return {
      ...this.buildHooks,
      resolveNested: (key) =>
        this.buildHooks.resolveNested?.(key) ?? nested[key],
    };
  }

  private adoptNestedMap(result?: EvaluationResult | null): void {
    const raw = result?.nested;
    this.nestedByKey = raw && typeof raw === "object" ? { ...raw } : {};
  }

  clear(): void {
    this.textures.syncFromDescs([]);
    while (this.root.children.length) {
      const child = this.root.children[0];
      this.root.remove(child);
      disposeObject(child);
    }
    this.progressive = null;
    this.nestedByKey = {};
  }

  /**
   * Start a progressive bind: clear scene and prepare mode/materials.
   * Pass partial meta (models/materials/warnings) when known; may be updated
   * again in `finishProgressiveBind` with the final EvaluationResult.
   */
  beginProgressiveBind(
    meta: Pick<
      EvaluationResult,
      "models" | "materials" | "textures" | "warnings"
    > & {
      active_model?: string | null;
    },
    modeOverride?: string
  ): void {
    this.clear();
    this.fontsReadyForBind = defaultFontReady();
    this.textures.syncFromDescs(meta.textures);
    for (const w of meta.warnings ?? []) {
      console.warn("[svg3dx-viewer]", w);
    }
    const resultLike = {
      instructions: [] as GeometryInstruction[],
      models: meta.models ?? [],
      materials: meta.materials,
      textures: meta.textures,
      active_model: meta.active_model ?? null,
      warnings: meta.warnings ?? [],
    } satisfies EvaluationResult;
    const model = resolveActiveModel(resultLike);
    const mode = modeOverride ?? model?.mode ?? "solid";
    const library = materialLibraryFromResult(meta.materials);
    this.progressive = {
      mode,
      library,
      model,
      groupsById: new Map(),
      placedUses: new Set(),
    };
  }

  /**
   * Append one progressive eval batch (typically one top-level group).
   * When a model is active, places matching `<s3dx:use>` instances.
   */
  appendInstructions(insts: GeometryInstruction[]): void {
    const state = this.progressive;
    if (!state) {
      throw new Error("appendInstructions requires beginProgressiveBind");
    }
    for (const inst of insts) {
      if (inst.type === "group" && inst.id) {
        state.groupsById.set(inst.id, inst);
      }
    }

    const { model, mode, library } = state;
    withTextureLookup(this.textures, () => {
    if (model && model.uses.length > 0) {
      for (let i = 0; i < model.uses.length; i++) {
        const use = model.uses[i]!;
        if (!use.group_id) continue;
        const src = state.groupsById.get(use.group_id);
        if (!src) continue;
        const placeKey = `${use.group_id}#${i}`;
        if (state.placedUses.has(placeKey)) continue;
        state.placedUses.add(placeKey);
        const defsPath = `defs:${use.group_id}`;
        const obj = buildThreeObject(
          src,
          mode,
          defsPath,
          library,
          this.effectiveBuildHooks()
        );
        if (!obj) continue;
        const usePath = `model:${model.id}.${i}`;
        obj.name = `use:${use.group_id}`;
        remapAsModelUse(obj, usePath, use.group_id);
        if (use.transform?.m?.length) {
          obj.applyMatrix4(mat4x3ToMatrix4(use.transform.m));
        }
        obj.userData.svg3dxGroupId = use.group_id;
        this.root.add(obj);
      }
    } else {
      for (const inst of insts) {
        const path =
          inst.type === "group" && inst.id ? `defs:${inst.id}` : undefined;
        const obj = buildThreeObject(
          inst,
          mode,
          path,
          library,
          this.effectiveBuildHooks()
        );
        if (obj) {
          if (inst.type === "group" && inst.id) {
            obj.userData.svg3dxGroupId = inst.id;
          }
          this.root.add(obj);
        }
      }
    }
    });
  }

  /**
   * Finalize progressive bind: optional defs-world copies, SVG 2D, glTF, bools.
   * Prefer passing the complete EvaluationResult from session finish.
   */
  async finishProgressiveBind(
    result?: EvaluationResult,
    svgText?: string,
    documentBaseUrl?: string,
    assetUrls?: GltfAssetUrlMap,
    modeOverride?: string
  ): Promise<void> {
    let state = this.progressive;
    if (result) {
      for (const w of result.warnings) {
        console.warn("[svg3dx-viewer]", w);
      }
      if (!state) {
        this.beginProgressiveBind(result, modeOverride);
        state = this.progressive!;
        for (const inst of result.instructions) {
          if (inst.type === "group" && inst.id) {
            state.groupsById.set(inst.id, inst);
          }
        }
      } else {
        state.model = resolveActiveModel(result);
        state.library = materialLibraryFromResult(result.materials);
        this.textures.syncFromDescs(result.textures);
        if (modeOverride) state.mode = modeOverride;
        else if (state.model?.mode) state.mode = state.model.mode;
        for (const inst of result.instructions) {
          if (inst.type === "group" && inst.id) {
            state.groupsById.set(inst.id, inst);
          }
        }
      }
    }
    if (!state) {
      throw new Error("finishProgressiveBind requires beginProgressiveBind or result");
    }

    if (result) this.adoptNestedMap(result);

    // Progressive batches run before `result.nested` is available, so any
    // `svg3dx_ref` leaves were empty placeholders — rebuild with the map.
    if (result?.nested && Object.keys(result.nested).length > 0) {
      await this.fromResult(
        result,
        modeOverride,
        svgText,
        documentBaseUrl,
        assetUrls
      );
      return;
    }

    this.textures.setDocumentContext({ documentBaseUrl, assetUrls });

    const fontResult = result ?? undefined;
    await syncDocumentFonts(
      fontResult?.fonts,
      documentBaseUrl,
      assetUrls as Record<string, string> | undefined
    );

    if (
      result &&
      !this.fontsReadyForBind &&
      evaluationHasText(result)
    ) {
      await this.fromResult(
        result,
        modeOverride,
        svgText,
        documentBaseUrl,
        assetUrls
      );
      return;
    }

    // Image maps start loading in syncFromDescs; wait before rebinding so
    // solid meshes don't stay at fill×material.color (often pure white).
    await this.textures.ensureAll();

    await withTextureLookup(this.textures, async () => {
      rebindAppearanceMaps(this.root, this.textures);

      if (this.includeDefsWorld && state.model && state.model.uses.length > 0) {
        for (const [id, src] of state.groupsById) {
          const obj = buildThreeObject(
            src,
            state.mode,
            `defs:${id}`,
            state.library,
            this.effectiveBuildHooks()
          );
          if (!obj) continue;
          obj.name = `defs-world:${id}`;
          obj.visible = false;
          obj.userData.defsWorld = id;
          this.root.add(obj);
        }
      }

      if (svgText) {
        const svg2d = buildSvg2dObjects(svgText);
        if (svg2d) this.root.add(svg2d);
      }

      await hydrateGltfPlaceholders(
        this.root,
        documentBaseUrl,
        state.library,
        assetUrls,
        { afterInstance: this.buildHooks.afterGltfHydrated }
      );
      recomputeBoolFallbacks(this.root, state.mode, state.library);
      // Bool rebuild may create new materials after maps were ready.
      rebindAppearanceMaps(this.root, this.textures);
    });
    this.progressive = null;
  }

  /**
   * Bind evaluated geometry into the scene, then asynchronously load any
   * `s3dx:gltf` placeholders (relative `href` resolved against `documentBaseUrl`).
   */
  async fromResult(
    result: EvaluationResult,
    modeOverride?: string,
    svgText?: string,
    documentBaseUrl?: string,
    assetUrls?: GltfAssetUrlMap
  ): Promise<void> {
    await syncDocumentFonts(
      result.fonts,
      documentBaseUrl,
      assetUrls as Record<string, string> | undefined
    );
    this.beginProgressiveBind(result, modeOverride);
    this.fontsReadyForBind = true;
    this.adoptNestedMap(result);
    this.appendInstructions(result.instructions);
    // Nested already adopted — skip the nested-rebuild branch in finish.
    const finishResult: EvaluationResult = {
      ...result,
      nested: {},
    };
    await this.finishProgressiveBind(
      finishResult,
      svgText,
      documentBaseUrl,
      assetUrls,
      modeOverride
    );
    // Restore nested map for later incremental updates.
    this.adoptNestedMap(result);
  }

  /**
   * Apply session `NodeChange`s. Prefer in-place leaf patches (param / style /
   * transform-only) so siblings stay put; otherwise replace affected top-level
   * use/group objects. Returns `false` when the host should fall back to full
   * `fromResult` (e.g. empty changes with expected updates, or missing instructions).
   */
  applyUpdateChanges(
    changes: NodeChange[],
    result: EvaluationResult,
    modeOverride?: string
  ): boolean {
    // Empty diff = geometry unchanged; keep the live scene (do not fall back
    // to fromResult → clear, which flashes black on soft document edits).
    if (!changes.length) {
      this.adoptNestedMap(result);
      this.textures.syncFromDescs(result.textures);
      return true;
    }
    this.adoptNestedMap(result);
    const model = resolveActiveModel(result);
    const mode = modeOverride ?? model?.mode ?? "solid";
    const library = materialLibraryFromResult(result.materials);
    this.textures.syncFromDescs(result.textures);
    const groupsById = new Map<string, GeometryInstruction>();
    for (const inst of result.instructions) {
      if (inst.type === "group" && inst.id) {
        groupsById.set(inst.id, inst);
      }
    }

    const inPlace: NodeChange[] = [];
    const touchGroups = new Set<string>();
    let needsFull = false;
    for (const ch of changes) {
      if (isInPlaceEligible(ch)) {
        inPlace.push(ch);
        continue;
      }
      const top = topLevelGroupId(ch.node_id, groupsById);
      if (!top) {
        needsFull = true;
        break;
      }
      touchGroups.add(top);
    }
    if (needsFull) return false;

    // A full group rebuild will recreate these nodes — skip redundant patches.
    const patchChanges = inPlace.filter((ch) => {
      const top = topLevelGroupId(ch.node_id, groupsById);
      return !top || !touchGroups.has(top);
    });

    let ok = true;
    withTextureLookup(this.textures, () => {
      for (const ch of patchChanges) {
        if (
          tryApplyChangeInPlace(
            this.root,
            ch,
            mode,
            library,
            this.effectiveBuildHooks()
          )
        ) {
          continue;
        }
        const top = topLevelGroupId(ch.node_id, groupsById);
        if (!top) {
          ok = false;
          return;
        }
        touchGroups.add(top);
      }
      if (!ok || !touchGroups.size) return;

      for (const groupId of touchGroups) {
        removeRootByGroupId(this.root, groupId);
      }

      if (model && model.uses.length > 0) {
        for (let i = 0; i < model.uses.length; i++) {
          const use = model.uses[i]!;
          if (!use.group_id || !touchGroups.has(use.group_id)) continue;
          const src = groupsById.get(use.group_id);
          if (!src) continue;
          const obj = buildThreeObject(
            src,
            mode,
            `defs:${use.group_id}`,
            library,
            this.effectiveBuildHooks()
          );
          if (!obj) continue;
          obj.name = `use:${use.group_id}`;
          remapAsModelUse(obj, `model:${model.id}.${i}`, use.group_id);
          if (use.transform?.m?.length) {
            obj.applyMatrix4(mat4x3ToMatrix4(use.transform.m));
          }
          obj.userData.svg3dxGroupId = use.group_id;
          this.root.add(obj);
        }
      } else {
        for (const groupId of touchGroups) {
          const src = groupsById.get(groupId);
          if (!src) continue;
          const obj = buildThreeObject(
            src,
            mode,
            `defs:${groupId}`,
            library,
            this.effectiveBuildHooks()
          );
          if (!obj) continue;
          obj.userData.svg3dxGroupId = groupId;
          this.root.add(obj);
        }
      }

      // `removeRootByGroupId` also drops defs-world clones. Restore them for
      // touched groups (incl. on-demand extraDefs) so Studio 定义集 picks stay
      // visible after incremental setExtraDefs — matching finishProgressiveBind.
      if (this.includeDefsWorld && model && model.uses.length > 0) {
        for (const groupId of touchGroups) {
          const src = groupsById.get(groupId);
          if (!src) continue;
          const obj = buildThreeObject(
            src,
            mode,
            `defs:${groupId}`,
            library,
            this.effectiveBuildHooks()
          );
          if (!obj) continue;
          obj.name = `defs-world:${groupId}`;
          obj.visible = false;
          obj.userData.defsWorld = groupId;
          this.root.add(obj);
        }
      }
    });
    return ok;
  }

  /**
   * Replace the paper-plane svg2d overlay from document text.
   * Used after incremental 3D updates so plain SVG markup stays in sync.
   */
  refreshSvg2d(svgText: string | undefined | null): void {
    const doomed: THREE.Object3D[] = [];
    for (const child of this.root.children) {
      if (child.name === "svg2d") doomed.push(child);
    }
    for (const child of doomed) {
      this.root.remove(child);
      disposeObject(child);
    }
    if (!svgText) return;
    const svg2d = buildSvg2dObjects(svgText);
    if (svg2d) this.root.add(svg2d);
  }

  /**
   * Compute framing for current visible content (does not move the camera).
   */
  computeFitPose(
    camera: THREE.PerspectiveCamera,
    options: FitCameraOptions = {}
  ): FitPose {
    const target = options.object ?? this.root;
    target.updateMatrixWorld(true);
    const box = new THREE.Box3();
    expandVisibleBounds(box, target);
    const eye = (options.eyeOffset ?? DEFAULT_EYE_OFFSET).clone().normalize();
    if (box.isEmpty()) {
      const clip = browseFitClipPlanes(10);
      return {
        center: new THREE.Vector3(0, 0, 0),
        eye,
        dist: 10,
        radius: 0,
        near: clip.near,
        far: clip.far,
        empty: true,
      };
    }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    // Degenerate / NaN bounds (e.g. a bad mesh slipped through) → safe empty pose.
    if (
      ![center.x, center.y, center.z, size.x, size.y, size.z].every(Number.isFinite)
    ) {
      const clip = browseFitClipPlanes(10);
      return {
        center: new THREE.Vector3(0, 0, 0),
        eye,
        dist: 10,
        radius: 0,
        near: clip.near,
        far: clip.far,
        empty: true,
      };
    }
    const radius = Math.max(size.length() * 0.5, 1e-3);
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const aspect = Math.max(camera.aspect || 1, 1e-4);
    const fitH = radius / Math.tan(fov / 2);
    const fitW = radius / (Math.tan(fov / 2) * aspect);
    const dist = Math.max(fitH, fitW) * 1.35;
    const clip = browseFitClipPlanes(dist);
    return {
      center,
      eye,
      dist,
      radius,
      near: clip.near,
      far: clip.far,
      empty: false,
    };
  }

  applyFitPose(
    pose: FitPose,
    camera: THREE.PerspectiveCamera,
    controls?: { target: THREE.Vector3; update: () => void }
  ): void {
    camera.up.copy(WORLD_UP);
    camera.position.set(
      pose.center.x + pose.eye.x * pose.dist,
      pose.center.y + pose.eye.y * pose.dist,
      pose.center.z + pose.eye.z * pose.dist
    );
    camera.near = pose.near;
    camera.far = pose.far;
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target.copy(pose.center);
      controls.update();
    } else {
      camera.lookAt(pose.center);
    }
  }

  /**
   * Frame the camera on scene content.
   * @returns `true` when bounds were non-empty and the camera was framed;
   * `false` when empty (still resets to a safe iso so OrbitControls is not singular).
   */
  fitCamera(
    camera: THREE.PerspectiveCamera,
    controls?: { target: THREE.Vector3; update: () => void },
    options: FitCameraOptions = {}
  ): boolean {
    const pose = this.computeFitPose(camera, options);
    this.applyFitPose(pose, camera, controls);
    return !pose.empty;
  }
}

const _fitBox = new THREE.Box3();

/** Param / style / transform updates with stable identity — patch leaves in place. */
function isInPlaceEligible(ch: NodeChange): boolean {
  if (ch.kind !== "updated" || !ch.instruction) return false;
  if (ch.fields?.structure) return false;
  const inst = ch.instruction;
  if (inst.type === "primitive") return true;
  // Transform-only on groups / bool wrappers / instances.
  return !!(
    ch.fields?.transform &&
    !ch.fields.params &&
    !ch.fields.styles
  );
}

function findObjectsByNodeId(
  root: THREE.Object3D,
  nodeId: string
): THREE.Object3D[] {
  const hits: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (getPickData(obj)?.nodeId === nodeId) hits.push(obj);
  });
  return hits;
}

function setLocalTransformFrom12(obj: THREE.Object3D, m12: number[]): void {
  if (!m12 || m12.length < 12) return;
  const m = mat4x3ToMatrix4(m12);
  m.decompose(obj.position, obj.quaternion, obj.scale);
  obj.updateMatrix();
}

function replaceChildKeepingOrder(
  parent: THREE.Object3D,
  oldObj: THREE.Object3D,
  nextObj: THREE.Object3D
): void {
  const i = parent.children.indexOf(oldObj);
  parent.remove(oldObj);
  disposeObject(oldObj);
  parent.add(nextObj);
  if (i < 0) return;
  const kids = parent.children;
  const at = kids.indexOf(nextObj);
  if (at < 0 || at === i) return;
  kids.splice(at, 1);
  kids.splice(i, 0, nextObj);
}

function copyPickOnto(
  target: THREE.Object3D,
  prev: NonNullable<ReturnType<typeof getPickData>>,
  nodeId: string
): void {
  target.traverse((c) => {
    const cur = getPickData(c);
    if (c !== target && cur?.treePath && cur.treePath !== prev.treePath) return;
    setPickData(c, {
      treePath: prev.treePath,
      defsPath: prev.defsPath,
      groupId: prev.groupId,
      nodeId,
    });
  });
}

/**
 * Patch a single NodeChange without rebuilding its top-level group.
 * Returns false when the scene has no matching node (caller escalates).
 */
function tryApplyChangeInPlace(
  root: THREE.Object3D,
  ch: NodeChange,
  mode: string,
  library: MaterialLibrary,
  hooks: SceneBuildHooks
): boolean {
  const inst = ch.instruction;
  if (!inst) return false;
  const targets = findObjectsByNodeId(root, ch.node_id);
  if (!targets.length) return false;

  // Non-primitives only reach here for transform-only (see isInPlaceEligible).
  if (inst.type !== "primitive") {
    if (!inst.transform?.m?.length) return false;
    for (const obj of targets) setLocalTransformFrom12(obj, inst.transform.m);
    return true;
  }

  for (const oldObj of targets) {
    const parent = oldObj.parent;
    if (!parent) return false;
    const prev = getPickData(oldObj);
    const fresh = buildThreeObject(
      inst,
      mode,
      prev?.treePath,
      library,
      hooks
    );
    if (!fresh) return false;
    if (prev) copyPickOnto(fresh, prev, inst.node_id);
    else {
      // Keep node id even when pick metadata was missing.
      fresh.traverse((c) => {
        const cur = getPickData(c);
        if (cur) setPickData(c, { ...cur, nodeId: inst.node_id });
      });
    }
    // Preserve host markers (defs-world / group id) hanging on the leaf itself.
    if (oldObj.userData?.svg3dxGroupId != null) {
      fresh.userData.svg3dxGroupId = oldObj.userData.svg3dxGroupId;
    }
    if (oldObj.userData?.defsWorld != null) {
      fresh.userData.defsWorld = oldObj.userData.defsWorld;
    }
    if (oldObj.name) fresh.name = oldObj.name;
    replaceChildKeepingOrder(parent, oldObj, fresh);
  }
  return true;
}

function topLevelGroupId(
  nodeId: string,
  groupsById: Map<string, GeometryInstruction>
): string | null {
  if (groupsById.has(nodeId)) return nodeId;
  const slash = nodeId.indexOf("/");
  if (slash > 0) {
    const head = nodeId.slice(0, slash);
    if (groupsById.has(head)) return head;
  }
  for (const id of groupsById.keys()) {
    if (nodeId === id || nodeId.startsWith(id + "/") || nodeId.startsWith(id + ".")) {
      return id;
    }
  }
  return null;
}

function removeRootByGroupId(root: THREE.Group, groupId: string): void {
  const doomed: THREE.Object3D[] = [];
  for (const child of root.children) {
    if (
      child.userData?.svg3dxGroupId === groupId ||
      child.userData?.defsWorld === groupId ||
      child.name === `use:${groupId}` ||
      child.name === `defs-world:${groupId}`
    ) {
      doomed.push(child);
    }
  }
  for (const child of doomed) {
    root.remove(child);
    disposeObject(child);
  }
}

/** Bounds of `object` and its visible descendants. Hidden branches are left out. */
function expandVisibleBounds(box: THREE.Box3, object: THREE.Object3D): void {
  if (!object.visible) return;
  // Editor overlays (point billboards, etc.) must not bias framing.
  if (object.userData?.skipFitBounds) {
    for (const child of object.children) expandVisibleBounds(box, child);
    return;
  }
  const geometry = (object as THREE.Mesh).geometry;
  if (geometry) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (geometry.boundingBox && !geometry.boundingBox.isEmpty()) {
      _fitBox.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld);
      const { min, max } = _fitBox;
      if (
        [min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite)
      ) {
        box.union(_fitBox);
      }
    }
  }
  for (const child of object.children) expandVisibleBounds(box, child);
}

function evaluationHasText(result: EvaluationResult): boolean {
  const walk = (insts: GeometryInstruction[]): boolean => {
    for (const inst of insts) {
      if (inst.type === "primitive") {
        if (inst.kind === "text" || inst.kind === "label" || inst.kind === "dimension")
          return true;
        if (inst.kind === "section" && sectionHasText(inst.params)) return true;
        if (
          (inst.kind === "extrude" ||
            inst.kind === "revolve" ||
            inst.kind === "sweep") &&
          sectionHasText(
            inst.params && typeof inst.params === "object"
              ? (inst.params as { section?: unknown }).section
              : undefined
          )
        ) {
          return true;
        }
        if (inst.kind === "loft") {
          const sections = (inst.params as { sections?: unknown } | undefined)
            ?.sections;
          if (Array.isArray(sections) && sections.some((s) => sectionHasText(s))) {
            return true;
          }
        }
      } else if (inst.type === "group" && Array.isArray(inst.children)) {
        if (walk(inst.children)) return true;
      } else if (inst.type === "bool_op" && Array.isArray(inst.operands)) {
        if (walk(inst.operands)) return true;
      }
    }
    return false;
  };
  if (walk(result.instructions)) return true;
  if (result.nested) {
    for (const nested of Object.values(result.nested)) {
      if (evaluationHasText(nested)) return true;
    }
  }
  return false;
}

function sectionHasText(section: unknown): boolean {
  if (!section || typeof section !== "object" || Array.isArray(section)) {
    return false;
  }
  const shapes = (section as { shapes?: unknown }).shapes;
  if (!Array.isArray(shapes)) return false;
  return shapes.some(
    (s) =>
      s &&
      typeof s === "object" &&
      !Array.isArray(s) &&
      (s as { tag?: unknown }).tag === "text"
  );
}

function underGltfInstance(obj: THREE.Object3D): boolean {
  let p: THREE.Object3D | null = obj;
  while (p) {
    if (p.userData?.[SVG3DX_GLTF_INSTANCE]) return true;
    p = p.parent;
  }
  return false;
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((c) => {
    const m = c as THREE.Mesh;
    // glTF instances share geometry/textures with the loader cache — do not dispose
    // those; only drop per-instance materials cloned for fill/--material tint.
    if (underGltfInstance(c)) {
      const mat = m.material;
      if (!mat) return;
      for (const item of Array.isArray(mat) ? mat : [mat]) {
        if (item?.userData?.svg3dxOwnedMaterial) item.dispose();
      }
      return;
    }
    if (m.geometry) m.geometry.dispose();
    const mat = m.material;
    if (mat) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const item of mats) {
        // Document textures live in TextureRuntime's shared cache — never
        // dispose maps here (incremental updates would free still-referenced
        // DataTextures). Material.dispose() does not free textures.
        const map = (item as THREE.MeshBasicMaterial).map;
        if (map?.userData?.svg3dxOwnedTexture) map.dispose();
        item.dispose();
      }
    }
  });
}
