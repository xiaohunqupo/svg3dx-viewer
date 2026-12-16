import * as THREE from "three";
import { getPickData } from "../pick.js";
import type { ParamMap } from "../wasm.js";
import {
  parseDurationSecs,
  parseRepeat,
  sampleAnimateTransformMatrix,
  sampleScalar,
} from "./sample.js";
import type { AnimationDesc } from "./types.js";

export type TransformBinding = {
  desc: Extract<AnimationDesc, { kind: "transform" }>;
  object: THREE.Object3D;
  /** Authored transform matrix after eval (before animation). */
  baseMatrix: THREE.Matrix4;
};

/** One clock track: root document (`sourceUrl` null) or a nested recipe URL. */
export type ClockTrack = {
  sourceUrl: string | null;
  desc: AnimationDesc;
};

export type AnimationSampleFrame = {
  paramOverrides: ParamMap;
  scopedOverrides: Record<string, ParamMap>;
  /** Nested recipe URL → root-scope param samples. */
  nestedParamOverrides: Record<string, ParamMap>;
  /** Nested recipe URL → groupId → param samples. */
  nestedScopedOverrides: Record<string, Record<string, ParamMap>>;
  paramsChanged: boolean;
};

/**
 * Host-side animation clock state for one loaded document.
 * Param tracks → sampled overrides for re-eval; transform tracks → scene matrices.
 * Nested `<s3dx:svg3dx>` recipes share the same `docTime` (§10).
 */
export class AnimationRuntime {
  private tracks: ClockTrack[] = [];
  private transformBindings: TransformBinding[] = [];
  private playing = false;
  private docTime = 0;
  private lastParamKey = "";

  reset(descs: AnimationDesc[] | undefined | null): void {
    this.resetTracks(tracksFromRoot(descs));
  }

  /** Root + nested recipe tracks on one shared clock. */
  resetTracks(tracks: ClockTrack[] | undefined | null): void {
    this.tracks = Array.isArray(tracks) ? tracks.slice() : [];
    this.transformBindings = [];
    this.docTime = 0;
    this.lastParamKey = "";
    this.playing = this.tracks.length > 0;
  }

  /** Refresh descriptors without resetting the clock (e.g. id / timing edits). */
  replaceDescs(descs: AnimationDesc[] | undefined | null): void {
    this.replaceTracks(tracksFromRoot(descs));
  }

  replaceTracks(tracks: ClockTrack[] | undefined | null): void {
    const next = Array.isArray(tracks) ? tracks.slice() : [];
    const changed = JSON.stringify(this.tracks) !== JSON.stringify(next);
    this.tracks = next;
    // Only invalidate the sample key when descriptors actually change —
    // soft revalidates often re-push the same animation list.
    if (changed) this.lastParamKey = "";
    if (this.tracks.length === 0) this.playing = false;
  }

  clear(): void {
    this.tracks = [];
    this.transformBindings = [];
    this.playing = false;
    this.docTime = 0;
    this.lastParamKey = "";
  }

  get hasAnimations(): boolean {
    return this.tracks.length > 0;
  }

  /** True when any param / scoped-param track is present (can affect any mesh). */
  hasParamTracks(): boolean {
    return this.tracks.some((t) => t.desc.kind === "param");
  }

  /** True when any animateTransform track is present. */
  hasTransformTracks(): boolean {
    return this.tracks.some((t) => t.desc.kind === "transform");
  }

  /** Live transform bindings after `bindTransforms` (may be empty if ids missing). */
  getTransformBindings(): readonly TransformBinding[] {
    return this.transformBindings;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing && this.tracks.length > 0;
  }

  resetClock(): void {
    this.docTime = 0;
    this.lastParamKey = "";
  }

  getDocTime(): number {
    return this.docTime;
  }

  /**
   * Seek document time (seconds). Does not apply samples — call
   * `sampleAtDocTime` / `applyFrame(0, { force: true })`.
   * Keeps `lastParamKey` so scrubbing to an unchanged sample set does not
   * spuriously report `paramsChanged`.
   */
  setDocTime(timeSecs: number): void {
    this.docTime = Math.max(0, timeSecs);
  }

  /**
   * Scrubber length: longest span among animations (indefinite uses one `dur`).
   * Falls back to 1s when none parse.
   */
  getLoopDuration(): number {
    let max = 0;
    for (const { desc } of this.tracks) {
      const timing = desc.timing;
      const dur = parseDurationSecs(timing.dur) ?? 0;
      const begin = timing.begin
        ? (parseDurationSecs(timing.begin) ?? 0)
        : 0;
      const { indefinite, count } = parseRepeat(timing.repeat);
      const cycles = indefinite ? 1 : Math.max(1, count);
      max = Math.max(max, begin + dur * cycles);
    }
    return max > 0 ? max : 1;
  }

  /** True when any track has indefinite `repeat` (`0`). */
  hasIndefiniteLoop(): boolean {
    for (const { desc } of this.tracks) {
      if (parseRepeat(desc.timing.repeat).indefinite) return true;
    }
    return false;
  }

  /**
   * Map absolute document time onto the scrubber range `[0, getLoopDuration()]`.
   * Timeline always runs 0 → end (AE / Premiere style). Indefinite preview
   * loops wrap to 0; each clip stays quiet until its own `begin`.
   * Finite timelines clamp at the end.
   */
  toScrubberTime(docTime: number = this.docTime): number {
    const axis = this.getLoopDuration();
    if (axis <= 0) return 0;
    const t = Math.max(0, docTime);
    if (t < axis) return t;
    if (!this.hasIndefiniteLoop()) return axis;
    return t % axis;
  }

  /** Preview-loop the composition back to 0 (not to each clip's begin). */
  private wrapPlayingClock(): void {
    if (!this.hasIndefiniteLoop()) return;
    const axis = this.getLoopDuration();
    if (axis <= 1e-9 || this.docTime < axis) return;
    this.docTime = this.docTime % axis;
  }

  /** Re-bind transform targets after a scene rebuild. */
  bindTransforms(root: THREE.Object3D): void {
    this.transformBindings = [];
    for (const { sourceUrl, desc } of this.tracks) {
      if (desc.kind !== "transform") continue;
      const id = desc.parent_id;
      if (!id) continue;
      // Bind by XML `id` on `object.name` only. Children inherit pick
      // `groupId` from the parent `<g>` for Studio selection — matching that
      // would premultiply the same animateTransform onto the group AND mesh.
      // Nested tracks stay under the matching `svg3dx_ref` subtree.
      const scope = sourceUrl
        ? findNestedRefRoots(root, sourceUrl)
        : [root];
      for (const scopeRoot of scope) {
        for (const object of findObjectsByXmlId(scopeRoot, id, {
          skipNestedRefs: !sourceUrl,
        })) {
          object.updateMatrix();
          this.transformBindings.push({
            desc,
            object,
            baseMatrix: object.matrix.clone(),
          });
        }
      }
    }
  }

  /**
   * Advance clock (when playing) and apply samples at the current document time.
   * Pass `{ force: true }` to sample while paused (scrubber).
   */
  applyFrame(
    deltaSecs: number,
    options: { force?: boolean } = {}
  ): AnimationSampleFrame | null {
    if (this.tracks.length === 0) return null;
    if (!this.playing && !options.force) return null;
    if (this.playing) {
      this.docTime += Math.max(0, deltaSecs);
      this.wrapPlayingClock();
    }
    return this.sampleAtDocTime();
  }

  /** Apply param + transform samples at `docTime` without advancing the clock. */
  sampleAtDocTime(): AnimationSampleFrame {
    const paramOverrides: ParamMap = {};
    const scopedOverrides: Record<string, ParamMap> = {};
    const nestedParamOverrides: Record<string, ParamMap> = {};
    const nestedScopedOverrides: Record<string, Record<string, ParamMap>> = {};

    for (const { sourceUrl, desc } of this.tracks) {
      if (desc.kind !== "param") continue;
      const v = sampleScalar(desc.timing, this.docTime);
      if (v == null) continue;
      const bare = desc.attribute_name.replace(/^--/, "");
      if (sourceUrl) {
        if (desc.root_scope) {
          if (!nestedParamOverrides[sourceUrl]) {
            nestedParamOverrides[sourceUrl] = {};
          }
          nestedParamOverrides[sourceUrl]![bare] = v;
          continue;
        }
        const gid = desc.parent_id;
        if (!gid) continue;
        if (!nestedScopedOverrides[sourceUrl]) {
          nestedScopedOverrides[sourceUrl] = {};
        }
        const groups = nestedScopedOverrides[sourceUrl]!;
        if (!groups[gid]) groups[gid] = {};
        groups[gid]![bare] = v;
        continue;
      }
      if (desc.root_scope) {
        paramOverrides[bare] = v;
        continue;
      }
      const gid = desc.parent_id;
      if (!gid) continue;
      if (!scopedOverrides[gid]) scopedOverrides[gid] = {};
      scopedOverrides[gid]![bare] = v;
    }

    const key = JSON.stringify({
      r: paramOverrides,
      s: scopedOverrides,
      nr: nestedParamOverrides,
      ns: nestedScopedOverrides,
    });
    const paramsChanged = key !== this.lastParamKey;
    if (paramsChanged) this.lastParamKey = key;

    for (const bind of this.transformBindings) {
      const mAnim = sampleAnimateTransformMatrix(
        bind.desc.transform_type,
        bind.desc.timing,
        this.docTime
      );
      if (!mAnim) {
        bind.object.matrix.copy(bind.baseMatrix);
      } else {
        bind.object.matrix.copy(bind.baseMatrix);
        bind.object.matrix.premultiply(mAnim);
      }
      bind.object.matrix.decompose(
        bind.object.position,
        bind.object.quaternion,
        bind.object.scale
      );
      bind.object.matrixWorldNeedsUpdate = true;
    }

    return {
      paramOverrides,
      scopedOverrides,
      nestedParamOverrides,
      nestedScopedOverrides,
      paramsChanged,
    };
  }
}

function tracksFromRoot(
  descs: AnimationDesc[] | undefined | null
): ClockTrack[] {
  if (!Array.isArray(descs)) return [];
  return descs.map((desc) => ({ sourceUrl: null, desc }));
}

/** `svg3dx_ref` groups for a nested recipe href. */
export function findNestedRefRoots(
  root: THREE.Object3D,
  href: string
): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.userData?.svg3dxHref === href) out.push(obj);
  });
  return out;
}

/** Every object whose `name` equals the XML `id` (transform animation hosts). */
export function findObjectsByXmlId(
  root: THREE.Object3D,
  xmlId: string,
  options: { skipNestedRefs?: boolean } = {}
): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const skipNested = options.skipNestedRefs === true;
  root.traverse((obj) => {
    if (skipNested && isInsideNestedRef(obj, root)) return;
    if (obj.name === xmlId) out.push(obj);
  });
  return out;
}

function isInsideNestedRef(obj: THREE.Object3D, stop: THREE.Object3D): boolean {
  let p: THREE.Object3D | null = obj.parent;
  while (p && p !== stop) {
    if (typeof p.userData?.svg3dxHref === "string") return true;
    p = p.parent;
  }
  return false;
}

/** Every object whose pick data groupId / nodeId / name matches. */
export function findObjectsByGroupId(
  root: THREE.Object3D,
  groupId: string
): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (objectMatchesGroupId(obj, groupId)) out.push(obj);
  });
  return out;
}

function objectMatchesGroupId(obj: THREE.Object3D, groupId: string): boolean {
  const data = getPickData(obj);
  return (
    obj.name === groupId ||
    data?.groupId === groupId ||
    data?.nodeId === groupId
  );
}
