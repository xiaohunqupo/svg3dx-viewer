import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { getPickData, pickPathFromObject } from "./pick.js";
import type { Value } from "./types.js";
import {
  type MaterialLibrary,
  resolveAppearance,
  toThreeLineMaterial,
} from "./materials.js";
import { creaseEdgesGeometry } from "./creaseEdges.js";

/**
 * Normative glTF Y-up → svg3dx Z-up basis conversion C (§3.2.5):
 * (x,y,z)_glTF ↦ (x, -z, y)_svg3dx  ≡  RotX(+90°).
 * Column-major 4×4 matching Three.Matrix4.
 */
export const GLTF_Y_UP_TO_Z_UP = new THREE.Matrix4().set(
  1, 0, 0, 0,
  0, 0, -1, 0,
  0, 1, 0, 0,
  0, 0, 0, 1
);

export const SVG3DX_GLTF_PENDING = "svg3dxGltfPending";

/** Mark hydrated glTF subtrees so scene clear does not dispose shared cache GPU resources. */
export const SVG3DX_GLTF_INSTANCE = "svg3dxGltfInstance";

/** Clip names available on a hydrated instance (viewer extension). */
export const SVG3DX_GLTF_CLIP_NAMES = "svg3dxGltfClipNames";

/** Requested clip name on a hydrated instance; empty / omitted = bind pose. */
export const SVG3DX_GLTF_CLIP = "svg3dxGltfClip";

/** XML `id` of the `s3dx:gltf` placeholder. Empty when the element has no id. */
export const SVG3DX_GLTF_ELEMENT_ID = "svg3dxGltfElementId";

/** Captured local TRS / morph weights used to restore bind pose. */
const SVG3DX_GLTF_BIND_POSE = "svg3dxGltfBindPose";

/** Original materials before wireframe / hidden-line overrides. */
const SVG3DX_GLTF_SOLID_MATERIAL = "svg3dxGltfSolidMaterial";

/** Display mode currently baked onto a hydrated glTF mesh. */
const SVG3DX_GLTF_DISPLAY_MODE = "svg3dxGltfDisplayMode";

export interface GltfPendingData {
  href: string;
  styles: Record<string, Value>;
  mode: string;
  /** Viewer extension: named clip to play after hydrate. Empty = bind pose. */
  clip?: string;
}

export type GltfLoadedAsset = {
  root: THREE.Group;
  animations: THREE.AnimationClip[];
};

const cache = new Map<string, Promise<GltfLoadedAsset>>();

export type GltfAssetUrlMap = Record<string, string>;

let sharedDraco: DRACOLoader | null = null;

/**
 * Decoder files live beside this module so Vite's dependency prebundle cannot
 * rewrite three's `import.meta.url` onto a path that returns the SPA HTML.
 * A production bundler still rewrites these `new URL(..., import.meta.url)`s.
 */
const DRACO_DECODER_PATH = {
  js: new URL("./vendor/draco/draco_wasm_wrapper.js", import.meta.url).href,
  wasm: new URL("./vendor/draco/draco_decoder.wasm", import.meta.url).href,
};

function dracoLoader(): DRACOLoader {
  if (!sharedDraco) {
    sharedDraco = new DRACOLoader();
    // Decoder files stay lazy until the first Draco asset.
    sharedDraco.setDecoderPath(DRACO_DECODER_PATH);
  }
  return sharedDraco;
}

function safeDecodeUri(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Absolute / remote IRI (`https:`, `blob:`, `//…`, …). */
function isAbsoluteOrRemoteIri(href: string): boolean {
  if (href.startsWith("//")) return true;
  const i = href.indexOf(":");
  if (i <= 0) return false;
  const scheme = href.slice(0, i);
  return /^[a-z][a-z0-9+.-]*$/i.test(scheme);
}

/**
 * Normalize a document-relative path. Returns `null` if `..` escapes the
 * document directory (draft relative-path boundary).
 */
export function normalizeDocumentRelativeHref(href: string): string | null {
  const path = href.replace(/\\/g, "/");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

/**
 * `true` when a relative `href` would leave the document directory
 * (`../x`, `assets/../../x`, origin-absolute `/x`). Absolute / remote / `data:` → false.
 */
export function relativeHrefEscapesDocumentDir(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("data:") || isAbsoluteOrRemoteIri(trimmed)) {
    return false;
  }
  if (trimmed.startsWith("/")) return true;
  return normalizeDocumentRelativeHref(trimmed) === null;
}

function lookupAssetUrl(
  ref: string,
  assetUrls?: GltfAssetUrlMap
): string | undefined {
  if (!assetUrls) return undefined;
  const trimmed = ref.trim();
  if (!trimmed) return undefined;
  const decoded = safeDecodeUri(trimmed);
  const noDot = trimmed.replace(/^\.\//, "");
  const baseName = trimmed.split(/[/\\]/).pop() ?? trimmed;
  return (
    assetUrls[trimmed] ??
    assetUrls[noDot] ??
    assetUrls[decoded] ??
    assetUrls[baseName] ??
    assetUrls[`assets/${baseName}`]
  );
}

/**
 * `new URL(rel, base)` requires an absolute base. Studio often passes a
 * path-absolute document root (`/svg3dx-samples/draft-0.2/`); coerce that
 * against the page origin so relative `assets/…` sidecars resolve.
 */
export function coerceAbsoluteBaseUrl(base: string): string {
  const trimmed = base.trim();
  if (!trimmed) return trimmed;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) return trimmed;
  if (typeof window !== "undefined" && window.location?.href) {
    try {
      return new URL(trimmed, window.location.href).href;
    } catch {
      /* fall through */
    }
  }
  try {
    return new URL(trimmed, "http://localhost/").href;
  } catch {
    return trimmed;
  }
}

/**
 * Resolve `href` for loading.
 * 1. Absolute / blob / http(s) IRIs as-is
 * 2. Else look up `assetUrls` (studio local sidecars: `assets/foo.glb` → blob:)
 * 3. Else resolve against document base URL (SVG-style)
 *
 * `documentBaseUrl === ""` means package / sidecar-only mode: do **not** fall
 * back to `window.location.href`. Returns `""` when unresolved in that mode
 * (caller should skip load).
 */
export function resolveGltfUrl(
  href: string,
  documentBaseUrl?: string,
  assetUrls?: GltfAssetUrlMap
): string {
  const trimmed = href.trim();
  if (!trimmed) return trimmed;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) {
    return trimmed;
  }
  // Draft boundary: do not resolve / fetch paths that escape the document dir.
  if (relativeHrefEscapesDocumentDir(trimmed)) {
    return "";
  }
  const mapped = lookupAssetUrl(trimmed, assetUrls);
  if (mapped) return mapped;

  // Explicit empty base: host supplies sidecars only (`.svg3dxz` / IndexedDB).
  if (documentBaseUrl === "") {
    return "";
  }

  const rawBase =
    documentBaseUrl && documentBaseUrl.length > 0
      ? documentBaseUrl
      : typeof window !== "undefined"
        ? window.location.href
        : "file:///";
  const base = coerceAbsoluteBaseUrl(rawBase);
  try {
    // Prefer normalized in-tree form (e.g. assets/../a.glb → a.glb).
    const norm = normalizeDocumentRelativeHref(trimmed) ?? trimmed;
    return new URL(norm, base).href;
  } catch {
    // Do not return a bare relative path — TextureLoader would hit the page
    // root and hosts would see a silent white mesh.
    return "";
  }
}

/**
 * Remap buffer / texture URLs that GLTFLoader resolves relative to a blob: or
 * package entry so studio sidecars (and package-mode relatives) still load.
 */
export function makeGltfLoader(
  documentBaseUrl: string | undefined,
  assetUrls: GltfAssetUrlMap | undefined
): GLTFLoader {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    const mapped = lookupAssetUrl(url, assetUrls);
    if (mapped) return mapped;

    // Absolute blob/http that already resolved — keep unless package mode forbids.
    if (/^(?:blob:|data:|https?:|\/\/)/i.test(url)) {
      return url;
    }

    const resolved = resolveGltfUrl(url, documentBaseUrl, assetUrls);
    return resolved || url;
  });
  const loader = new GLTFLoader(manager);
  loader.setDRACOLoader(dracoLoader());
  loader.setMeshoptDecoder(
    MeshoptDecoder as unknown as Parameters<GLTFLoader["setMeshoptDecoder"]>[0]
  );
  return loader;
}

function cloneGltfRoot(root: THREE.Group): THREE.Group {
  return cloneSkinned(root) as THREE.Group;
}

export function clipNamesOf(animations: THREE.AnimationClip[]): string[] {
  return animations.map((clip, i) => clip.name || `animation_${i}`);
}

type GltfBindPoseNode = {
  node: THREE.Object3D;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
  morph?: number[];
};

/** Snapshot the hydrated instance so a later empty clip can restore bind pose. */
export function captureGltfBindPose(root: THREE.Object3D): void {
  const pose: GltfBindPoseNode[] = [];
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    pose.push({
      node,
      position: node.position.clone(),
      quaternion: node.quaternion.clone(),
      scale: node.scale.clone(),
      morph:
        mesh.isMesh && mesh.morphTargetInfluences
          ? mesh.morphTargetInfluences.slice()
          : undefined,
    });
  });
  root.userData[SVG3DX_GLTF_BIND_POSE] = pose;
}

/** Restore TRS, morph weights, and skeleton bind pose captured at hydrate. */
export function restoreGltfBindPose(root: THREE.Object3D): void {
  const pose = root.userData[SVG3DX_GLTF_BIND_POSE] as
    | GltfBindPoseNode[]
    | undefined;
  if (!pose) return;
  for (const entry of pose) {
    entry.node.position.copy(entry.position);
    entry.node.quaternion.copy(entry.quaternion);
    entry.node.scale.copy(entry.scale);
    if (entry.morph) {
      const influences = (entry.node as THREE.Mesh).morphTargetInfluences;
      if (influences) {
        for (let i = 0; i < influences.length; i++) {
          influences[i] = entry.morph[i] ?? 0;
        }
      }
    }
    const skinned = entry.node as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) skinned.skeleton.pose();
  }
  root.updateMatrixWorld(true);
}

/**
 * Load (or cache-hit) a glTF asset and return a skinned-safe clone plus clips.
 */
export function loadGltfAsset(
  url: string,
  documentBaseUrl: string | undefined,
  assetUrls: GltfAssetUrlMap | undefined
): Promise<GltfLoadedAsset> {
  const hit = cache.get(url);
  if (hit) {
    return hit.then((cached) => ({
      root: cloneGltfRoot(cached.root),
      animations: cached.animations,
    }));
  }
  const loader = makeGltfLoader(documentBaseUrl, assetUrls);
  let pending: Promise<GltfLoadedAsset>;
  pending = new Promise<GltfLoadedAsset>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const root = new THREE.Group();
        root.name = "gltf-asset";
        root.add(gltf.scene);
        resolve({ root, animations: gltf.animations ?? [] });
      },
      undefined,
      (err) => reject(err)
    );
  }).catch((err) => {
    // Only drop *this* attempt — a newer load of the same URL may already be cached.
    if (cache.get(url) === pending) cache.delete(url);
    throw err;
  });
  cache.set(url, pending);
  return pending.then((cached) => ({
    root: cloneGltfRoot(cached.root),
    animations: cached.animations,
  }));
}

/**
 * Optional fill × material multiply onto glTF mesh base colors (§3.2.5 / §8.4).
 * Only applied when styles explicitly carry fill or `--material` (not mere defaults).
 * Fill is sRGB (same as ordinary primitives); glTF `color` is already linear.
 */
function applyOptionalAppearance(
  root: THREE.Object3D,
  styles: Record<string, Value>,
  library: MaterialLibrary
): void {
  const hasFill = styles.fill !== undefined;
  // Core stores presentation `material="…"` as `--material` (see materials.ts).
  const hasMaterial = styles["--material"] !== undefined;
  if (!hasFill && !hasMaterial) return;

  const appearance = resolveAppearance(styles, library);
  const [fr, fg, fb, fa] = appearance.color;
  const tint = new THREE.Color().setRGB(fr, fg, fb, THREE.SRGBColorSpace);

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    // clone shares materials with the cache — clone before mutating.
    const src = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const cloned = src.map((mat) => {
      if (!mat || !("color" in mat)) return mat;
      const m = (mat as THREE.MeshStandardMaterial).clone();
      m.userData.svg3dxOwnedMaterial = true;
      if (m.color) m.color.multiply(tint);
      if ("opacity" in m && typeof m.opacity === "number") {
        m.opacity *= fa;
        m.transparent = m.transparent || fa < 0.999;
      }
      if ("metalness" in m && hasMaterial) {
        m.metalness = appearance.metalness;
        m.roughness = appearance.roughness;
      }
      m.needsUpdate = true;
      return m;
    });
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
  });
}

function disposeGltfEdgeLines(mesh: THREE.Mesh): void {
  const stale = mesh.children.filter((child) => child.userData.svg3dxGltfEdges);
  for (const child of stale) {
    mesh.remove(child);
    const line = child as THREE.LineSegments;
    line.geometry?.dispose();
    const mat = line.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat?.dispose();
  }
  delete mesh.userData.svg3dxGltfEdges;
}

function restoreGltfSolidMaterials(mesh: THREE.Mesh): void {
  const solid = mesh.userData[SVG3DX_GLTF_SOLID_MATERIAL] as
    | THREE.Material
    | THREE.Material[]
    | undefined;
  if (!solid) return;
  const current = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const keep = new Set(Array.isArray(solid) ? solid : [solid]);
  for (const mat of current) {
    if (mat && !keep.has(mat) && mat.userData.svg3dxOwnedMaterial) mat.dispose();
  }
  mesh.material = solid;
}

/**
 * Map viewer display mode onto hydrated glTF meshes (clone materials first).
 * Re-applying a different mode restores the solid materials first so a host
 * can switch solid ↔ wireframe ↔ hidden-line on a standalone preview.
 */
export function applyGltfDisplayMode(
  root: THREE.Object3D,
  mode: string,
  styles?: Record<string, Value>,
  library?: MaterialLibrary
): void {
  const wantEdges = mode === "wireframe" || mode === "hidden-line";
  const appearance =
    styles && library ? resolveAppearance(styles, library) : null;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (mesh.userData[SVG3DX_GLTF_DISPLAY_MODE] === mode) return;

    disposeGltfEdgeLines(mesh);
    restoreGltfSolidMaterials(mesh);
    mesh.userData[SVG3DX_GLTF_DISPLAY_MODE] = wantEdges ? mode : "solid";
    if (!wantEdges) return;

    if (mesh.userData[SVG3DX_GLTF_SOLID_MATERIAL] == null) {
      mesh.userData[SVG3DX_GLTF_SOLID_MATERIAL] = mesh.material;
    }

    const src = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const cloned = src.map((mat) => {
      if (!mat) return mat;
      const m = mat.clone();
      m.userData.svg3dxOwnedMaterial = true;
      if (mode === "wireframe") {
        // Crease lines carry the silhouette; hide faces (keep pickable mesh).
        m.visible = false;
      }
      m.needsUpdate = true;
      return m;
    });
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;

    const edges = creaseEdgesGeometry(mesh.geometry);
    const lineMat =
      mode === "wireframe" && appearance
        ? toThreeLineMaterial(appearance)
        : new THREE.LineBasicMaterial({
            // Wireframe hides faces, so dark crease lines vanish on a dark viewport.
            color: mode === "wireframe" ? 0xd0d7de : 0x222222,
          });
    const line = new THREE.LineSegments(edges, lineMat);
    line.userData.svg3dxGltfEdges = true;
    mesh.add(line);
    mesh.userData.svg3dxGltfEdges = true;
  });
}

export function findGltfClip(
  animations: THREE.AnimationClip[],
  name: string
): THREE.AnimationClip | undefined {
  const want = name.trim();
  if (!want) return undefined;
  const named = animations.find((clip) => clip.name === want);
  if (named) return named;
  const idx = /^animation_(\d+)$/.exec(want);
  if (idx) {
    const i = Number(idx[1]);
    return animations[i];
  }
  return undefined;
}

export type GltfClipBinding = {
  mixer: THREE.AnimationMixer;
  root: THREE.Object3D;
  instance: THREE.Object3D;
  clipName: string;
  duration: number;
};

/** One playing glTF clip, for the studio animation timeline. */
export type GltfClipTrack = {
  path: string;
  /** XML `id` of the `s3dx:gltf` element. Empty when the node has no id. */
  id: string;
  clip: string;
  duration: number;
};

/**
 * Per-scene glTF clip players (viewer extension). Empty clip = no mixer.
 */
export class GltfClipRuntime {
  private bindings: GltfClipBinding[] = [];
  private playing = true;
  /** Shared clip clock (seconds). Loops visually against the longest clip. */
  private time = 0;

  get hasClips(): boolean {
    return this.bindings.length > 0;
  }

  get isPlaying(): boolean {
    return this.playing && this.bindings.length > 0;
  }

  clear(): void {
    for (const bind of this.bindings) {
      bind.mixer.stopAllAction();
      bind.mixer.uncacheRoot(bind.root);
      restoreGltfBindPose(bind.instance);
    }
    this.bindings = [];
    this.time = 0;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    for (const bind of this.bindings) {
      bind.mixer.timeScale = playing ? 1 : 0;
    }
  }

  update(delta: number): void {
    if (!this.playing) return;
    this.time += delta;
    for (const bind of this.bindings) {
      bind.mixer.update(delta);
    }
  }

  getTime(): number {
    return this.time;
  }

  /** Longest bound clip duration, or 0 when nothing is playing. */
  getDuration(): number {
    let max = 0;
    for (const bind of this.bindings) {
      max = Math.max(max, bind.duration);
    }
    return max;
  }

  /** Playhead wrapped onto `[0, duration)` so a looping clip stays on the axis. */
  scrubberTime(): number {
    const axis = this.getDuration();
    if (axis <= 1e-9) return 0;
    const t = Math.max(0, this.time);
    return t % axis;
  }

  /**
   * Seek every bound clip. Each mixer wraps by its own duration so a shorter
   * clip keeps looping while the shared clock follows the longest one.
   */
  setTime(timeSecs: number): void {
    this.time = Math.max(0, timeSecs);
    for (const bind of this.bindings) {
      const local =
        bind.duration > 1e-9 ? this.time % bind.duration : this.time;
      // `mixer.setTime` advances by `timeScale`, which is 0 while paused.
      const scale = bind.mixer.timeScale;
      bind.mixer.timeScale = 1;
      bind.mixer.setTime(local);
      bind.mixer.timeScale = scale;
    }
  }

  listTracks(): GltfClipTrack[] {
    const tracks: GltfClipTrack[] = [];
    for (const bind of this.bindings) {
      // Studio keeps hidden defs-world clones in the scene. Those copies also
      // play the clip, but the timeline should list only what is on screen.
      if (!instancePresented(bind.instance)) continue;
      tracks.push({
        path: pickPathFromObject(bind.instance) ?? "",
        id: gltfElementId(bind.instance),
        clip: bind.clipName,
        duration: bind.duration,
      });
    }
    return tracks;
  }

  /**
   * Bind mixers for hydrated instances that request a clip.
   * `animationsFor` supplies clips for that instance (standalone or cached).
   */
  bindFromRoot(
    root: THREE.Object3D,
    animationsFor: (instance: THREE.Object3D) => THREE.AnimationClip[]
  ): void {
    this.clear();
    root.traverse((obj) => {
      if (!obj.userData?.[SVG3DX_GLTF_INSTANCE]) return;
      const clipName = String(obj.userData[SVG3DX_GLTF_CLIP] ?? "").trim();
      if (!clipName) return;
      const animations = animationsFor(obj);
      const clip = findGltfClip(animations, clipName);
      if (!clip) {
        console.warn(
          `[svg3dx-viewer] glTF clip '${clipName}' not found; showing bind pose`
        );
        return;
      }
      const target = obj.children[0] ?? obj;
      const mixer = new THREE.AnimationMixer(target);
      const action = mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      mixer.timeScale = this.playing ? 1 : 0;
      this.bindings.push({
        mixer,
        root: target,
        instance: obj,
        clipName,
        duration: clip.duration,
      });
    });
  }
}

/** XML id of the glTF placeholder. The hydrated bridge has no document id. */
function gltfElementId(instance: THREE.Object3D): string {
  const host = instance.parent;
  const id = host?.userData?.[SVG3DX_GLTF_ELEMENT_ID];
  return typeof id === "string" ? id.trim() : "";
}

function instancePresented(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function instanceMatchesTreePath(
  instance: THREE.Object3D,
  treePath: string
): boolean {
  let cur: THREE.Object3D | null = instance;
  while (cur) {
    const pick = getPickData(cur);
    if (pick?.treePath === treePath || pick?.defsPath === treePath) return true;
    cur = cur.parent;
  }
  return false;
}

export function collectGltfClipNames(
  root: THREE.Object3D,
  treePath?: string
): string[] {
  const names = new Set<string>();
  const want = treePath?.trim();
  root.traverse((obj) => {
    if (want && !obj.userData?.[SVG3DX_GLTF_INSTANCE]) return;
    if (want && !instanceMatchesTreePath(obj, want)) return;
    const list = obj.userData?.[SVG3DX_GLTF_CLIP_NAMES];
    if (!Array.isArray(list)) return;
    for (const name of list) {
      if (typeof name === "string" && name) names.add(name);
    }
  });
  return [...names];
}

export type GltfHydrateHooks = {
  /** After a glTF asset is attached under its placeholder. */
  afterInstance?: (
    placeholder: THREE.Object3D,
    instance: THREE.Object3D,
    animations: THREE.AnimationClip[]
  ) => void;
};

/**
 * Walk the scene graph and replace glTF placeholders with loaded assets.
 * Applies C at the instance root before authored element transform (already on placeholder).
 * `includeDefsWorld` copies also hydrate (cache clone; no second network fetch).
 */
export async function hydrateGltfPlaceholders(
  root: THREE.Object3D,
  documentBaseUrl: string | undefined,
  library: MaterialLibrary,
  assetUrls?: GltfAssetUrlMap,
  hooks: GltfHydrateHooks = {}
): Promise<void> {
  const placeholders: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.userData?.[SVG3DX_GLTF_PENDING]) placeholders.push(obj);
  });
  if (!placeholders.length) return;

  await Promise.all(
    placeholders.map(async (placeholder) => {
      const data = placeholder.userData[SVG3DX_GLTF_PENDING] as GltfPendingData;
      delete placeholder.userData[SVG3DX_GLTF_PENDING];
      const href = data?.href?.trim();
      if (!href) {
        console.warn("[svg3dx-viewer] s3dx:gltf missing href");
        return;
      }
      if (href.startsWith("data:")) {
        console.warn(
          "[svg3dx-viewer] s3dx:gltf data: URIs are not allowed; skipped"
        );
        return;
      }
      if (href.startsWith("#")) {
        console.warn(
          "[svg3dx-viewer] s3dx:gltf href must not be a fragment (#id); skipped"
        );
        return;
      }
      if (relativeHrefEscapesDocumentDir(href)) {
        console.warn(
          `[svg3dx-viewer] s3dx:gltf href '${href}' escapes the document directory (unsupported); skipped`
        );
        return;
      }
      const url = resolveGltfUrl(href, documentBaseUrl, assetUrls);
      if (!url) {
        console.warn(
          documentBaseUrl === ""
            ? `[svg3dx-viewer] s3dx:gltf '${href}' not in document asset map (package mode); skipped`
            : `[svg3dx-viewer] s3dx:gltf '${href}' could not be resolved; skipped`
        );
        return;
      }
      try {
        const loaded = await loadGltfAsset(url, documentBaseUrl, assetUrls);
        const asset = loaded.root;
        applyOptionalAppearance(asset, data.styles ?? {}, library);
        applyGltfDisplayMode(
          asset,
          data.mode ?? "solid",
          data.styles ?? {},
          library
        );
        const bridge = new THREE.Group();
        bridge.name = "gltf-y-up-to-z-up";
        bridge.userData[SVG3DX_GLTF_INSTANCE] = true;
        bridge.userData[SVG3DX_GLTF_CLIP_NAMES] = clipNamesOf(loaded.animations);
        bridge.userData[SVG3DX_GLTF_CLIP] = (data.clip ?? "").trim();
        bridge.userData.svg3dxGltfAnimations = loaded.animations;
        bridge.applyMatrix4(GLTF_Y_UP_TO_Z_UP);
        bridge.add(asset);
        captureGltfBindPose(bridge);
        hooks.afterInstance?.(placeholder, bridge, loaded.animations);
        placeholder.add(bridge);
      } catch (err) {
        console.warn(
          `[svg3dx-viewer] failed to load glTF '${href}' → ${url}:`,
          err
        );
      }
    })
  );
}

/**
 * Drop cached load promises. Does **not** dispose GPU resources — clones share
 * geometry/textures with the cache root; disposing would break live scenes.
 * Scene clear still disposes per-instance tint materials (`svg3dxOwnedMaterial`).
 */
export function clearGltfCache(): void {
  cache.clear();
}

export function disposeGltfDecoders(): void {
  sharedDraco?.dispose();
  sharedDraco = null;
}
