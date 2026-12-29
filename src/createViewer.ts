import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  BrowseWheelDolly,
  browseWheelStepDistance,
  browseWheelUnits,
  configureBrowseOrbitControls,
  onBrowseOrbitStart,
  type BrowseOrbitControls,
} from "./browseOrbit.js";
import {
  createBrowseFirstPerson,
  type BrowseFirstPerson,
} from "./browseFirstPerson.js";
import { WalkHintsOverlay } from "./WalkHintsOverlay.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { OutlinePass } from "three/addons/postprocessing/OutlinePass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { OverlayScenesPass } from "./overlayPass.js";
import { ViewHelper } from "./vendor/ViewHelper.js";
import {
  applyWorldUp,
  DEFAULT_EYE_OFFSET,
  TOP_EYE_OFFSET,
  WORLD_UP,
} from "./coords.js";
import { Svg3dxViewer, type FitPose } from "./scene.js";
import { ParamPanel } from "./ParamPanel.js";
import { ModelBar } from "./ModelBar.js";
import { ParamsBar, type ParamRowState } from "./ParamsBar.js";
import { DisplayModeBar, type DisplayModeState } from "./DisplayModeBar.js";
import { AnnotationBar } from "./AnnotationBar.js";
import {
  AnnotationOverlay,
  applyAnnotationVisibility,
  evaluationHasAnnotation,
  SVG3DX_ANNOTATION,
  SVG3DX_ANNOTATION_VALUE,
  type AnnotationValueDetail,
} from "./annotations.js";
import {
  currentParamNumber,
  dimensionDriveParam,
  formatParamNumber,
  parseDimensionMeasure,
  scaledParamValue,
} from "./dimensionParam.js";
import { GltfChromeBar } from "./GltfChromeBar.js";
import {
  SettingsBar,
  normalizePixelRatioLevel,
  type AntialiasLevel,
  type AnisotropyLevel,
  type QualityPreset,
  type ViewerUiState,
} from "./SettingsBar.js";
import {
  clampAnisotropy,
  detectGpuQuality,
  maxPixelRatioForAntialias,
  probeGpuQuality,
  resolveQualityPreset,
  type GpuQualityProfile,
} from "./gpuQuality.js";
import {
  loadPersistedViewerUi,
  savePersistedViewerUi,
} from "./viewerUiPersistence.js";
import { ensureChromeStyles, VIEWER_ROOT_CLASS } from "./chromeStyles.js";
import { isCssPresented } from "./cssPresentation.js";
import {
  detectViewerLocale,
  type ViewerLocale,
} from "./chromeLocale.js";
import {
  emptyEvaluationResult,
  isSvg3dxDocument,
} from "./documentKind.js";
import {
  extractStyleParams,
  externalOverridesFromDisplay,
  listParams,
  pruneOverridesToSeed,
  seedParamsFromDeclared,
} from "./params.js";
import {
  OUTLINE_OVERLAY_FS_ALPHA,
  SELECTION_EDGE,
  SELECTION_EDGE_HIDDEN,
  SELECTION_OUTLINE_TUNING,
  applySelectionEdgeColors,
} from "./selectionStyle.js";
import {
  DocumentEvalSession,
  initWasm,
  type ParamMap,
} from "./wasm.js";
import {
  ensureDefaultFont,
  syncDocumentFonts,
  takeFontWarnings,
} from "./fontOutlines.js";
import type { EvalBatch, EvaluationResult, UpdateResult } from "./types.js";
import { PlaneHelper } from "./PlaneHelper.js";
import { collectClockTracks } from "./animation/collectTracks.js";
import { AnimationRuntime } from "./animation/runtime.js";
import type { AnimationDesc } from "./animation/types.js";
import {
  applyGltfDisplayMode,
  captureGltfBindPose,
  clearGltfCache,
  clipNamesOf,
  collectGltfClipNames,
  disposeGltfDecoders,
  GLTF_Y_UP_TO_Z_UP,
  GltfClipRuntime,
  hydrateGltfPlaceholders,
  loadGltfAsset,
  SVG3DX_GLTF_CLIP,
  SVG3DX_GLTF_CLIP_NAMES,
  SVG3DX_GLTF_INSTANCE,
  type GltfAssetUrlMap,
} from "./gltf.js";
import { collectNestedDocuments } from "./nestedDocs.js";
import {
  materialLibraryFromResult,
  rebindAppearanceMaps,
} from "./materials.js";
import { recomputeBoolFallbacks } from "./bool.js";
import { withTextureLookup } from "./textures.js";

export type LoadPhase =
  | "parsing"
  | "evaluating"
  | "building"
  | "assets"
  | "done";

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// Before any Object3D / lookAt / controls: svg3dx Z-up.
applyWorldUp();

const PICK_DRAG_PX = 5;
const AXES_UNIT = 1;
/** Unit size for PlaneHelper before screen-based scaling. */
const PLANE_UNIT = 10;
/** Soft blue-gray so the plane stays readable over pale/white faces. */
const PLANE_COLOR = 0x7eb6e8;
/** Plane edge length as a fraction of the shorter viewport side (world units). */
const PLANE_SCREEN_FRACTION = 0.55;
/** AxesHelper length vs plane half-extent (>1 → tips past the plane edge). */
const AXES_OVER_PLANE_HALF = 1.15;
/**
 * Default CSS px reserved above ViewHelper when the settings gear is shown.
 * Intentionally less than a full gear row (10+28+2) so the gizmo stays compact;
 * axis discs sit below the gear and the regions may still overlap.
 * Hosts override via `viewHelperMarginTop`.
 */
const VIEW_HELPER_SETTINGS_MARGIN_TOP = 12;

export interface CreateViewerOptions {
  /** Mount param panel into this element (optional). */
  paramsEl?: HTMLElement | null;
  /** Initial external params. */
  params?: ParamMap;
  /** Prefer this s3dx:model id. */
  model?: string;
  /**
   * Keep skipped if/if-not branches in evaluation results (default false).
   * Hosts that preview false branches (e.g. an editor) set this true.
   */
  retainInactive?: boolean;
  /**
   * Extra named defs `<g>` ids to evaluate beyond the active model
   * (on-demand preview). Empty by default.
   */
  extraDefs?: string[];
  /** Render mode override: solid | wireframe | hidden-line */
  mode?: string;
  background?: number | string;
  onParamsChange?: (params: ParamMap) => void;
  onWarnings?: (warnings: string[]) => void;
  onResult?: (result: EvaluationResult) => void;
  /** Fired when the user picks a model from the top-left Model bar. */
  onModelChange?: (modelId: string) => void;
  /**
   * Show top-left Model label + select (default true).
   * Hidden automatically when the document has no models.
   */
  modelBar?: boolean;
  /**
   * Show collapsible Params panel under the Model bar (default true).
   * Lists `:root` external params; edits re-evaluate the model.
   * Hidden automatically for plain SVG (no `urn:s3dx:draft:0.2` binding).
   */
  paramsBar?: boolean;
  /**
   * Show Kernel / svg3dx display-mode toggles for plain SVG (default true).
   * Both modes start enabled. Hidden for svg3dx documents.
   */
  displayModeBar?: boolean;
  /**
   * Show top-right settings gear menu (default true).
   * The menu can also hide this button itself; restore via `setUiState`.
   */
  settingsBar?: boolean;
  /**
   * Overlay chrome language (`zh` / `en`). Default: browser language.
   * Call `setLocale` later when the host app language changes.
   */
  locale?: ViewerLocale;
  /**
   * Show top-right orientation gizmo (default true).
   * When false, the helper is not rendered and its clicks are ignored.
   */
  viewHelper?: boolean;
  /**
   * Extra CSS px above ViewHelper while the settings gear is visible
   * (default `12`). Use `0` to flush top-right; raise if a host chrome
   * needs more clearance. Ignored when `viewHelper` / settings gear is off.
   */
  viewHelperMarginTop?: number;
  /**
   * Handle ViewHelper gizmo clicks (default true).
   * Set false when a host (e.g. studio interact) owns pointer routing.
   * Ignored when `viewHelper` is false.
   */
  viewHelperClick?: boolean;
  /**
   * Show world-origin XYZ axes via official `THREE.AxesHelper` (default true).
   * Length is slightly longer than the PlaneHelper half-extent.
   */
  axesHelper?: boolean;
  /**
   * Show world XY reference plane (`PlaneHelper`: outer frame + fill, default true).
   * Alias: `gridHelper`.
   */
  planeHelper?: boolean;
  /** @deprecated Use `planeHelper`. */
  gridHelper?: boolean;
  /**
   * Hold-RMB WASD first-person walk (default true).
   * Set false only when the host must fully own RMB (rare).
   */
  firstPersonWalk?: boolean;
  /**
   * Delay before RMB enters walk (ms). Default 0 (immediate, Z_DBWeb-style).
   * Studio Interact uses a short hold so RMB click / double-click drill-up still work.
   */
  firstPersonWalkHoldMs?: number;
  /**
   * Show first-person control key legend while holding RMB (default true).
   * Also available in the settings menu as「操作提示」. Ignored when walk is off.
   */
  operationHints?: boolean;
  /**
   * Quality preset that picks MSAA + anisotropy from GPU tier.
   * Default `auto` (or last persisted value when `persistUiState` is on).
   * Explicit `antialias` / `anisotropy` override the resolved values.
   */
  quality?: QualityPreset;
  /**
   * MSAA sample count for the EffectComposer path: 0 | 2 | 4 | 8.
   * Default comes from `quality` (auto → GPU tier). 0 disables antialiasing.
   */
  antialias?: AntialiasLevel;
  /**
   * Texture anisotropic filtering: 1 | 2 | 4 | 8 | 16.
   * Default comes from `quality` (auto → GPU tier). 1 disables anisotropy.
   */
  anisotropy?: AnisotropyLevel;
  /**
   * Remember quality / AA / AF / PR / IBL in `localStorage` so Browse → Edit
   * remounts keep the same display settings. Default true. Host `quality` /
   * `antialias` / `anisotropy` still win over the saved snapshot.
   */
  persistUiState?: boolean;
  /**
   * Base URL for resolving relative `s3dx:gltf` hrefs (and future assets).
   * Defaults to `window.location.href` when unset.
   */
  documentBaseUrl?: string;
  /**
   * Local sidecar assets: relative path (e.g. `assets/foo.glb`) → fetchable URL.
   * Takes precedence over documentBaseUrl for matching hrefs.
   */
  documentAssetUrls?: Record<string, string>;
  /**
   * Show a 2px top progress line while loading / updating (default true).
   */
  showLoadProgress?: boolean;
  /** Optional host hook for load / update phases. */
  onLoadPhase?: (phase: LoadPhase) => void;
  /** Optional host hook for each progressive eval batch. */
  onEvalBatch?: (batch: EvalBatch) => void;
}

/**
 * Embeddable svg3dx 查看器：在 container 内创建 canvas + 可选参数面板。
 */
export async function createViewer(
  container: HTMLElement,
  options: CreateViewerOptions = {}
): Promise<EmbedViewer> {
  await initWasm();
  const viewer = new EmbedViewer(container, options);
  return viewer;
}

export class EmbedViewer {
  readonly container: HTMLElement;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly viewHelper: ViewHelper;
  readonly viewer: Svg3dxViewer;
  readonly paramPanel: ParamPanel | null;
  readonly modelBar: ModelBar | null;
  readonly paramsBar: ParamsBar | null;
  readonly displayModeBar: DisplayModeBar | null;
  readonly annotationBar: AnnotationBar | null;
  readonly gltfChromeBar: GltfChromeBar | null;
  readonly settingsBar: SettingsBar | null;
  /** Whether the top-right ViewHelper gizmo is shown. */
  viewHelperVisible: boolean;
  /** Whether the world-origin XYZ axes are shown. */
  axesHelperVisible: boolean;
  /** Whether the world XY PlaneHelper is shown. */
  planeHelperVisible: boolean;
  /** Whether first-person / control key legends are shown when walking. */
  operationHintsVisible: boolean;
  /**
   * Authored label / dimension under the pointer, or null when the click
   * should fall through to the model. Plates do not capture wheel or orbit.
   */
  annotationHitPath(clientX: number, clientY: number): string | null {
    return this.annotationOverlay?.hitPath(clientX, clientY) ?? null;
  }

  /** True while hold-RMB first-person walk is active. */
  get firstPersonActive(): boolean {
    return !!this.firstPerson?.active;
  }

  /**
   * Place axes + plane on `source`'s world origin and orientation.
   * Pass `null` to return them to the world origin.
   */
  setHelperFrame(source: THREE.Object3D | null): void {
    this.helperFrame = source;
    this.syncHelperFrame();
    this.invalidate();
  }

  /**
   * Viewer-owned chrome / stage wrapper. Hosts may rewrite `container.className`
   * (Vue/React); CSS for settings/params is scoped under this node instead.
   */
  private root: HTMLElement;
  private stage: HTMLElement;
  private canvasWrap: HTMLElement;
  private kernelHost: HTMLElement;
  private leftChrome: HTMLElement | null = null;
  private rightChrome: HTMLElement | null = null;
  private svgText = "";
  /** Document base URL for resolving relative `s3dx:gltf` / asset hrefs. */
  private documentBaseUrl?: string;
  /** Local sidecar map: relative href → blob:/http URL (studio). */
  private documentAssetUrls?: Record<string, string>;
  /**
   * Explicit host / UI external overrides only (spec §2.3 highest priority).
   * Must not be seeded from `:root` — that would pin DOM defaults above animation.
   */
  private params: ParamMap;
  /** `:root` direct literals for ParamsBar display / whitelist. */
  private seedParams: ParamMap = {};
  private model?: string;
  private mode?: string;
  private retainInactive = false;
  private extraDefs: string[] = [];
  private lastResult: EvaluationResult | null = null;
  /** Bumped on every reload so overlapping glTF hydrates cannot commit stale scenes. */
  private reloadGeneration = 0;
  /** Serialize `fromResult` (async glTF hydrate) across overlapping reloads. */
  private fromResultQueue: Promise<void> = Promise.resolve();
  /** True when the loaded document is not an svg3dx document. */
  private plainSvg = false;
  /** True when the viewport is showing a standalone glTF / GLB (not a recipe). */
  private standaloneGltf = false;
  private readonly gltfClips = new GltfClipRuntime();
  /** Host / chrome pause; survives clip rebind and soft `applySvg`. */
  private animUserPaused = false;
  /** Object URLs created by `loadGltf(Blob|File)` — revoked on the next load. */
  private gltfObjectUrls: string[] = [];
  private displayModes: DisplayModeState = { kernel: true, svg3dx: true };
  private uiPrefs: {
    settingsButton: boolean;
    modelBar: boolean;
    paramsBar: boolean;
  };
  private quality: QualityPreset = "auto";
  private antialias: AntialiasLevel = 4;
  private anisotropy: AnisotropyLevel = 8;
  private maxAnisotropy = 16;
  private maxPixelRatio = 2;
  private useEnvironment = true;
  /** Mirror quality knobs to localStorage across viewer remounts. */
  private persistUiState = true;
  private envMap: THREE.Texture | null = null;
  /** Intensities tuned so dielectrics stay readable when IBL is off. */
  private hemiLight: THREE.HemisphereLight | null = null;
  private ambientLight: THREE.AmbientLight | null = null;
  private keyLight: THREE.DirectionalLight | null = null;
  private fillLight: THREE.DirectionalLight | null = null;
  private gpuProfile: GpuQualityProfile | null = null;
  private locale: ViewerLocale;
  private viewHelperClickEnabled = true;
  /** Applied when settings gear is on; hosts set via options / `setViewHelperMarginTop`. */
  private viewHelperMarginTop = VIEW_HELPER_SETTINGS_MARGIN_TOP;
  private raf = 0;
  private resizeRaf = 0;
  /**
   * When true, keep requesting frames even if the camera is idle
   * (e.g. future skeletal / clip animation). Hosts toggle via
   * `setContinuousRender`.
   */
  private continuousRender = false;
  /**
   * When playing animations are off-screen (canvas hidden / frustum), pause the
   * 60fps loop and catch up doc-time on the next heartbeat or invalidate.
   */
  private animSuspendWallMs: number | null = null;
  private animHeartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  /** Canvas intersects the browser viewport (IntersectionObserver). */
  private canvasInView = true;
  private canvasIo: IntersectionObserver | null = null;
  private onDocVisibility: (() => void) | null = null;
  /**
   * Host hid us with CSS (`visibility:hidden` / `display:none` on container or
   * an ancestor). Drawing buffer may be discarded — paint again on reveal.
   */
  private pendingRevealPaint = false;
  private cssPresented = true;
  private revealWatchRaf = 0;
  private presentationMo: MutationObserver | null = null;
  private readonly animFrustum = new THREE.Frustum();
  private readonly animProjScreen = new THREE.Matrix4();
  private readonly animBounds = new THREE.Box3();
  private readonly animWorldPos = new THREE.Vector3();
  /** SMIL-shaped animation clock (draft 0.2 §10). */
  private readonly animation = new AnimationRuntime();
  /** Last sampled param overrides from the animation clock. */
  private animParamOverrides: ParamMap = {};
  /** Group-scoped `--*` samples from `<g>` animations. */
  private animScopedOverrides: Record<string, ParamMap> = {};
  /** Nested recipe URL → root-scope animation samples. */
  private animNestedParamOverrides: Record<string, ParamMap> = {};
  /** Nested recipe URL → group-scoped animation samples. */
  private animNestedScopedOverrides: Record<string, Record<string, ParamMap>> =
    {};
  /** Coalesce animation-driven reloads to one in-flight request. */
  private animReloadQueued = false;
  /** Another sample changed while a reload was in flight — run once more. */
  private animReloadPending = false;
  /** Re-fit once the canvas has a real size (initial layout often 0×0 / tiny). */
  private pendingFit = false;
  /**
   * Keep auto-framing on layout/aspect changes until the user orbits/pans/zooms.
   * Avoids “off-center / clipped” after panel resize or HiDPI first paint.
   */
  private autoFit = true;
  /** While progressive load runs and user has not grabbed the camera. */
  private progressiveCamTrack = false;
  /** Last tracked content sphere radius (for growth threshold). */
  private progressiveCamRadius = 0;
  private camTween: {
    t0: number;
    duration: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromNear: number;
    toNear: number;
    fromFar: number;
    toFar: number;
  } | null = null;
  private lastCssSize = { w: 0, h: 0 };
  private clock = new THREE.Clock();
  private onParamsChange?: (params: ParamMap) => void;
  private onWarnings?: (warnings: string[]) => void;
  private onResult?: (result: EvaluationResult) => void;
  private onModelChange?: (modelId: string) => void;
  private onLoadPhase?: (phase: LoadPhase) => void;
  private onEvalBatch?: (batch: EvalBatch) => void;
  private showLoadProgress = true;
  private progressTrack: HTMLElement | null = null;
  private progressFill: HTMLElement | null = null;
  private session: DocumentEvalSession | null = null;
  private onPointerDown: ((event: PointerEvent) => void) | null = null;
  private onPointerUp: ((event: PointerEvent) => void) | null = null;
  private onWalkPointerDown: ((event: PointerEvent) => void) | null = null;
  private onWalkPointerUp: ((event: PointerEvent) => void) | null = null;
  private onWalkPointerMove: ((event: PointerEvent) => void) | null = null;
  private onPointerLockChange: (() => void) | null = null;
  private onWalkKeyDown: ((event: KeyboardEvent) => void) | null = null;
  private onWalkKeyUp: ((event: KeyboardEvent) => void) | null = null;
  private onWheel: ((event: WheelEvent) => void) | null = null;
  private onContextMenu: ((event: Event) => void) | null = null;
  private pointerDown: { x: number; y: number; button: number } | null = null;
  /** Z_DBWeb-style inertial view-axis dolly (OrbitControls zoom is off). */
  private readonly wheelDolly = new BrowseWheelDolly();
  /** Hold-RMB WASD walk (Z_DBWeb first-person). */
  private firstPerson: BrowseFirstPerson | null = null;
  private walkHints: WalkHintsOverlay | null = null;
  private orbitTargetBeforeWalk: THREE.Vector3 | null = null;
  /** Walk unit speed locked on enter so 1–4 stay consistent during a stroll. */
  private walkMoveScale = 12;
  private pointerLockHeld = false;
  private readonly walkViewDir = new THREE.Vector3();
  /** RMB must be held this long before walk starts (0 = immediate). */
  private walkHoldMs = 0;
  private walkHoldTimer: ReturnType<typeof setTimeout> | null = null;
  /** Official outline postprocessing (webgl_postprocessing_outline). */
  private composer: EffectComposer;
  private outlinePass: OutlinePass;
  private bokehPass: BokehPass;
  private filmGrainPass: ShaderPass;
  private overlayPass: OverlayScenesPass;
  private axesHelper: THREE.AxesHelper | null = null;
  private planeHelper: PlaneHelper | null = null;
  /**
   * When set, axes + plane copy this object's world origin and orientation
   * (parent frame while the editor drills into a child). Null = world origin.
   */
  private helperFrame: THREE.Object3D | null = null;
  private readonly helperAnchor = new THREE.Vector3();
  private readonly helperPos = new THREE.Vector3();
  private readonly helperQuat = new THREE.Quaternion();
  private readonly helperScale = new THREE.Vector3();
  private outlineOverlayReady = false;
  /**
   * Scenes composited in OverlayScenesPass before OutputPass (e.g.
   * TransformControls). Kept out of the main scene so OutlinePass depth /
   * edges do not pick them up, but still get RT MSAA + linear blending.
   */
  private overlayScenes: THREE.Scene[] = [];
  private annotationOverlay: AnnotationOverlay | null = null;
  private labelsVisible = true;
  private dimensionsVisible = true;
  private htmlPlatesVisible = false;
  private printRestorePlates: boolean | null = null;
  private printHideViewHelper = false;
  private readonly onBeforePrint = (): void => {
    this.printRestorePlates = this.htmlPlatesVisible;
    this.printHideViewHelper = true;
    this.setHtmlPlatesVisible(false);
    this.renderNow();
  };
  private readonly onAfterPrint = (): void => {
    this.printHideViewHelper = false;
    if (this.printRestorePlates === null) return;
    this.setHtmlPlatesVisible(this.printRestorePlates);
    this.printRestorePlates = null;
    this.invalidate();
  };

  constructor(container: HTMLElement, options: CreateViewerOptions = {}) {
    this.container = container;
    this.params = { ...(options.params ?? {}) };
    this.documentBaseUrl = options.documentBaseUrl;
    this.documentAssetUrls = options.documentAssetUrls
      ? { ...options.documentAssetUrls }
      : undefined;
    this.model = options.model;
    this.mode = options.mode;
    this.retainInactive = options.retainInactive === true;
    this.extraDefs = [...(options.extraDefs ?? [])].filter(Boolean);
    this.onParamsChange = options.onParamsChange;
    this.onWarnings = options.onWarnings;
    this.onResult = options.onResult;
    this.onModelChange = options.onModelChange;
    this.onLoadPhase = options.onLoadPhase;
    this.onEvalBatch = options.onEvalBatch;
    this.showLoadProgress = options.showLoadProgress !== false;
    this.locale = options.locale ?? detectViewerLocale();

    container.style.position = container.style.position || "relative";
    ensureChromeStyles();

    // Owned root: host may freely patch container className / visibility.
    this.root = document.createElement("div");
    this.root.className = VIEWER_ROOT_CLASS;
    this.root.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;";
    container.appendChild(this.root);

    this.stage = document.createElement("div");
    this.stage.className = "svg3dx-stage";
    this.stage.style.cssText =
      "position:absolute;inset:0;display:flex;flex-direction:row;min-width:0;min-height:0;overflow:hidden;";
    this.root.appendChild(this.stage);

    // Progress element is mounted at the end of the constructor so it stacks
    // above left chrome / canvas (see mountLoadProgress).

    this.kernelHost = document.createElement("div");
    this.kernelHost.className = "svg3dx-kernel-host";
    this.kernelHost.style.cssText =
      "display:none;flex:1 1 0;min-width:0;min-height:0;overflow:auto;";
    this.stage.appendChild(this.kernelHost);

    this.canvasWrap = document.createElement("div");
    // min-height:0 so flex/grid parents can shrink; hosts set their own min size.
    this.canvasWrap.style.cssText =
      "position:relative;flex:1 1 0;width:auto;height:auto;min-width:0;min-height:0;overflow:hidden;";
    this.stage.appendChild(this.canvasWrap);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(options.background ?? 0xe8eef2);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100000);
    this.camera.up.copy(WORLD_UP);
    // Safe default iso so OrbitControls is not singular before first content.
    {
      const eye = DEFAULT_EYE_OFFSET.clone().normalize();
      const dist = 10;
      this.camera.position.set(eye.x * dist, eye.y * dist, eye.z * dist);
    }
    // Probe before context creation so power preference / quality presets match
    // the tier (canvas antialias stays off; scene AA is composer RT samples).
    this.persistUiState = options.persistUiState !== false;
    this.gpuProfile = probeGpuQuality();
    this.maxAnisotropy = this.gpuProfile.maxAnisotropy;
    const persisted =
      this.persistUiState &&
      options.quality === undefined &&
      options.antialias === undefined &&
      options.anisotropy === undefined
        ? loadPersistedViewerUi()
        : null;
    this.quality = this.normalizeQuality(
      options.quality ?? persisted?.quality ?? "auto"
    );
    const resolved = resolveQualityPreset(
      this.quality === "custom" ? "auto" : this.quality,
      this.gpuProfile
    );
    if (this.quality === "custom" && persisted) {
      this.antialias = this.normalizeAntialias(persisted.antialias);
      this.anisotropy = this.normalizeAnisotropy(persisted.anisotropy);
      this.maxPixelRatio = normalizePixelRatioLevel(persisted.pixelRatio);
      this.useEnvironment = persisted.environment;
    } else {
      this.antialias = this.normalizeAntialias(
        options.antialias ?? resolved.antialias
      );
      this.anisotropy = this.normalizeAnisotropy(
        options.anisotropy ?? resolved.anisotropy
      );
      this.maxPixelRatio =
        this.quality === "custom"
          ? maxPixelRatioForAntialias(this.antialias)
          : resolved.maxPixelRatio;
      this.useEnvironment =
        this.quality === "custom" ? true : resolved.environment;
    }
    // Explicit AA/AF overrides leave the named preset without rewriting PR/IBL.
    if (
      this.quality !== "custom" &&
      ((options.antialias !== undefined &&
        this.antialias !== resolved.antialias) ||
        (options.anisotropy !== undefined &&
          this.anisotropy !== resolved.anisotropy))
    ) {
      this.quality = "custom";
    }

    // Scene + overlay AA is composer RT MSAA (see applyAntialiasSamples /
    // OverlayScenesPass). Canvas MSAA does not apply through EffectComposer
    // and would only cost fill-rate on the OutputPass blit.
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference:
        this.gpuProfile.tier === "low" ? "low-power" : "high-performance",
    });
    // Refine from the live Three context; re-resolve named presets so probe vs
    // detect tier/anisotropy skew cannot leave knobs that later flip to custom.
    this.gpuProfile = detectGpuQuality(this.renderer);
    this.maxAnisotropy = this.gpuProfile.maxAnisotropy;
    if (this.quality !== "custom") {
      const live = resolveQualityPreset(this.quality, this.gpuProfile);
      this.antialias = live.antialias;
      this.anisotropy = live.anisotropy;
      this.maxPixelRatio = live.maxPixelRatio;
      this.useEnvironment = live.environment;
    } else {
      this.anisotropy = this.normalizeAnisotropy(this.anisotropy);
    }
    this.applyPixelRatioCap(this.maxPixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // RenderPass clears with this color before drawing scene.background.
    // Keep them in sync so HalfFloat MSAA composer targets never flash black
    // if the background pass is skipped/odd on some drivers.
    if (this.scene.background instanceof THREE.Color) {
      this.renderer.setClearColor(this.scene.background, 1);
    }
    // Keep CSS size = container; buffer size may be larger via pixelRatio.
    // Without this, setSize(w,h,false) leaves canvas layout at bitmap size (w*pr)
    // and the view overflows / looks off-center on HiDPI.
    this.renderer.domElement.style.cssText =
      "display:block;width:100%;height:100%;";
    this.canvasWrap.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    configureBrowseOrbitControls(
      this.controls as unknown as BrowseOrbitControls
    );
    // OrbitControls event map is `never` under some @types/three versions.
    const controlsEvents = this.controls as unknown as {
      addEventListener: (type: string, listener: () => void) => void;
    };
    controlsEvents.addEventListener("start", () => {
      this.autoFit = false;
      this.pendingFit = false;
      this.progressiveCamTrack = false;
      this.camTween = null;
      this.wheelDolly.reset();
      onBrowseOrbitStart(this.camera, this.controls, {
        skip: this.viewHelperVisible && this.viewHelper?.animating,
      });
      // Damping applies inside update(); kick the on-demand loop.
      this.invalidate();
    });
    controlsEvents.addEventListener("change", () => {
      this.invalidate();
    });
    this.onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (this.camTween || (this.viewHelperVisible && this.viewHelper.animating)) {
        return;
      }
      if (this.firstPerson?.active) {
        const units = browseWheelUnits(event);
        if (!units) return;
        const reach = this.camera.position.distanceTo(this.controls.target);
        this.firstPerson.nudge(browseWheelStepDistance(reach, units));
        this.invalidate();
        return;
      }
      if (!this.wheelDolly.addWheel(event, this.camera, this.controls)) return;
      this.autoFit = false;
      this.pendingFit = false;
      this.progressiveCamTrack = false;
      this.invalidate();
    };
    this.onContextMenu = (event: Event) => {
      event.preventDefault();
    };
    this.renderer.domElement.addEventListener("wheel", this.onWheel, {
      passive: false,
    });
    this.renderer.domElement.addEventListener(
      "contextmenu",
      this.onContextMenu
    );
    this.walkHoldMs = Math.max(0, options.firstPersonWalkHoldMs ?? 0);
    if (options.firstPersonWalk !== false) {
      this.bindFirstPersonWalk();
    }

    // Official three.js editor-style XYZ orientation gizmo (top-right).
    this.viewHelperVisible = options.viewHelper !== false;
    if (typeof options.viewHelperMarginTop === "number") {
      this.viewHelperMarginTop = Math.max(0, options.viewHelperMarginTop);
    }
    this.renderer.autoClear = false;
    this.viewHelper = new ViewHelper(this.camera, this.renderer.domElement);
    this.viewHelper.center = this.controls.target;
    this.viewHelper.setLabels("X", "Y", "Z");
    this.viewHelper.adaptToBackground(this.scene.background as THREE.Color);

    // Selection outline — same stack as three.js `webgl_postprocessing_outline`.
    // MSAA on composer RTs (renderer.antialias alone does not apply through EffectComposer).
    // Pass CSS-sized targets: EffectComposer treats constructor width/height as
    // logical px and multiplies by pixelRatio in addPass/setSize — pre-multiplying
    // here would allocate OutlinePass buffers at pixelRatio² until resize().
    const size = this.renderer.getSize(new THREE.Vector2());
    const composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(size.width)),
      Math.max(1, Math.floor(size.height)),
      { type: THREE.HalfFloatType, samples: this.antialias }
    );
    composerTarget.texture.name = "EffectComposer.rt1";
    this.composer = new EffectComposer(this.renderer, composerTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bokehPass = new BokehPass(this.scene, this.camera, {
      focus: 1.0,
      aperture: 0.025,
      maxblur: 0.01,
    });
    this.bokehPass.enabled = false;
    this.composer.addPass(this.bokehPass);
    this.outlinePass = new OutlinePass(
      new THREE.Vector2(1, 1),
      this.scene,
      this.camera
    );
    this.outlinePass.pulsePeriod = 0;
    // Idle scenes have no selection — skip the expensive outline subpasses.
    this.outlinePass.enabled = false;
    this.syncSelectionOutline();
    this.composer.addPass(this.outlinePass);
    this.filmGrainPass = new ShaderPass({
      name: "FilmGrainShader",
      uniforms: {
        tDiffuse: { value: null },
        tGrain: { value: null },
        intensity: { value: 0.15 },
        time: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tGrain;
        uniform float intensity;
        uniform float time;
        varying vec2 vUv;
        float rand(vec2 co) {
          return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
        }
        void main() {
          vec4 color = texture2D(tDiffuse, vUv);
          float n = texture2D(tGrain, vUv * 4.0 + vec2(time, time * 0.7)).r;
          n = mix(n, rand(vUv + time), 0.35);
          color.rgb += (n - 0.5) * intensity;
          gl_FragColor = color;
        }`,
    });
    this.filmGrainPass.enabled = false;
    this.composer.addPass(this.filmGrainPass);
    // Gizmos / ViewHelper before OutputPass: RT MSAA + linear alpha (post-
    // OutputPass canvas draws blend transparent materials in sRGB → too dark).
    this.overlayPass = new OverlayScenesPass(this.camera);
    this.composer.addPass(this.overlayPass);
    this.composer.addPass(new OutputPass());

    this.viewHelperClickEnabled = options.viewHelperClick !== false;
    if (this.viewHelperClickEnabled) {
      this.onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        this.pointerDown = {
          x: event.clientX,
          y: event.clientY,
          button: event.button,
        };
      };
      this.onPointerUp = (event: PointerEvent) => {
        const down = this.pointerDown;
        this.pointerDown = null;
        if (!this.viewHelperVisible) return;
        if (!down || down.button !== 0 || event.button !== 0) return;
        const dx = event.clientX - down.x;
        const dy = event.clientY - down.y;
        if (dx * dx + dy * dy > PICK_DRAG_PX * PICK_DRAG_PX) return;
        if (this.viewHelper.handleClick(event)) {
          this.invalidate();
        }
      };
      this.renderer.domElement.addEventListener(
        "pointerdown",
        this.onPointerDown
      );
      this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);
    }

    // Classic lights always on; RoomEnvironment IBL is opt-in (expensive per-pixel
    // on MeshPhysicalMaterial). syncEnvironment boosts these when IBL is off.
    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0xb0b8c0, 0.65);
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.35);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    // Key light from the default eye side (same iso as fitCamera)
    this.keyLight.position.copy(DEFAULT_EYE_OFFSET).multiplyScalar(4);
    this.fillLight = new THREE.DirectionalLight(0xffffff, 0.35);
    this.fillLight.position
      .set(-DEFAULT_EYE_OFFSET.x, -DEFAULT_EYE_OFFSET.y, DEFAULT_EYE_OFFSET.z)
      .normalize()
      .multiplyScalar(4);
    this.scene.add(this.hemiLight, this.ambientLight, this.keyLight, this.fillLight);
    this.syncEnvironment();

    const wantPlane =
      (options.planeHelper ?? options.gridHelper) !== false;
    this.planeHelperVisible = wantPlane;
    this.axesHelperVisible = options.axesHelper !== false;
    this.operationHintsVisible =
      options.firstPersonWalk !== false && options.operationHints !== false;

    // Drop HMR leftovers (old grid / plane / axes names).
    for (const child of [...this.scene.children]) {
      if (
        child.name !== "svg3dx-world-axes" &&
        child.name !== "svg3dx-world-plane" &&
        child.name !== "svg3dx-world-grid" &&
        child.name !== "svg3dx-world-grid-xy" &&
        child.name !== "svg3dx-world-grid-z"
      ) {
        continue;
      }
      this.scene.remove(child);
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry.dispose();
          const mat = mesh.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
          return;
        }
        const line = obj as THREE.Line;
        if (line.isLine) {
          line.geometry.dispose();
          const mat = line.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
    }

    // Always create helpers so the settings menu can toggle them at runtime.
    this.planeHelper = new PlaneHelper(PLANE_UNIT, PLANE_COLOR);
    this.planeHelper.visible = this.planeHelperVisible;
    this.scene.add(this.planeHelper);

    this.axesHelper = new THREE.AxesHelper(AXES_UNIT);
    this.axesHelper.name = "svg3dx-world-axes";
    this.axesHelper.visible = this.axesHelperVisible;
    // Draw above PlaneHelper (1) and other scene solids (0).
    this.axesHelper.renderOrder = 2;
    const axesMats = Array.isArray(this.axesHelper.material)
      ? this.axesHelper.material
      : [this.axesHelper.material];
    for (const m of axesMats) {
      m.transparent = true;
      m.depthWrite = false;
      // Bias toward camera so axes win over coplanar plane/entity faces.
      m.polygonOffset = true;
      m.polygonOffsetFactor = -2;
      m.polygonOffsetUnits = -2;
    }
    this.scene.add(this.axesHelper);

    this.viewer = new Svg3dxViewer(this.scene);
    // Texture aliasing (stripes at grazing angles) needs anisotropy; MSAA alone won't.
    this.viewer.textures.setAnisotropy(this.anisotropy);
    this.viewer.textures.setOnUpdated(() => {
      // Incremental param edits / late image decode: re-attach maps then draw.
      rebindAppearanceMaps(this.viewer.root, this.viewer.textures);
      this.invalidate();
    });

    const onParamPanelEdited = (p: ParamMap) => {
      // External host ParamPanel: full-map setParams (diff vs `:root` seeds).
      void this.setParams(p);
      this.onParamsChange?.(p);
    };
    const onParamsBarEdited = (p: ParamMap) => {
      // Notification only — pins go through onPin so seed-equal values stick.
      this.onParamsChange?.(p);
    };
    const onParamPin = (name: string, value: string | number | boolean) => {
      void this.pinParam(name, value);
    };
    const onParamUnpin = (name: string) => {
      void this.unpinParam(name);
    };
    const onTogglePlay = () => {
      this.setAnimationPlaying(!this.getAnimationPlaying());
    };

    this.paramPanel = options.paramsEl
      ? new ParamPanel(options.paramsEl, {
          onChange: onParamPanelEdited,
          locale: this.locale,
        })
      : null;

    const wantSettingsBar = options.settingsBar !== false;
    const showModelBar = options.modelBar !== false;
    const showParamsBar = options.paramsBar !== false;
    const wantDisplayModeBar = options.displayModeBar !== false;
    // Build bars whenever the settings menu can toggle them later.
    const buildModelBar = showModelBar || wantSettingsBar;
    const buildParamsBar = showParamsBar || wantSettingsBar;
    this.uiPrefs = {
      settingsButton: wantSettingsBar,
      modelBar: showModelBar,
      paramsBar: showParamsBar,
    };
    // Always mount left chrome: glTF clip / standalone mode controls use it too.
    this.leftChrome = document.createElement("div");
    this.leftChrome.className = "svg3dx-left-chrome";
    this.leftChrome.style.cssText = [
      "position:absolute",
      // Hosts (e.g. studio drill crumbs) may override via --svg3dx-left-chrome-top.
      "top:var(--svg3dx-left-chrome-top, 10px)",
      "left:10px",
      "z-index:2",
      "display:flex",
      "flex-direction:column",
      "align-items:stretch",
      "gap:6px",
      "max-width:min(16rem, calc(100% - 20px))",
      "pointer-events:none",
    ].join(";");
    // Overlay the whole stage so chrome stays visible in kernel-only mode.
    this.root.appendChild(this.leftChrome);

    // Settings sit top-right; ViewHelper.marginTop nudges below the gear.
    if (wantSettingsBar) {
      this.rightChrome = document.createElement("div");
      this.rightChrome.className = "svg3dx-right-chrome";
      this.rightChrome.style.cssText = [
        "position:absolute",
        "top:10px",
        "right:10px",
        "z-index:2",
        "display:flex",
        "flex-direction:column",
        "align-items:flex-end",
        "gap:6px",
        "max-width:min(16rem, calc(100% - 20px))",
        "pointer-events:none",
      ].join(";");
      this.root.appendChild(this.rightChrome);
    }

    this.settingsBar = wantSettingsBar
      ? new SettingsBar(this.rightChrome!, {
          locale: this.locale,
          maxAnisotropy: this.maxAnisotropy,
          showOperationHints: options.firstPersonWalk !== false,
          initial: {
            settingsButton: true,
            modelBar: showModelBar,
            paramsBar: showParamsBar,
            viewHelper: this.viewHelperVisible,
            axesHelper: this.axesHelperVisible,
            planeHelper: this.planeHelperVisible,
            operationHints: this.operationHintsVisible,
            quality: this.quality,
            antialias: this.antialias,
            anisotropy: this.anisotropy,
            environment: this.useEnvironment,
            pixelRatio: normalizePixelRatioLevel(this.maxPixelRatio),
            kernel: this.displayModes.kernel,
            svg3dx: this.displayModes.svg3dx,
          },
          onChange: (state) => this.applyUiState(state),
        })
      : null;
    this.syncViewHelperMargin();

    this.displayModeBar = wantDisplayModeBar
      ? new DisplayModeBar(this.leftChrome!, {
          initial: this.displayModes,
          locale: this.locale,
          onChange: (state) => {
            this.displayModes = state;
            this.settingsBar?.setState(state);
            this.applyDisplayLayout();
          },
        })
      : null;

    this.gltfChromeBar = new GltfChromeBar(this.leftChrome!, {
      locale: this.locale,
      onTogglePlay: () => {
        this.setAnimationPlaying(!this.getAnimationPlaying());
      },
      onMode: (mode) => {
        this.setMode(mode);
      },
    });

    this.modelBar = buildModelBar
      ? new ModelBar(this.leftChrome!, {
          locale: this.locale,
          onChange: (id) => {
            void this.setModel(id, { fitCamera: true });
            this.onModelChange?.(id);
          },
        })
      : null;
    this.modelBar?.setVisible(showModelBar);

    this.paramsBar = buildParamsBar
      ? new ParamsBar(this.leftChrome!, {
          onPin: onParamPin,
          onUnpin: onParamUnpin,
          onTogglePlay,
          locale: this.locale,
          onChange: onParamsBarEdited,
        })
      : null;
    this.paramsBar?.setVisible(showParamsBar);

    this.annotationBar = new AnnotationBar(this.leftChrome!, {
      locale: this.locale,
      onChange: (state) => {
        this.labelsVisible = state.labels;
        this.dimensionsVisible = state.dimensions;
        this.setHtmlPlatesVisible(state.plates);
        applyAnnotationVisibility(
          this.viewer.root,
          this.labelsVisible,
          this.dimensionsVisible
        );
        this.invalidate();
      },
    });
    this.annotationOverlay = new AnnotationOverlay(this.canvasWrap, () =>
      this.invalidate()
    );
    if (typeof window !== "undefined") {
      window.addEventListener("beforeprint", this.onBeforePrint);
      window.addEventListener("afterprint", this.onAfterPrint);
    }
    this.canvasWrap.addEventListener(SVG3DX_ANNOTATION_VALUE, (event) => {
      const detail = (event as CustomEvent<AnnotationValueDetail>).detail;
      if (detail) void this.applyDimensionValue(detail);
    });

    const ro = new ResizeObserver(() => this.scheduleResize());
    ro.observe(this.canvasWrap);
    ro.observe(this.stage);
    (this as unknown as { _ro: ResizeObserver })._ro = ro;

    this.bindPresentationObservers();

    this.resize();
    this.mountLoadProgress();
    this.cssPresented = isCssPresented(this.container);
    if (!this.cssPresented) {
      this.pendingRevealPaint = true;
      this.scheduleRevealWatch();
    }
    // Demand-driven: idle static scenes do not keep a RAF loop alive.
    this.invalidate();
  }

  /**
   * Intersection / tab visibility + CSS hide/show (visibility/display on the
   * host or ancestors). IO alone cannot see `visibility:hidden`.
   */
  private bindPresentationObservers(): void {
    if (typeof IntersectionObserver !== "undefined") {
      this.canvasIo = new IntersectionObserver(
        (entries) => {
          const hit = entries.some(
            (e) => e.isIntersecting && e.intersectionRatio > 0
          );
          const was = this.canvasInView;
          this.canvasInView = hit;
          if (hit && !was) this.handlePresentationPossiblyChanged();
        },
        { threshold: 0 }
      );
      this.canvasIo.observe(this.renderer.domElement);
    }
    if (typeof document !== "undefined") {
      this.onDocVisibility = () => {
        // Tab hide discards the drawing buffer on many browsers. CSS
        // presentation is unchanged, so the CSS reveal path would not fire.
        if (document.visibilityState === "visible") {
          this.pendingRevealPaint = true;
          if (this.refreshCssPresented()) this.paintAfterReveal();
          return;
        }
        this.pendingRevealPaint = true;
      };
      document.addEventListener("visibilitychange", this.onDocVisibility);
    }
    if (typeof MutationObserver !== "undefined") {
      this.presentationMo = new MutationObserver(() => {
        this.handlePresentationPossiblyChanged();
      });
      this.presentationMo.observe(this.container, {
        attributes: true,
        attributeFilter: ["class", "style", "hidden"],
      });
    }
  }

  /** Re-check CSS presentation; reveal → resize + paint when needed. */
  private handlePresentationPossiblyChanged(): void {
    const presented = isCssPresented(this.container);
    const was = this.cssPresented;
    this.cssPresented = presented;
    if (presented && (!was || this.pendingRevealPaint)) {
      this.paintAfterReveal();
      return;
    }
    if (!presented) {
      this.pendingRevealPaint = true;
      this.scheduleRevealWatch();
    }
  }

  /**
   * While CSS-hidden (or pending a reveal paint), poll presentation cheaply.
   * Catches ancestor class toggles that MutationObserver on `container` misses.
   */
  private scheduleRevealWatch(): void {
    if (this.revealWatchRaf) return;
    const pump = () => {
      this.revealWatchRaf = 0;
      if (isCssPresented(this.container)) {
        this.cssPresented = true;
        if (this.pendingRevealPaint) this.paintAfterReveal();
        return;
      }
      this.cssPresented = false;
      this.pendingRevealPaint = true;
      this.revealWatchRaf = requestAnimationFrame(pump);
    };
    this.revealWatchRaf = requestAnimationFrame(pump);
  }

  private paintAfterReveal(): void {
    this.pendingRevealPaint = false;
    if (this.revealWatchRaf) {
      cancelAnimationFrame(this.revealWatchRaf);
      this.revealWatchRaf = 0;
    }
    this.resize();
    // resize() paints when size changes; force a frame when size was stable
    // under visibility:hidden (common warm-mount path).
    this.renderNow();
  }

  private mountLoadProgress(): void {
    if (!this.showLoadProgress || this.progressTrack) return;
    this.progressTrack = document.createElement("div");
    this.progressTrack.className = "svg3dx-load-progress";
    this.progressTrack.setAttribute("aria-hidden", "true");
    this.progressFill = document.createElement("div");
    this.progressFill.className = "svg3dx-load-progress__fill";
    this.progressTrack.appendChild(this.progressFill);
    // Last child of the owned root → above stage / left chrome.
    this.root.appendChild(this.progressTrack);
  }

  /**
   * Schedule a redraw on the next animation frame.
   * Safe to call often; coalesces to one pending frame.
   * Hosts that mutate overlay scenes / gizmos / selection / params should call
   * this — every scheduled tick paints (loop continuation is gated separately).
   */
  invalidate(): void {
    this.clearAnimHeartbeat();
    this.scheduleTick();
  }

  /** Coalesce to one pending `tick()`. */
  private scheduleTick(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => this.tick());
  }

  /**
   * Keep rendering every frame while `enabled` (e.g. skeletal / clip animation).
   * Off by default — static models only redraw on camera / content changes.
   */
  setContinuousRender(enabled: boolean): void {
    this.continuousRender = enabled;
    if (enabled) this.invalidate();
  }

  getContinuousRender(): boolean {
    return this.continuousRender;
  }

  /** Start / pause SMIL-shaped document animations (param + transform). */
  setAnimationPlaying(playing: boolean): void {
    this.animUserPaused = !playing;
    this.animation.setPlaying(playing);
    this.gltfClips.setPlaying(playing);
    this.syncAnimContinuousRender();
    this.syncGltfChrome();
    this.syncLiveParamDisplay();
    this.invalidate();
  }

  getAnimationPlaying(): boolean {
    return this.animation.isPlaying || this.gltfClips.isPlaying;
  }

  /**
   * Clip names from hydrated glTF instances.
   * Pass a tree / defs path to list only that node's asset.
   */
  listGltfClips(treePath?: string): string[] {
    return collectGltfClipNames(this.viewer.root, treePath);
  }

  isStandaloneGltf(): boolean {
    return this.standaloneGltf;
  }

  /** Reset the document animation clock to t=0 and re-sample. */
  resetAnimationClock(): void {
    this.setAnimationTime(0);
  }

  hasDocumentAnimations(): boolean {
    return this.animation.hasAnimations;
  }

  /** True while a named glTF clip is bound for playback. */
  hasGltfClipPlayback(): boolean {
    return this.gltfClips.hasClips;
  }

  /** Playing glTF clips and their durations, for the animation timeline. */
  listGltfClipTracks(): {
    path: string;
    id: string;
    clip: string;
    duration: number;
  }[] {
    return this.gltfClips.listTracks();
  }

  getAnimationTime(): number {
    return this.animation.getDocTime();
  }

  /**
   * Playhead position on the scrubber (`[0, getAnimationDuration()]`).
   * Composition time always starts at 0; clips with delayed `begin` simply
   * stay inactive until then (same as AE / Premiere).
   */
  getAnimationScrubberTime(): number {
    if (this.animation.hasAnimations) return this.animation.toScrubberTime();
    if (this.gltfClips.hasClips) return this.gltfClips.scrubberTime();
    return 0;
  }

  /** Scrub document animation time (seconds). Applies samples immediately (works while paused). */
  setAnimationTime(timeSecs: number): void {
    const t = Math.max(0, timeSecs);
    let moved = false;
    if (this.animation.hasAnimations) {
      this.animation.setDocTime(t);
      const frame = this.animation.sampleAtDocTime();
      const prev = this.animParamOverrides;
      const prevScoped = this.animScopedOverrides;
      const prevNested = this.animNestedParamOverrides;
      const prevNestedScoped = this.animNestedScopedOverrides;
      this.animParamOverrides = frame.paramOverrides;
      this.animScopedOverrides = frame.scopedOverrides;
      this.animNestedParamOverrides = frame.nestedParamOverrides;
      this.animNestedScopedOverrides = frame.nestedScopedOverrides;
      this.syncLiveParamDisplay();
      // Same gating as applyAnimationFrame — avoid WASM reload storms on scrub.
      if (
        frame.paramsChanged &&
        (this.shouldReloadForAnimParams(prev, frame.paramOverrides) ||
          JSON.stringify(prevScoped) !== JSON.stringify(frame.scopedOverrides) ||
          JSON.stringify(prevNested) !==
            JSON.stringify(frame.nestedParamOverrides) ||
          JSON.stringify(prevNestedScoped) !==
            JSON.stringify(frame.nestedScopedOverrides))
      ) {
        this.queueAnimReload();
      }
      moved = true;
    }
    if (this.gltfClips.hasClips) {
      this.gltfClips.setTime(t);
      moved = true;
    }
    if (moved) this.invalidate();
  }

  /** Timeline length for the scrubber (seconds). */
  getAnimationDuration(): number {
    const smil = this.animation.hasAnimations
      ? this.animation.getLoopDuration()
      : 0;
    const gltf = this.gltfClips.getDuration();
    const axis = Math.max(smil, gltf);
    return axis > 0 ? axis : this.animation.getLoopDuration();
  }

  private tick(): void {
    this.raf = 0;
    // One CSS ancestor walk per tick — anim gate and paint share `cssPresented`.
    this.refreshCssPresented();
    // If we paused the 60fps loop while anims were off-screen, advance the
    // document clock by wall time so playback stays aligned when resuming.
    const catchUp = this.takeAnimSuspendCatchUpSecs();
    // Clamp interactive delta so a long idle gap does not jump ViewHelper home.
    const delta =
      catchUp > 0 ? catchUp : Math.min(this.clock.getDelta(), 0.1);
    if (catchUp > 0) this.clock.getDelta(); // reset clock baseline after suspend
    // Interaction / host-driven continuity only — document anim uses `driveAnim`
    // so off-screen playback can drop to a heartbeat without fighting
    // `continuousRender` (which is also set while SMIL plays).
    let keepGoing =
      this.continuousRender &&
      !this.animation.isPlaying &&
      !this.gltfClips.isPlaying;
    if (this.camTween) keepGoing = true;
    const walking = !!this.firstPerson?.update(delta);
    if (walking) keepGoing = true;
    if (this.viewHelperVisible && this.viewHelper.animating) {
      this.viewHelper.update(delta);
      keepGoing = true;
    }
    if (
      !walking &&
      !(this.viewHelperVisible && this.viewHelper.animating) &&
      !this.camTween
    ) {
      // update() returns true while damping / user motion still changes the camera.
      if (this.controls.update()) keepGoing = true;
      if (this.wheelDolly.step(this.camera, this.controls)) keepGoing = true;
    }
    if (this.camTween) this.stepCamTween();
    this.applyAnimationFrame(delta);
    this.gltfClips.update(delta);
    // Keep clip pose on the document clock when both timelines are active.
    if (this.animation.hasAnimations && this.gltfClips.hasClips) {
      this.gltfClips.setTime(this.animation.getDocTime());
    }
    // Keep plane/axes at a stable screen fraction while orbiting/zooming.
    this.syncWorldHelpersSize();

    const driveAnim =
      (this.animation.isPlaying && this.animationNeedsRealtimePaint()) ||
      (this.gltfClips.isPlaying && this.cssPresented && this.canvasInView);
    // Contract: a scheduled tick always paints. Demand-driven savings come from
    // *not* scheduling the next frame when idle — never from skipping paint after
    // invalidate / selection / param / gizmo hosts already woke us.
    this.paint();

    if (keepGoing || driveAnim) {
      // Continue the realtime loop without clearing a fresh host invalidate.
      this.scheduleTick();
    } else if (this.animation.isPlaying || this.gltfClips.isPlaying) {
      // Playing but nothing visible — low-rate wake for catch-up + re-check.
      // Heartbeat ticks still paint (≤4Hz); that is cheap vs a stuck viewport.
      this.scheduleAnimHeartbeat();
    }
  }

  /**
   * True when playing animations should drive a realtime paint this frame.
   * Param tracks can affect any mesh → always paint while the canvas is shown.
   * Transform-only: paint only if a bound target intersects the camera frustum.
   *
   * Do not gate on `document.hidden` / `visibilityState`: some hosts (embedded /
   * IDE preview browsers) keep the document "hidden" while the canvas is on
   * screen, which dropped playback to the 250ms heartbeat and looked stuttery.
   * Uses `cssPresented` from the current tick (see `refreshCssPresented`) plus
   * canvas intersection; real background tabs throttle rAF themselves.
   */
  private animationNeedsRealtimePaint(): boolean {
    if (!this.animation.isPlaying) return false;
    if (!this.cssPresented) return false;
    if (!this.canvasInView) return false;
    if (this.animation.hasParamTracks()) return true;
    if (!this.animation.hasTransformTracks()) return true;
    return this.anyTransformAnimInFrustum();
  }

  /** Sample CSS presentation into `cssPresented` (single ancestor walk). */
  private refreshCssPresented(): boolean {
    this.cssPresented = isCssPresented(this.container);
    return this.cssPresented;
  }

  private anyTransformAnimInFrustum(): boolean {
    const binds = this.animation.getTransformBindings();
    // Tracks exist but nothing bound yet — keep painting until bind catches up.
    if (binds.length === 0) return true;
    this.camera.updateMatrixWorld();
    this.animProjScreen.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    this.animFrustum.setFromProjectionMatrix(this.animProjScreen);
    for (const bind of binds) {
      bind.object.updateWorldMatrix(true, true);
      this.animBounds.setFromObject(bind.object);
      if (this.animBounds.isEmpty()) {
        bind.object.getWorldPosition(this.animWorldPos);
        if (this.animFrustum.containsPoint(this.animWorldPos)) return true;
        continue;
      }
      if (this.animFrustum.intersectsBox(this.animBounds)) return true;
    }
    return false;
  }

  private takeAnimSuspendCatchUpSecs(): number {
    if (this.animSuspendWallMs == null) return 0;
    const secs = Math.max(0, (performance.now() - this.animSuspendWallMs) / 1000);
    this.animSuspendWallMs = null;
    return secs;
  }

  private scheduleAnimHeartbeat(): void {
    if (this.animHeartbeatTimer != null) return;
    if (this.animSuspendWallMs == null) {
      this.animSuspendWallMs = performance.now();
    }
    this.animHeartbeatTimer = setTimeout(() => {
      this.animHeartbeatTimer = null;
      if (!this.animation.isPlaying && !this.gltfClips.isPlaying) {
        this.animSuspendWallMs = null;
        return;
      }
      // Wake tick for catch-up + frustum / visibility re-check.
      this.scheduleTick();
    }, 250);
  }

  private clearAnimHeartbeat(): void {
    if (this.animHeartbeatTimer == null) return;
    clearTimeout(this.animHeartbeatTimer);
    this.animHeartbeatTimer = null;
  }

  private easeOutCubic(t: number): number {
    const u = 1 - t;
    return 1 - u * u * u;
  }

  private startCamTween(pose: FitPose, durationMs: number): void {
    const toPos = pose.center
      .clone()
      .addScaledVector(pose.eye, pose.dist);
    this.wheelDolly.reset();
    this.camTween = {
      t0: performance.now(),
      duration: Math.max(1, durationMs),
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.controls.target.clone(),
      toTarget: pose.center.clone(),
      fromNear: this.camera.near,
      toNear: pose.near,
      fromFar: this.camera.far,
      toFar: pose.far,
    };
    this.invalidate();
  }

  private stepCamTween(): void {
    const tw = this.camTween;
    if (!tw) return;
    const t = Math.min(1, (performance.now() - tw.t0) / tw.duration);
    const e = this.easeOutCubic(t);
    this.camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
    this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
    this.camera.near = tw.fromNear + (tw.toNear - tw.fromNear) * e;
    this.camera.far = tw.fromFar + (tw.toFar - tw.fromFar) * e;
    this.camera.up.copy(WORLD_UP);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    if (t >= 1) this.camTween = null;
  }

  /**
   * Progressive / soft framing: expand the view as content grows.
   * First non-empty content animates from the default iso; later growth
   * animates distance/target. User orbit disables tracking.
   */
  private trackProgressiveCamera(options: {
    animate?: boolean;
    force?: boolean;
    durationMs?: number;
  } = {}): void {
    if (!this.progressiveCamTrack && !options.force) return;
    if (!this.autoFit && !options.force) return;
    const pose = this.viewer.computeFitPose(
      this.camera,
      this.fitCameraOptions()
    );
    if (pose.empty) return;

    const first = this.progressiveCamRadius <= 0;
    const grew =
      first || pose.radius > this.progressiveCamRadius * 1.08 + 1e-6;
    if (!grew && !options.force) return;

    this.progressiveCamRadius = Math.max(
      this.progressiveCamRadius,
      pose.radius
    );

    const animate = options.animate !== false;
    const duration = options.durationMs ?? (first ? 280 : 320);
    if (!animate || duration <= 0) {
      this.camTween = null;
      this.viewer.applyFitPose(pose, this.camera, this.controls);
      this.invalidate();
      return;
    }
    this.startCamTween(pose, duration);
  }

  private applyAnimationFrame(delta: number): void {
    const frame = this.animation.applyFrame(delta);
    if (!frame) return;
    if (frame.paramsChanged) {
      const prev = this.animParamOverrides;
      const prevScoped = this.animScopedOverrides;
      const prevNested = this.animNestedParamOverrides;
      const prevNestedScoped = this.animNestedScopedOverrides;
      this.animParamOverrides = frame.paramOverrides;
      this.animScopedOverrides = frame.scopedOverrides;
      this.animNestedParamOverrides = frame.nestedParamOverrides;
      this.animNestedScopedOverrides = frame.nestedScopedOverrides;
      this.syncLiveParamDisplay();
      // Pinned keys already win in eval — skip reload when nothing unpinned moved.
      // Removed/cleared unpinned samples (t < begin, fill=remove) must re-eval.
      if (
        this.shouldReloadForAnimParams(prev, frame.paramOverrides) ||
        JSON.stringify(prevScoped) !== JSON.stringify(frame.scopedOverrides) ||
        JSON.stringify(prevNested) !==
          JSON.stringify(frame.nestedParamOverrides) ||
        JSON.stringify(prevNestedScoped) !==
          JSON.stringify(frame.nestedScopedOverrides)
      ) {
        this.queueAnimReload();
      }
    }
  }

  /**
   * True when sampled overrides changed for an unpinned key, including a key
   * disappearing (inactive before `begin` / after fill=remove).
   */
  private shouldReloadForAnimParams(prev: ParamMap, next: ParamMap): boolean {
    for (const k of Object.keys(next)) {
      if (Object.prototype.hasOwnProperty.call(this.params, k)) continue;
      if (prev[k] !== next[k]) return true;
    }
    for (const k of Object.keys(prev)) {
      if (k in next) continue;
      if (!Object.prototype.hasOwnProperty.call(this.params, k)) return true;
    }
    return false;
  }

  private queueAnimReload(): void {
    if (!this.svgText || this.plainSvg) return;
    if (this.animReloadQueued) {
      this.animReloadPending = true;
      return;
    }
    this.animReloadQueued = true;
    void this.revalidateSession({
      fitCamera: false,
      kind: "params",
    }).finally(() => {
      this.animReloadQueued = false;
      if (this.animReloadPending) {
        this.animReloadPending = false;
        this.queueAnimReload();
      }
    });
  }

  /**
   * Objects that receive the official OutlinePass contour
   * (does not alter materials).
   */
  setSelectedObjects(objects: THREE.Object3D[]): void {
    this.outlinePass.selectedObjects = objects;
    this.outlinePass.enabled = objects.length > 0;
    this.invalidate();
  }

  getSelectedObjects(): THREE.Object3D[] {
    return this.outlinePass.selectedObjects;
  }

  /**
   * Host depth-of-field via BokehPass (depth buffer). Not a document texture.
   * `focus` is world-space distance; `aperture` / `maxblur` match three.js BokehPass.
   */
  setDepthOfField(opts: {
    enabled?: boolean;
    focus?: number;
    aperture?: number;
    maxblur?: number;
  }): void {
    if (opts.enabled != null) this.bokehPass.enabled = !!opts.enabled;
    const u = this.bokehPass.uniforms as Record<
      string,
      { value: number } | undefined
    >;
    if (opts.focus != null && u.focus) u.focus.value = opts.focus;
    if (opts.aperture != null && u.aperture) u.aperture.value = opts.aperture;
    if (opts.maxblur != null && u.maxblur) u.maxblur.value = opts.maxblur;
    this.invalidate();
  }

  /**
   * Full-screen film grain. Optional `mapId` references a document `<s3dx:texture>`.
   */
  setFilmGrain(opts: {
    enabled?: boolean;
    intensity?: number;
    mapId?: string | null;
  }): void {
    if (opts.enabled != null) this.filmGrainPass.enabled = !!opts.enabled;
    if (opts.intensity != null) {
      this.filmGrainPass.uniforms["intensity"].value = opts.intensity;
    }
    if (opts.mapId !== undefined) {
      const tex = opts.mapId
        ? this.viewer.textures.get(opts.mapId)
        : null;
      this.filmGrainPass.uniforms["tGrain"].value = tex;
    }
    this.invalidate();
  }

  /**
   * Register a scene composited before OutputPass (after outline / grain).
   * Use for editor gizmos that must not affect OutlinePass but still need
   * the same MSAA / linear blending as the beauty pass.
   */
  addOverlayScene(scene: THREE.Scene): void {
    if (this.overlayScenes.includes(scene)) return;
    this.overlayScenes.push(scene);
    this.invalidate();
  }

  removeOverlayScene(scene: THREE.Scene): void {
    const i = this.overlayScenes.indexOf(scene);
    if (i >= 0) this.overlayScenes.splice(i, 1);
    this.invalidate();
  }

  async loadSvg(
    svgText: string,
    options: {
      fitCamera?: boolean;
      documentBaseUrl?: string;
      documentAssetUrls?: Record<string, string>;
    } = {}
  ): Promise<EvaluationResult> {
    this.svgText = svgText;
    if (options.documentBaseUrl !== undefined) {
      this.documentBaseUrl = options.documentBaseUrl;
    }
    if (options.documentAssetUrls !== undefined) {
      this.documentAssetUrls = { ...options.documentAssetUrls };
    }
    this.seedParams = extractStyleParams(svgText);
    // Fresh document: drop prior external pins (DOM seeds are not external).
    this.params = {};
    this.animParamOverrides = {};
    this.animScopedOverrides = {};
    this.animNestedParamOverrides = {};
    this.animNestedScopedOverrides = {};
    this.animation.clear();
    this.gltfClips.clear();
    this.animUserPaused = false;
    this.standaloneGltf = false;
    this.revokeGltfObjectUrls();
    // Drop the prior document's continuous RAF immediately so a static
    // follow-up load does not keep painting while reload is in flight.
    this.setContinuousRender(false);
    this.clearAnimHeartbeat();
    return this.reload({ fitCamera: options.fitCamera !== false });
  }

  /**
   * Load a standalone glTF / GLB into the viewport (no svg3dx evaluation).
   * `clip` empty / omitted keeps the bind pose. A later `loadSvg` returns to document mode.
   */
  async loadGltf(
    source: string | Blob,
    options: {
      clip?: string;
      fitCamera?: boolean;
      documentBaseUrl?: string;
      documentAssetUrls?: Record<string, string>;
    } = {}
  ): Promise<void> {
    if (options.documentBaseUrl !== undefined) {
      this.documentBaseUrl = options.documentBaseUrl;
    }
    if (options.documentAssetUrls !== undefined) {
      this.documentAssetUrls = { ...options.documentAssetUrls };
    }
    this.svgText = "";
    this.seedParams = {};
    this.params = {};
    this.animation.clear();
    this.gltfClips.clear();
    this.animUserPaused = false;
    this.disposeSession();
    this.standaloneGltf = true;
    this.plainSvg = false;
    this.lastResult = emptyEvaluationResult();
    this.setContinuousRender(false);
    this.clearAnimHeartbeat();
    this.revokeGltfObjectUrls();

    const gen = ++this.reloadGeneration;
    clearGltfCache();
    this.applyDisplayLayout();
    this.syncChromeForDocument(this.lastResult);

    let url: string;
    if (typeof source === "string") {
      url = source;
    } else {
      url = URL.createObjectURL(source);
      this.gltfObjectUrls.push(url);
    }

    this.setLoadProgress(0.2, "assets");
    try {
      const loaded = await loadGltfAsset(
        url,
        this.documentBaseUrl,
        this.documentAssetUrls
      );
      if (gen !== this.reloadGeneration) return;
      this.viewer.clear();
      const mode = this.mode ?? "solid";
      applyGltfDisplayMode(loaded.root, mode);
      const bridge = new THREE.Group();
      bridge.name = "gltf-y-up-to-z-up";
      bridge.userData[SVG3DX_GLTF_INSTANCE] = true;
      bridge.userData[SVG3DX_GLTF_CLIP_NAMES] = clipNamesOf(loaded.animations);
      bridge.userData[SVG3DX_GLTF_CLIP] = (options.clip ?? "").trim();
      bridge.userData.svg3dxGltfAnimations = loaded.animations;
      bridge.applyMatrix4(GLTF_Y_UP_TO_Z_UP);
      bridge.add(loaded.root);
      captureGltfBindPose(bridge);
      this.viewer.root.add(bridge);
      this.bindGltfClips();
      if (options.fitCamera !== false) {
        this.viewer.fitCamera(this.camera, this.controls, this.fitCameraOptions());
      }
      this.setLoadProgress(1, "done");
      this.invalidate();
      this.onResult?.(this.lastResult ?? emptyEvaluationResult());
      // Hide after a paint so the bar can reach 100%, matching document load.
      await nextFrame();
      this.setLoadProgress(null);
    } catch (err) {
      this.setLoadProgress(null);
      throw err;
    }
  }

  /**
   * Switch the playing clip on every hydrated instance (standalone preview).
   * Empty `clip` returns to bind pose.
   */
  setStandaloneGltfClip(clip: string): void {
    if (!this.standaloneGltf) return;
    const name = clip.trim();
    this.viewer.root.traverse((obj) => {
      if (obj.userData?.[SVG3DX_GLTF_INSTANCE]) {
        obj.userData[SVG3DX_GLTF_CLIP] = name;
      }
    });
    this.bindGltfClips();
    this.invalidate();
  }

  /**
   * Base URL for relative `s3dx:gltf` href resolution (SVG document base).
   */
  setDocumentBaseUrl(url: string | undefined): void {
    if (this.documentBaseUrl === url) return;
    this.documentBaseUrl = url;
    // Relative glTF/texture hrefs resolve against this base — same as sidecar.
    clearGltfCache();
    this.syncDocumentAssetContext({ rebindGltf: true });
  }

  getDocumentBaseUrl(): string | undefined {
    return this.documentBaseUrl;
  }

  /** Local sidecar map for relative glTF hrefs (blob: URLs etc.). */
  setDocumentAssetUrls(urls: Record<string, string> | undefined): void {
    this.documentAssetUrls = urls ? { ...urls } : undefined;
    // Blob / sidecar maps often rewrite the same relative href → new URL.
    clearGltfCache();
    this.syncDocumentAssetContext({ rebindGltf: true });
  }

  getDocumentAssetUrls(): Record<string, string> | undefined {
    return this.documentAssetUrls ? { ...this.documentAssetUrls } : undefined;
  }

  /**
   * Update document text + re-evaluate without reframing the camera.
   * Prefer an in-session reload + incremental scene patch so transform /
   * style edits do not wipe the WebGL scene (black flash / viewport jump).
   */
  async applySvg(
    svgText: string,
    options: {
      fitCamera?: boolean;
      documentBaseUrl?: string;
      documentAssetUrls?: Record<string, string>;
    } = {}
  ): Promise<EvaluationResult> {
    this.standaloneGltf = false;
    this.revokeGltfObjectUrls();
    this.gltfClips.clear();
    this.syncGltfChrome();
    this.svgText = svgText;
    if (options.documentBaseUrl !== undefined) {
      this.documentBaseUrl = options.documentBaseUrl;
    }
    if (options.documentAssetUrls !== undefined) {
      this.documentAssetUrls = { ...options.documentAssetUrls };
    }
    this.seedParams = extractStyleParams(svgText);
    // Keep user pins that still exist on `:root`; do not re-elevate DOM seeds.
    this.params = pruneOverridesToSeed(this.params, this.seedParams);
    // Soft in-session edit: keep the animation clock (scrub / key-drag / pause).
    return this.reloadDocumentSoft({
      fitCamera: options.fitCamera === true,
    });
  }

  async setParams(params: ParamMap): Promise<EvaluationResult | null> {
    // Host API full map: values that differ from `:root` seeds become pins.
    this.params =
      Object.keys(this.seedParams).length > 0
        ? externalOverridesFromDisplay(params, this.seedParams)
        : { ...params };
    if (!this.svgText) return null;
    return this.revalidateSession({ fitCamera: false });
  }

  /**
   * Pin one external override (ParamsBar edit). Always pins — including when
   * the value equals the `:root` seed — and pauses playback if that key is
   * animation-driven so the scene visibly stops.
   */
  private async applyDimensionValue(detail: AnnotationValueDetail): Promise<void> {
    const params = this.getParams();
    const name = dimensionDriveParam(detail.tag, params);
    if (!name) {
      this.invalidate();
      return;
    }
    const oldParam = currentParamNumber(params, name);
    const oldMeasure = parseDimensionMeasure(detail.text);
    if (oldParam === null || oldMeasure === null) {
      this.invalidate();
      return;
    }
    const next = scaledParamValue(oldParam, oldMeasure, detail.value);
    if (next === null) {
      this.invalidate();
      return;
    }
    await this.pinParam(name, Number(formatParamNumber(next)));
  }

  async pinParam(
    name: string,
    value: string | number | boolean
  ): Promise<EvaluationResult | null> {
    this.params = { ...this.params, [name]: value };
    if (this.rootAnimatedParamNames().has(name)) {
      this.setAnimationPlaying(false);
    }
    // Drop stale anim sample for this key so merge cannot race a late frame.
    if (name in this.animParamOverrides) {
      const nextAnim = { ...this.animParamOverrides };
      delete nextAnim[name];
      this.animParamOverrides = nextAnim;
    }
    this.syncLiveParamDisplay();
    if (!this.svgText) return null;
    // Preserve scrub time; stay paused after pin.
    return this.revalidateSession({ fitCamera: false });
  }

  /** Drop an explicit external pin so animation / DOM can drive the key again. */
  async unpinParam(name: string): Promise<EvaluationResult | null> {
    if (!(name in this.params)) return this.lastResult;
    const next = { ...this.params };
    delete next[name];
    this.params = next;
    if (!this.svgText) return null;
    return this.revalidateSession({ fitCamera: false });
  }

  getParams(): ParamMap {
    return { ...this.seedParams, ...this.params };
  }

  /**
   * Resolve an attribute expression via the live eval session (document-root
   * param scope). Null when no session / WASM lacks resolveAttr.
   */
  resolveAttr(
    raw: string
  ): { ok: true; value: unknown } | { ok: false; warning: string } | null {
    return this.session?.resolveAttr(raw) ?? null;
  }

  /**
   * Prefer this `s3dx:model` id for evaluation / display.
   * Reloads geometry when document text is already loaded.
   */
  async setModel(
    model: string | undefined,
    options: { fitCamera?: boolean } = {}
  ): Promise<EvaluationResult | null> {
    const next = model || undefined;
    if (this.model === next && this.lastResult) {
      this.syncModelBar(this.lastResult);
      return this.lastResult;
    }
    // First host binding to the model already shown by document `active` — skip re-eval.
    if (this.model === undefined && next && this.lastResult) {
      const shown =
        this.lastResult.active_model ??
        this.lastResult.models.find((m) => m.active)?.id ??
        this.lastResult.models[0]?.id;
      if (shown === next) {
        this.model = next;
        this.syncModelBar(this.lastResult);
        return this.lastResult;
      }
    }
    this.model = next;
    if (!this.svgText) {
      this.syncModelBar(this.lastResult);
      return null;
    }
    return this.revalidateSession({
      fitCamera: options.fitCamera !== false,
      kind: "model",
    });
  }

  getModel(): string | undefined {
    return this.model;
  }

  /**
   * On-demand extra named defs group ids (beyond the active model).
   * Reloads geometry when document text is already loaded unless `reload: false`.
   */
  async setExtraDefs(
    ids: string[],
    options: { fitCamera?: boolean; reload?: boolean; force?: boolean } = {}
  ): Promise<EvaluationResult | null> {
    const next = [...new Set(ids.filter(Boolean))];
    const same =
      next.length === this.extraDefs.length &&
      next.every((id, i) => id === this.extraDefs[i]);
    if (
      same &&
      this.lastResult &&
      options.reload !== false &&
      options.force !== true
    ) {
      return this.lastResult;
    }
    this.extraDefs = next;
    if (options.reload === false || !this.svgText) {
      return this.lastResult;
    }
    return this.revalidateSession({
      fitCamera: options.fitCamera === true,
      kind: "extraDefs",
    });
  }

  getExtraDefs(): string[] {
    return [...this.extraDefs];
  }

  /**
   * Keep skipped if/if-not branches as `inactive` groups (Studio ghost reveal).
   * Reloads when document text is already loaded unless `reload: false`.
   */
  async setRetainInactive(
    retain: boolean,
    options: { fitCamera?: boolean; reload?: boolean } = {}
  ): Promise<EvaluationResult | null> {
    const next = retain === true;
    if (next === this.retainInactive && this.lastResult && options.reload !== false) {
      return this.lastResult;
    }
    this.retainInactive = next;
    if (options.reload === false || !this.svgText) {
      return this.lastResult;
    }
    return this.revalidateSession({
      fitCamera: options.fitCamera === true,
      kind: "retainInactive",
    });
  }

  getRetainInactive(): boolean {
    return this.retainInactive;
  }

  setMode(mode: string | undefined): void {
    if (this.mode === mode) return;
    this.mode = mode;
    // Display mode is baked into meshes at bind time — rebuild without re-parse.
    if (this.standaloneGltf) {
      this.viewer.root.traverse((obj) => {
        if (obj.userData?.[SVG3DX_GLTF_INSTANCE]) {
          applyGltfDisplayMode(obj, this.mode ?? "solid");
        }
      });
      this.syncGltfChrome();
      this.invalidate();
      return;
    }
    if (!this.lastResult || this.plainSvg) {
      this.invalidate();
      return;
    }
    const gen = this.reloadGeneration;
    const result = this.lastResult;
    const bind = this.fromResultQueue.then(async () => {
      if (gen !== this.reloadGeneration) return;
      await this.viewer.fromResult(
        result,
        this.mode,
        this.svgText,
        this.documentBaseUrl,
        this.documentAssetUrls
      );
    });
    this.fromResultQueue = bind.catch(() => {});
    void bind.then(() => {
      if (gen === this.reloadGeneration) this.invalidate();
    });
  }

  /** Update Three.js scene clear / backdrop color (hex number or CSS color string). */
  setBackground(color: number | string): void {
    const bg = new THREE.Color();
    try {
      if (typeof color === "number") bg.set(color);
      else bg.setStyle(color);
    } catch {
      // Unparseable CSS (e.g. unresolved var()) — keep a readable default.
      bg.set(0xe8eef2);
    }
    this.scene.background = bg;
    this.renderer.setClearColor(bg, 1);
    this.viewHelper.adaptToBackground(bg);
    this.invalidate();
  }

  /**
   * Push document base / sidecar map into TextureRuntime. Optionally rebuild
   * the scene so glTF placeholders pick up new blob URLs.
   */
  private syncDocumentAssetContext(options: { rebindGltf: boolean }): void {
    this.viewer.textures.setDocumentContext({
      documentBaseUrl: this.documentBaseUrl,
      assetUrls: this.documentAssetUrls,
    });
    this.viewer.textures.invalidateExternalMaps();
    if (!this.lastResult || this.plainSvg) {
      this.invalidate();
      return;
    }
    if (options.rebindGltf && this.svgText) {
      const gen = this.reloadGeneration;
      const result = this.lastResult;
      const bind = this.fromResultQueue.then(async () => {
        if (gen !== this.reloadGeneration) return;
        await this.viewer.fromResult(
          result,
          this.mode,
          this.svgText,
          this.documentBaseUrl,
          this.documentAssetUrls
        );
      });
      this.fromResultQueue = bind.catch(() => {});
      void bind.then(() => {
        if (gen === this.reloadGeneration) this.invalidate();
      });
      return;
    }
    const gen = this.reloadGeneration;
    void this.viewer.textures.ensureAll().then(() => {
      if (gen !== this.reloadGeneration) return;
      rebindAppearanceMaps(this.viewer.root, this.viewer.textures);
      this.invalidate();
    });
  }

  /**
   * Gold selection edge — same NormalBlending + alpha overlay for light and
   * dark (stock AdditiveBlending washes out on pale page gray).
   */
  private syncSelectionOutline(): void {
    applySelectionEdgeColors();
    this.outlinePass.visibleEdgeColor.copy(SELECTION_EDGE);
    this.outlinePass.hiddenEdgeColor.copy(SELECTION_EDGE_HIDDEN);
    this.outlinePass.edgeStrength = SELECTION_OUTLINE_TUNING.edgeStrength;
    this.outlinePass.edgeThickness = SELECTION_OUTLINE_TUNING.edgeThickness;
    this.outlinePass.edgeGlow = SELECTION_OUTLINE_TUNING.edgeGlow;

    if (this.outlineOverlayReady) return;
    const mat = this.outlinePass.overlayMaterial;
    mat.blending = THREE.NormalBlending;
    mat.fragmentShader = OUTLINE_OVERLAY_FS_ALPHA;
    mat.transparent = true;
    mat.depthTest = false;
    mat.depthWrite = false;
    mat.needsUpdate = true;
    this.outlineOverlayReady = true;
  }

  getResult(): EvaluationResult | null {
    return this.lastResult;
  }

  /** True when the last loaded document is plain SVG (no svg3dx namespace opt-in). */
  isPlainSvg(): boolean {
    return this.plainSvg;
  }

  getDisplayModes(): DisplayModeState {
    return { ...this.displayModes };
  }

  setDisplayModes(state: Partial<DisplayModeState>): void {
    this.displayModes = {
      kernel: state.kernel ?? this.displayModes.kernel,
      svg3dx: state.svg3dx ?? this.displayModes.svg3dx,
    };
    this.displayModeBar?.setState(this.displayModes);
    this.settingsBar?.setState(this.displayModes);
    this.applyDisplayLayout();
  }

  getUiState(): ViewerUiState {
    return {
      settingsButton: this.uiPrefs.settingsButton,
      modelBar: this.uiPrefs.modelBar,
      paramsBar: this.uiPrefs.paramsBar,
      viewHelper: this.viewHelperVisible,
      axesHelper: this.axesHelperVisible,
      planeHelper: this.planeHelperVisible,
      operationHints: this.operationHintsVisible,
      quality: this.quality,
      antialias: this.antialias,
      anisotropy: this.anisotropy,
      environment: this.useEnvironment,
      pixelRatio: normalizePixelRatioLevel(this.maxPixelRatio),
      kernel: this.displayModes.kernel,
      svg3dx: this.displayModes.svg3dx,
    };
  }

  /** Update overlay / helper / antialias preferences (settings menu + host API). */
  setUiState(partial: Partial<ViewerUiState>): void {
    this.applyUiState({ ...this.getUiState(), ...partial });
    // applyUiState may have expanded quality → AA/AF; sync the full result.
    this.settingsBar?.setState(this.getUiState());
  }

  getQuality(): QualityPreset {
    return this.quality;
  }

  setQuality(preset: QualityPreset): void {
    this.setUiState({ quality: preset });
  }

  /** Last GPU probe used for `quality: "auto"` (null before renderer init). */
  getGpuQuality(): GpuQualityProfile | null {
    return this.gpuProfile;
  }

  getAntialias(): AntialiasLevel {
    return this.antialias;
  }

  setAntialias(level: AntialiasLevel): void {
    this.setUiState({ antialias: level });
  }

  getAnisotropy(): AnisotropyLevel {
    return this.anisotropy;
  }

  setAnisotropy(level: AnisotropyLevel): void {
    this.setUiState({ anisotropy: level });
  }

  getLocale(): ViewerLocale {
    return this.locale;
  }

  /** Update overlay chrome language (Model / Params / Display toggles). */
  setLocale(locale: ViewerLocale): void {
    this.locale = locale;
    this.displayModeBar?.setLocale(locale);
    this.annotationBar?.setLocale(locale);
    this.gltfChromeBar?.setLocale(locale);
    this.modelBar?.setLocale(locale);
    this.paramsBar?.setLocale(locale);
    this.settingsBar?.setLocale(locale);
    this.walkHints?.setLocale(locale);
    this.paramPanel?.setLocale(locale);
  }

  private applyUiState(state: ViewerUiState): void {
    this.uiPrefs.settingsButton = state.settingsButton;
    this.uiPrefs.modelBar = state.modelBar;
    this.uiPrefs.paramsBar = state.paramsBar;

    this.viewHelperVisible = state.viewHelper;
    this.axesHelperVisible = state.axesHelper;
    this.planeHelperVisible = state.planeHelper;
    this.operationHintsVisible = state.operationHints !== false;
    if (this.axesHelper) this.axesHelper.visible = state.axesHelper;
    if (this.planeHelper) this.planeHelper.visible = state.planeHelper;
    // Hide walk legend immediately if the user turns hints off mid-walk.
    if (!this.operationHintsVisible) this.walkHints?.setVisible(false);
    else if (this.firstPerson?.active) this.walkHints?.setVisible(true);
    this.syncViewHelperMargin();

    this.modelBar?.setVisible(state.modelBar);
    this.paramsBar?.setVisible(state.paramsBar);

    let quality = this.normalizeQuality(state.quality);
    const qualityChanged = quality !== this.quality;
    let nextAa = this.normalizeAntialias(state.antialias);
    let nextAf = this.normalizeAnisotropy(state.anisotropy);
    let nextPr = normalizePixelRatioLevel(state.pixelRatio);
    let nextEnv = !!state.environment;

    // Named presets drive AA/AF/PR/IBL together. Hand-editing any one flips to
    // custom but must not rewrite the other knobs (esp. IBL ↔ antialias).
    if (qualityChanged && quality !== "custom" && this.gpuProfile) {
      const resolved = resolveQualityPreset(quality, this.gpuProfile);
      nextAa = resolved.antialias;
      nextAf = resolved.anisotropy;
      nextPr = normalizePixelRatioLevel(resolved.maxPixelRatio);
      nextEnv = resolved.environment;
    } else if (
      !qualityChanged &&
      quality !== "custom" &&
      (nextAa !== this.antialias ||
        nextAf !== this.anisotropy ||
        nextPr !== normalizePixelRatioLevel(this.maxPixelRatio) ||
        nextEnv !== this.useEnvironment)
    ) {
      quality = "custom";
    }

    const aaChanged = nextAa !== this.antialias;
    const afChanged = nextAf !== this.anisotropy;
    const prChanged = nextPr !== this.maxPixelRatio;
    const envChanged = nextEnv !== this.useEnvironment;
    this.quality = quality;

    // Apply AF before AA resize so the following paint samples new anisotropy.
    this.anisotropy = nextAf;
    if (afChanged) {
      this.viewer.textures.setAnisotropy(nextAf);
      this.viewer.textures.initAll(this.renderer);
    }

    this.antialias = nextAa;
    if (aaChanged) {
      this.applyAntialiasSamples(nextAa);
    }

    this.maxPixelRatio = nextPr;
    if (prChanged) {
      this.applyPixelRatioCap(nextPr);
    }

    this.useEnvironment = nextEnv;
    if (envChanged) {
      this.syncEnvironment();
    }

    if (qualityChanged || aaChanged || afChanged || prChanged || envChanged) {
      this.settingsBar?.setState({
        quality: this.quality,
        antialias: this.antialias,
        anisotropy: this.anisotropy,
        pixelRatio: normalizePixelRatioLevel(this.maxPixelRatio),
        environment: this.useEnvironment,
      });
      this.writePersistedUi();
    }

    const modesChanged =
      state.kernel !== this.displayModes.kernel ||
      state.svg3dx !== this.displayModes.svg3dx;
    if (modesChanged) {
      this.displayModes = { kernel: state.kernel, svg3dx: state.svg3dx };
      this.displayModeBar?.setState(this.displayModes);
      this.applyDisplayLayout();
    }
    this.invalidate();
  }

  private normalizeQuality(preset: string): QualityPreset {
    if (
      preset === "auto" ||
      preset === "low" ||
      preset === "medium" ||
      preset === "high" ||
      preset === "custom"
    ) {
      return preset;
    }
    return "auto";
  }

  /** Persist quality knobs so the next EmbedViewer remount restores them. */
  private writePersistedUi(): void {
    if (!this.persistUiState) return;
    savePersistedViewerUi({
      quality: this.quality,
      antialias: this.antialias,
      anisotropy: this.anisotropy,
      environment: this.useEnvironment,
      pixelRatio: normalizePixelRatioLevel(this.maxPixelRatio),
    });
  }

  private normalizeAntialias(level: number): AntialiasLevel {
    if (level === 2 || level === 4 || level === 8) return level;
    return 0;
  }

  private normalizeAnisotropy(level: number): AnisotropyLevel {
    return clampAnisotropy(level, this.maxAnisotropy);
  }

  /**
   * Keep ViewHelper slightly below the top-right settings gear when that chrome is on.
   * Hosts can change the inset with `setViewHelperMarginTop` / `viewHelperMarginTop`.
   */
  private syncViewHelperMargin(): void {
    this.viewHelper.marginTop =
      this.settingsBar && this.uiPrefs.settingsButton
        ? this.viewHelperMarginTop
        : 0;
  }

  /** Extra CSS px above ViewHelper while the settings gear is visible. */
  setViewHelperMarginTop(px: number): void {
    this.viewHelperMarginTop = Math.max(0, px);
    this.syncViewHelperMargin();
    this.invalidate();
  }

  private applyAntialiasSamples(samples: AntialiasLevel): void {
    // Mutating `rt.samples` + dispose/setSize is unreliable across three.js /
    // ANGLE — rebuild both composer targets via reset() so 0/2/4/8 actually differ.
    // Runtime AA (scene + OverlayScenesPass gizmos / ViewHelper) is composer
    // RT MSAA only; canvas MSAA stays off.
    // Pass CSS-sized RT (same as constructor): reset() does not rewrite
    // composer._width/_height from the target; setSize then owns device size.
    const w = this.canvasWrap.clientWidth || 1;
    const h = this.canvasWrap.clientHeight || 1;
    const pr = this.renderer.getPixelRatio();
    const rt = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w)),
      Math.max(1, Math.floor(h)),
      {
        type: THREE.HalfFloatType,
        samples,
      }
    );
    rt.texture.name = "EffectComposer.rt1";
    this.composer.reset(rt);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
  }

  /** Cap drawing-buffer resolution (biggest lever for orbit fill-rate on HiDPI). */
  private applyPixelRatioCap(cap: number): void {
    const pr = Math.min(
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
      Math.max(1, cap)
    );
    this.renderer.setPixelRatio(pr);
    const w = this.canvasWrap?.clientWidth || 1;
    const h = this.canvasWrap?.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }
  }

  /**
   * Toggle RoomEnvironment IBL. Metals need it; low-tier orbit pays too much
   * per fragment with MeshPhysicalMaterial + env map. Without IBL, lift the
   * classic lights so dielectrics do not read muddy-dark.
   */
  private syncEnvironment(): void {
    if (this.useEnvironment) {
      if (!this.envMap) {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        pmrem.dispose();
      }
      this.scene.environment = this.envMap;
      if (this.hemiLight) this.hemiLight.intensity = 0.65;
      if (this.ambientLight) this.ambientLight.intensity = 0.35;
      if (this.keyLight) this.keyLight.intensity = 1.15;
      if (this.fillLight) this.fillLight.intensity = 0.35;
      return;
    }
    this.scene.environment = null;
    // IBL usually carries most of the fill on MeshPhysicalMaterial; without it
    // classic lights need a large lift (≈2.5–3× the with-IBL baselines).
    if (this.hemiLight) this.hemiLight.intensity = 1.85;
    if (this.ambientLight) this.ambientLight.intensity = 0.95;
    if (this.keyLight) this.keyLight.intensity = 1.9;
    if (this.fillLight) this.fillLight.intensity = 0.9;
  }

  /**
   * Top progress line. Call only from operations that opted into
   * `showProgress` (document load) — never infer from refresh cause.
   */
  private setLoadProgress(
    value: number | "indeterminate" | null,
    phase?: LoadPhase
  ): void {
    if (phase) this.onLoadPhase?.(phase);
    if (!this.progressTrack || !this.progressFill) return;
    if (value === null) {
      this.progressTrack.classList.remove(
        "svg3dx-load-progress--visible",
        "svg3dx-load-progress--indeterminate"
      );
      this.progressFill.style.transform = "scaleX(0)";
      return;
    }
    this.progressTrack.classList.add("svg3dx-load-progress--visible");
    if (value === "indeterminate") {
      this.progressTrack.classList.add("svg3dx-load-progress--indeterminate");
      return;
    }
    this.progressTrack.classList.remove("svg3dx-load-progress--indeterminate");
    const t = Math.max(0, Math.min(1, value));
    this.progressFill.style.transform = `scaleX(${t})`;
  }

  private evalParams(): ParamMap {
    // Spec §2.3: external (host/UI params) > animation samples > DOM.
    return {
      ...this.animParamOverrides,
      ...this.params,
    };
  }

  private disposeSession(): void {
    this.session?.dispose();
    this.session = null;
  }

  private revokeGltfObjectUrls(): void {
    for (const url of this.gltfObjectUrls) {
      URL.revokeObjectURL(url);
    }
    this.gltfObjectUrls = [];
  }

  private bindGltfClips(): void {
    this.gltfClips.bindFromRoot(this.viewer.root, (instance) => {
      const clips = instance.userData.svg3dxGltfAnimations;
      return Array.isArray(clips) ? clips : [];
    });
    this.gltfClips.setPlaying(!this.animUserPaused);
    if (this.animation.hasAnimations && this.gltfClips.hasClips) {
      this.gltfClips.setTime(this.animation.getDocTime());
    }
    this.syncAnimContinuousRender();
    this.syncGltfChrome();
  }

  /** Continuous frames only while SMIL or a glTF clip is actually playing. */
  private syncAnimContinuousRender(): void {
    const playing =
      (this.animation.hasAnimations && this.animation.isPlaying) ||
      this.gltfClips.isPlaying;
    if (playing) {
      this.setContinuousRender(true);
      return;
    }
    this.setContinuousRender(false);
    this.clearAnimHeartbeat();
  }

  private syncGltfChrome(): void {
    const showPlay = this.gltfClips.hasClips;
    const showMode = this.standaloneGltf;
    this.gltfChromeBar?.setState({
      visible: showPlay || showMode,
      showPlay,
      playing: this.getAnimationPlaying(),
      showMode,
      mode: this.mode ?? "solid",
    });
  }

  private async bindUpdateResult(
    update: UpdateResult,
    gen: number,
    options: {
      fitCamera?: boolean;
      /** Soft update: keep animation clock, skip chrome rebind. */
      soft?: boolean;
      showProgress?: boolean;
      incremental?: boolean;
    }
  ): Promise<EvaluationResult> {
    const result = update.result;
    if (gen !== this.reloadGeneration) {
      this.setLoadProgress(null);
      return this.lastResult ?? result;
    }
    this.lastResult = result;
    if (result.warnings.length) this.onWarnings?.(result.warnings);
    const showProgress = options.showProgress === true;

    const bind = this.fromResultQueue.then(async () => {
      if (gen !== this.reloadGeneration) return;
      if (showProgress) this.setLoadProgress(0.9, "building");
      let applied = false;
      if (options.incremental) {
        applied = this.viewer.applyUpdateChanges(
          update.changes,
          result,
          this.mode
        );
        if (applied) {
          // Host may have changed base/sidecar after the last full bind.
          this.viewer.textures.setDocumentContext({
            documentBaseUrl: this.documentBaseUrl,
            assetUrls: this.documentAssetUrls,
          });
          // Match finishProgressiveBind: wait for image maps before rebind.
          await this.viewer.textures.ensureAll();
          const library = materialLibraryFromResult(result.materials);
          await hydrateGltfPlaceholders(
            this.viewer.root,
            this.documentBaseUrl,
            library,
            this.documentAssetUrls as GltfAssetUrlMap | undefined,
            { afterInstance: this.viewer.buildHooks.afterGltfHydrated }
          );
          // Match fromResult: CSG after glTF hydrate must see TextureRuntime
          // maps, then rebind (deferred bool materials were built without lookup).
          withTextureLookup(this.viewer.textures, () => {
            recomputeBoolFallbacks(
              this.viewer.root,
              this.mode ??
                result.models.find((m) => m.active)?.mode ??
                "solid",
              library
            );
          });
          rebindAppearanceMaps(this.viewer.root, this.viewer.textures);
          // Incremental 3D path skips fromResult — keep paper SVG overlay current.
          this.viewer.refreshSvg2d(this.svgText);
        }
      }
      if (!applied) {
        await this.viewer.fromResult(
          result,
          this.mode,
          this.svgText,
          this.documentBaseUrl,
          this.documentAssetUrls
        );
      }
      if (showProgress) this.setLoadProgress(1, "assets");
    });
    this.fromResultQueue = bind.catch(() => {});
    await bind;
    if (gen !== this.reloadGeneration) {
      // Soft successors never drive the bar — always dismiss leftovers.
      this.setLoadProgress(null);
      return this.lastResult ?? result;
    }
    return this.finalizeReload(result, gen, options);
  }

  /** Fold glyph/baseline warnings collected while meshing into the host result. */
  private mergeFontWarnings(result: EvaluationResult): EvaluationResult {
    const extra = takeFontWarnings();
    if (!extra.length) return result;
    const warnings = [...result.warnings];
    for (const warning of extra) {
      if (!warnings.includes(warning)) warnings.push(warning);
    }
    const merged = { ...result, warnings };
    this.lastResult = merged;
    this.onWarnings?.(warnings);
    return merged;
  }

  private async finalizeReload(
    result: EvaluationResult,
    gen: number,
    options: {
      fitCamera?: boolean;
      soft?: boolean;
      showProgress?: boolean;
    }
  ): Promise<EvaluationResult> {
    const showProgress = options.showProgress === true;
    const soft = options.soft === true;
    if (gen !== this.reloadGeneration) {
      takeFontWarnings();
      this.setLoadProgress(null);
      return this.lastResult ?? result;
    }
    result = this.mergeFontWarnings(result);
    this.refreshSeedFromSession();
    this.bindGltfClips();
    this.syncAnimationsAfterBind(result, !soft);
    this.syncWorldHelpersSize();
    this.syncKernelHost();
    if (!soft) {
      this.syncChromeForDocument(result);
    } else if (!this.plainSvg) {
      // Soft edit: seed whitelist may have changed — refresh param rows.
      this.syncParamsUi(result);
    }
    if (options.fitCamera !== false) {
      this.autoFit = true;
      // Soft final framing (animate if we were tracking; snap if tiny canvas).
      const w = this.canvasWrap.clientWidth;
      const h = this.canvasWrap.clientHeight;
      if (w < 32 || h < 32) {
        this.progressiveCamTrack = false;
        this.camTween = null;
        const framed = this.viewer.fitCamera(
          this.camera,
          this.controls,
          this.fitCameraOptions()
        );
        this.pendingFit = framed;
      } else if (this.progressiveCamTrack || this.progressiveCamRadius > 0) {
        this.progressiveCamTrack = true;
        this.trackProgressiveCamera({
          force: true,
          animate: true,
          durationMs: 360,
        });
        this.progressiveCamTrack = false;
        this.pendingFit = false;
      } else {
        this.viewer.fitCamera(
          this.camera,
          this.controls,
          this.fitCameraOptions()
        );
        this.pendingFit = false;
      }
    } else {
      this.progressiveCamTrack = false;
    }
    this.syncAnnotationChrome(this.lastResult);
    this.onResult?.(result);
    this.invalidate();
    if (!showProgress) {
      // Soft update must still clear a bar left by a superseded document load.
      this.setLoadProgress(null);
      return result;
    }
    this.setLoadProgress(1, "done");
    // Hide after a paint so the bar can reach 100%.
    await nextFrame();
    // Always dismiss: an animation soft-reload may have bumped generation
    // during the frame wait and would otherwise leave the bar stuck visible.
    this.setLoadProgress(null);
    return result;
  }

  /**
   * Soft document-text update: re-parse via `session.reload` and patch the
   * scene incrementally. Avoids progressive `clear()` that flashes black when
   * studio commits a gizmo transform or style/param XML edit.
   * Falls back to full progressive `reload` when no session is available.
   */
  private async reloadDocumentSoft(
    options: { fitCamera?: boolean } = {}
  ): Promise<EvaluationResult> {
    this.plainSvg = !this.standaloneGltf && !isSvg3dxDocument(this.svgText);
    this.applyDisplayLayout();
    if (this.standaloneGltf) {
      return this.lastResult ?? emptyEvaluationResult();
    }
    if (this.plainSvg || !this.svgText) {
      return this.reload({
        fitCamera: options.fitCamera === true,
        soft: true,
        showProgress: false,
      });
    }
    if (!this.session) {
      return this.reload({
        fitCamera: options.fitCamera === true,
        soft: true,
        showProgress: false,
      });
    }
    const gen = ++this.reloadGeneration;
    try {
      const nestedDocuments = await collectNestedDocuments(this.svgText, {
        documentBaseUrl: this.documentBaseUrl,
        assetUrls: this.documentAssetUrls,
      });
      if (gen !== this.reloadGeneration) {
        return this.lastResult ?? emptyEvaluationResult();
      }
      this.session.setNestedDocuments(nestedDocuments);
      this.session.replaceScopedParams(this.animScopedOverrides);
      this.session.replaceNestedAnimParams(
        this.animNestedParamOverrides,
        this.animNestedScopedOverrides
      );
      // Sync host pins + anim samples onto the session *before* re-parse so
      // reload keeps them. Discard this eval — only bind the reload diff.
      this.session.setParams(this.evalParams());
      if (gen !== this.reloadGeneration) {
        return this.lastResult ?? emptyEvaluationResult();
      }
      const update = this.session.reload(this.svgText);
      if (gen !== this.reloadGeneration) {
        return this.lastResult ?? update.result;
      }
      return await this.bindUpdateResult(update, gen, {
        fitCamera: options.fitCamera === true,
        soft: true,
        showProgress: false,
        incremental: true,
      });
    } catch (err) {
      console.warn(
        "[svg3dx-viewer] soft document reload failed; reopening",
        err
      );
      this.disposeSession();
      return this.reload({
        fitCamera: options.fitCamera === true,
        soft: true,
        showProgress: false,
      });
    }
  }

  /**
   * Re-evaluate via session without re-parsing XML (params / model / extras).
   * Falls back to full progressive `reload` when no session is available.
   * Soft + no progress by default — in-session updates, not document loads.
   */
  private async revalidateSession(
    options: {
      fitCamera?: boolean;
      soft?: boolean;
      showProgress?: boolean;
      kind?: "params" | "model" | "extraDefs" | "retainInactive";
    } = {}
  ): Promise<EvaluationResult> {
    if (this.plainSvg || !this.svgText) {
      return this.lastResult ?? emptyEvaluationResult();
    }
    const showProgress = options.showProgress === true;
    const soft = options.soft !== false;
    if (!this.session || this.session.svgText !== this.svgText) {
      // Text already diverged (host wrote SVG first): soft incremental reopen.
      if (soft && this.session) {
        return this.reloadDocumentSoft({ fitCamera: options.fitCamera });
      }
      return this.reload({ ...options, soft, showProgress });
    }
    const gen = ++this.reloadGeneration;
    if (showProgress) this.setLoadProgress("indeterminate", "evaluating");
    try {
      const kind = options.kind ?? "params";
      // Keep scoped overrides current for every re-eval path (model / extras /
      // retainInactive also re-evaluate with the session's stored maps).
      this.session.replaceScopedParams(this.animScopedOverrides);
      this.session.replaceNestedAnimParams(
        this.animNestedParamOverrides,
        this.animNestedScopedOverrides
      );
      let update: UpdateResult;
      if (kind === "model") {
        update = this.session.setModel(this.model);
      } else if (kind === "extraDefs") {
        update = this.session.setExtraDefs(this.extraDefs);
      } else if (kind === "retainInactive") {
        update = this.session.setRetainInactive(this.retainInactive);
      } else {
        update = this.session.setParams(this.evalParams());
      }
      if (gen !== this.reloadGeneration) {
        this.setLoadProgress(null);
        return this.lastResult ?? update.result;
      }
      return await this.bindUpdateResult(update, gen, {
        ...options,
        soft,
        showProgress,
        incremental: true,
      });
    } catch (err) {
      console.warn("[svg3dx-viewer] session revalidate failed; reopening", err);
      this.disposeSession();
      return this.reload({ ...options, soft, showProgress });
    }
  }

  /** Full document load / re-parse. Progress UI on by default; not soft. */
  private async reload(
    options: {
      fitCamera?: boolean;
      soft?: boolean;
      showProgress?: boolean;
    } = {}
  ): Promise<EvaluationResult> {
    const gen = ++this.reloadGeneration;
    const showProgress = options.showProgress !== false;
    const soft = options.soft === true;
    // Document text / asset map may change; do not reuse prior glTF clones.
    clearGltfCache();
    this.gltfClips.clear();
    this.plainSvg = !this.standaloneGltf && !isSvg3dxDocument(this.svgText);
    this.applyDisplayLayout();

    if (this.standaloneGltf) {
      return this.lastResult ?? emptyEvaluationResult();
    }

    if (this.plainSvg) {
      this.disposeSession();
      const result = emptyEvaluationResult();
      this.lastResult = result;
      if (showProgress) this.setLoadProgress(0.2, "parsing");
      const bind = this.fromResultQueue.then(async () => {
        if (gen !== this.reloadGeneration) return;
        if (showProgress) this.setLoadProgress(0.5, "building");
        await this.viewer.fromResult(
          result,
          this.mode,
          this.svgText,
          this.documentBaseUrl,
          this.documentAssetUrls
        );
      });
      this.fromResultQueue = bind.catch(() => {});
      await bind;
      return this.finalizeReload(result, gen, { ...options, soft, showProgress });
    }

    const evalParams = this.evalParams();
    if (showProgress) this.setLoadProgress(0.05, "parsing");
    try {
      this.disposeSession();
      const nestedDocuments = await collectNestedDocuments(this.svgText, {
        documentBaseUrl: this.documentBaseUrl,
        assetUrls: this.documentAssetUrls,
      });
      this.session = await DocumentEvalSession.beginOpenProgressive(
        this.svgText,
        evalParams,
        this.model,
        {
          retainInactive: this.retainInactive,
          extraDefs: this.extraDefs,
          nestedDocuments,
        }
      );
      if (gen !== this.reloadGeneration) {
        this.disposeSession();
        this.setLoadProgress(null);
        return this.lastResult ?? emptyEvaluationResult();
      }

      const models = this.session.progressiveModels();
      const materials = this.session.progressiveMaterials();
      const textures = this.session.progressiveTextures();
      const earlyWarnings = this.session.progressiveWarnings();
      const totalHint = this.session.progressiveTotalHint() ?? 0;
      if (showProgress) this.setLoadProgress(0.08, "evaluating");
      if (earlyWarnings.length) this.onWarnings?.(earlyWarnings);

      const wantFit = options.fitCamera !== false;
      if (wantFit) {
        this.autoFit = true;
        this.progressiveCamTrack = true;
        this.progressiveCamRadius = 0;
        this.camTween = null;
      }

      const bind = this.fromResultQueue.then(async () => {
        if (gen !== this.reloadGeneration || !this.session) return;
        this.viewer.textures.setDocumentContext({
          documentBaseUrl: this.documentBaseUrl,
          assetUrls: this.documentAssetUrls,
        });
        await ensureDefaultFont();
        await syncDocumentFonts(
          undefined,
          this.documentBaseUrl,
          this.documentAssetUrls as Record<string, string> | undefined
        );
        this.viewer.beginProgressiveBind(
          {
            models,
            materials,
            textures,
            warnings: earlyWarnings,
            active_model:
              models.find((m) => m.active)?.id ?? models[0]?.id ?? null,
          },
          this.mode
        );

        for (;;) {
          if (gen !== this.reloadGeneration || !this.session) return;
          const batch = this.session.nextBatch();
          if (!batch) break;
          this.onEvalBatch?.(batch);
          if (batch.phase === "evaluating") {
            this.viewer.appendInstructions(batch.instructions);
            const denom = (batch.total_hint ?? totalHint) || 1;
            const evalFrac = Math.min(1, (batch.index + 1) / denom);
            if (showProgress) {
              this.setLoadProgress(0.08 + evalFrac * 0.62, "evaluating");
            }
            if (wantFit) this.trackProgressiveCamera();
            this.invalidate();
            await nextFrame();
          }
          if (batch.phase === "done") break;
        }

        if (gen !== this.reloadGeneration || !this.session) return;
        if (showProgress) this.setLoadProgress(0.75, "building");
        let update = this.session.finishProgressive();
        // Progressive batches evaluated without animation sample maps. When
        // root scoped or nested recipe samples are active, re-eval and rebuild
        // so geometry picks up the overrides.
        this.session.replaceNestedAnimParams(
          this.animNestedParamOverrides,
          this.animNestedScopedOverrides
        );
        const hasScoped = Object.keys(this.animScopedOverrides).length > 0;
        const hasNestedAnim =
          Object.keys(this.animNestedParamOverrides).length > 0 ||
          Object.keys(this.animNestedScopedOverrides).length > 0;
        if (hasScoped || hasNestedAnim) {
          if (hasScoped) {
            const withScoped = this.session.setScopedParams(
              this.animScopedOverrides
            );
            if (withScoped) {
              update = withScoped;
            } else {
              // Older WASM: store overrides then evaluate when available.
              this.session.replaceScopedParams(this.animScopedOverrides);
              const reeval = this.session.evaluate();
              if (reeval) {
                update = reeval;
              } else {
                console.warn(
                  "[svg3dx-viewer] group-scoped animation needs WASM setScopedParams/evaluate; overrides ignored"
                );
              }
            }
          } else {
            const reeval = this.session.evaluate();
            if (reeval) {
              update = reeval;
            } else {
              // Fall back: re-push root params to force evaluate_internal.
              update = this.session.setParams(this.evalParams());
            }
          }
        }
        this.lastResult = update.result;
        if (update.result.warnings.length) {
          this.onWarnings?.(update.result.warnings);
        }
        if (hasScoped) {
          await this.viewer.fromResult(
            update.result,
            this.mode,
            this.svgText,
            this.documentBaseUrl,
            this.documentAssetUrls
          );
        } else {
          await this.viewer.finishProgressiveBind(
            update.result,
            this.svgText,
            this.documentBaseUrl,
            this.documentAssetUrls,
            this.mode
          );
        }
        if (wantFit) {
          this.trackProgressiveCamera({
            force: true,
            animate: true,
            durationMs: 280,
          });
        }
        if (showProgress) this.setLoadProgress(0.95, "assets");
      });
      this.fromResultQueue = bind.catch(() => {});
      await bind;
      if (gen !== this.reloadGeneration) {
        this.setLoadProgress(null);
        return this.lastResult ?? emptyEvaluationResult();
      }
      const result = this.lastResult ?? emptyEvaluationResult();
      return this.finalizeReload(result, gen, { ...options, soft, showProgress });
    } catch (err) {
      this.disposeSession();
      this.setLoadProgress(null);
      throw err;
    }
  }

  /**
   * Install animation descriptors from eval result and (re)bind transform targets.
   * @param resetClock when true (document load), restart t=0 and auto-play.
   */
  private syncAnimationsAfterBind(
    result: EvaluationResult,
    resetClock: boolean
  ): void {
    const tracks = collectClockTracks(result);
    // Soft binds already evaluated with these overrides — compare after sample.
    const prevOverrides = this.animParamOverrides;
    const prevScoped = this.animScopedOverrides;
    const prevNested = this.animNestedParamOverrides;
    const prevNestedScoped = this.animNestedScopedOverrides;
    if (resetClock) {
      this.animation.resetTracks(tracks);
      this.animParamOverrides = {};
      this.animScopedOverrides = {};
      this.animNestedParamOverrides = {};
      this.animNestedScopedOverrides = {};
      // Hard load must restore demand-render when the new doc has no SMIL.
      // Leaving continuousRender stuck true after an animated→static switch
      // keeps RAF + paint running while idle (browse GPU leak).
      this.animUserPaused = false;
      this.animation.setPlaying(true);
      this.gltfClips.setPlaying(true);
      this.syncAnimContinuousRender();
    } else if (!this.animation.hasAnimations && tracks.length) {
      // First time we see animations without a prior reset (e.g. hot path).
      this.animation.resetTracks(tracks);
      this.animation.setPlaying(!this.animUserPaused);
      this.syncAnimContinuousRender();
    } else {
      // Keep clock and pause; refresh ids / timing from the latest eval.
      this.animation.replaceTracks(tracks);
      this.animation.setPlaying(!this.animUserPaused);
      this.gltfClips.setPlaying(!this.animUserPaused);
      this.syncAnimContinuousRender();
    }
    this.syncGltfChrome();
    this.animation.bindTransforms(this.viewer.root);
    // Re-apply samples after bind (paused scrub / soft applySvg must not
    // leave transforms at static eval matrices).
    if (this.animation.hasAnimations) {
      const frame = this.animation.sampleAtDocTime();
      this.animParamOverrides = frame.paramOverrides;
      this.animScopedOverrides = frame.scopedOverrides;
      this.animNestedParamOverrides = frame.nestedParamOverrides;
      this.animNestedScopedOverrides = frame.nestedScopedOverrides;
      this.syncLiveParamDisplay();
      if (resetClock) {
        // Fresh load: scene was built from DOM defaults — re-eval when any
        // param/scoped sample is active at t=0.
        if (
          frame.paramsChanged &&
          (Object.keys(frame.paramOverrides).length > 0 ||
            Object.keys(frame.scopedOverrides).length > 0 ||
            Object.keys(frame.nestedParamOverrides).length > 0 ||
            Object.keys(frame.nestedScopedOverrides).length > 0)
        ) {
          this.queueAnimReload();
        }
      } else if (
        // Soft: session already used prevOverrides; only reload if samples moved.
        this.shouldReloadForAnimParams(prevOverrides, frame.paramOverrides) ||
        JSON.stringify(prevScoped) !== JSON.stringify(frame.scopedOverrides) ||
        JSON.stringify(prevNested) !==
          JSON.stringify(frame.nestedParamOverrides) ||
        JSON.stringify(prevNestedScoped) !==
          JSON.stringify(frame.nestedScopedOverrides)
      ) {
        this.queueAnimReload();
      }
    }
  }

  /**
   * Prefer WASM `declaredParams()` (matches core whitelist) over the regex
   * seed collected at load time. Keeps ParamsBar / pruneOverrides aligned.
   */
  private refreshSeedFromSession(): void {
    if (!this.session || this.plainSvg || !this.svgText) return;
    const declared = this.session.declaredParams();
    if (!declared.length) return;
    const seeded = seedParamsFromDeclared(declared, this.svgText);
    this.seedParams = seeded;
    this.params = pruneOverridesToSeed(this.params, this.seedParams);
  }

  /** Root-scope `s3dx:animate` attribute names (bare, no `--`). */
  private rootAnimatedParamNames(): Set<string> {
    const out = new Set<string>();
    const anims = (this.lastResult?.animations ?? []) as AnimationDesc[];
    for (const a of anims) {
      if (a.kind !== "param" || !a.root_scope) continue;
      out.add(a.attribute_name.replace(/^--+/, ""));
    }
    return out;
  }

  private paramRowState(): Record<string, ParamRowState> {
    const animated = this.rootAnimatedParamNames();
    const state: Record<string, ParamRowState> = {};
    for (const name of new Set([
      ...Object.keys(this.seedParams),
      ...Object.keys(this.params),
      ...animated,
    ])) {
      state[name] = {
        animated: animated.has(name),
        pinned: Object.prototype.hasOwnProperty.call(this.params, name),
        playing: this.animation.isPlaying,
      };
    }
    return state;
  }

  /** seed ∪ explicit pins — safe to emit from ParamsBar without pinning live samples. */
  private committedParamDisplay(): ParamMap {
    return { ...this.seedParams, ...this.params };
  }

  /**
   * Live chrome values: committed pins, plus animation samples for unpinned
   * animated keys (§2.3 / §2.5).
   */
  private effectiveParamDisplay(): ParamMap {
    const animated = this.rootAnimatedParamNames();
    const live: ParamMap = { ...this.committedParamDisplay() };
    for (const [k, v] of Object.entries(this.animParamOverrides)) {
      if (
        animated.has(k) &&
        !Object.prototype.hasOwnProperty.call(this.params, k)
      ) {
        live[k] = v;
      }
    }
    return live;
  }

  private syncLiveParamDisplay(): void {
    this.paramsBar?.updateLiveValues(
      this.effectiveParamDisplay(),
      this.paramRowState()
    );
  }

  private syncParamsUi(result: EvaluationResult | null): void {
    const committed = this.committedParamDisplay();
    const live = this.effectiveParamDisplay();
    const descs = listParams(committed, result);
    this.paramPanel?.setParams(committed, descs);
    this.paramsBar?.setParams(committed, descs, this.paramRowState(), live);
  }

  private syncModelBar(result: EvaluationResult | null): void {
    if (!this.modelBar) return;
    if (this.plainSvg || this.standaloneGltf) {
      this.modelBar.setModels([], null);
      return;
    }
    const models = result?.models ?? [];
    const active =
      this.model ??
      result?.active_model ??
      models.find((m) => m.active)?.id ??
      models[0]?.id ??
      null;
    this.modelBar.setModels(models, active);
  }

  private syncChromeForDocument(result: EvaluationResult | null): void {
    const hideDocChrome = this.plainSvg || this.standaloneGltf;
    this.displayModeBar?.setVisible(this.plainSvg);
    this.settingsBar?.setShowDisplayModes(this.plainSvg);
    this.paramsBar?.setDocumentAllowed(!hideDocChrome);
    this.syncGltfChrome();
    if (hideDocChrome) {
      this.syncModelBar(result);
      this.paramPanel?.setParams({}, []);
      this.annotationBar?.setPresence(false, false);
      return;
    }
    this.syncParamsUi(result);
    this.syncModelBar(result);
    this.syncAnnotationChrome(result);
  }

  private syncAnnotationChrome(result: EvaluationResult | null): void {
    const hasLabels = !!result && evaluationHasAnnotation(result, "label");
    const hasDims = !!result && evaluationHasAnnotation(result, "dimension");
    this.annotationBar?.setPresence(hasLabels, hasDims);
    applyAnnotationVisibility(
      this.viewer.root,
      this.labelsVisible,
      this.dimensionsVisible
    );
  }

  /** Browser-native SVG pane for plain documents (内核 mode). */
  private syncKernelHost(): void {
    this.kernelHost.replaceChildren();
    if (!this.plainSvg || !this.svgText.trim()) return;
    if (typeof DOMParser === "undefined") return;
    const parsed = new DOMParser().parseFromString(this.svgText, "image/svg+xml");
    if (parsed.querySelector("parsererror")) {
      const pre = document.createElement("pre");
      pre.textContent = this.svgText;
      pre.style.cssText =
        "margin:0;padding:12px;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap;";
      this.kernelHost.appendChild(pre);
      return;
    }
    const root = parsed.documentElement;
    if (!root || root.localName.toLowerCase() !== "svg") return;
    const svg = document.importNode(root, true) as unknown as SVGSVGElement;
    if (!svg.getAttribute("xmlns")) {
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    }
    this.kernelHost.appendChild(svg);
  }

  private applyDisplayLayout(): void {
    if (!this.plainSvg || this.standaloneGltf) {
      this.kernelHost.style.display = "none";
      this.canvasWrap.style.display = "block";
      this.canvasWrap.style.flex = "1 1 0";
      this.scheduleResize();
      return;
    }
    const showKernel = this.displayModes.kernel;
    const showSvg3dx = this.displayModes.svg3dx;
    this.kernelHost.style.display = showKernel ? "flex" : "none";
    this.kernelHost.style.flex = showKernel ? "1 1 0" : "0 0 0";
    this.canvasWrap.style.display = showSvg3dx ? "block" : "none";
    this.canvasWrap.style.flex = showSvg3dx ? "1 1 0" : "0 0 0";
    this.scheduleResize();
  }

  /** Plain SVG uses ViewHelper +Z; otherwise default CAD iso. */
  private fitCameraOptions(): { eyeOffset?: THREE.Vector3 } {
    return this.plainSvg ? { eyeOffset: TOP_EYE_OFFSET } : {};
  }

  /**
   * Coalesce ResizeObserver bursts (panel drag) to one apply per frame.
   * setSize clears the drawing buffer — paint immediately after to avoid a black flash.
   */
  private scheduleResize(): void {
    if (this.resizeRaf) return;
    this.resizeRaf = requestAnimationFrame(() => {
      this.resizeRaf = 0;
      this.resize();
    });
  }

  private resize(): void {
    const w = this.canvasWrap.clientWidth || 1;
    const h = this.canvasWrap.clientHeight || 1;
    const prev = this.lastCssSize;
    const sizeUnchanged = w === prev.w && h === prev.h;
    const gainedLayout =
      (prev.w < 2 || prev.h < 2) && w >= 2 && h >= 2;
    if (sizeUnchanged) {
      if (this.pendingFit && w >= 32 && h >= 32) {
        this.pendingFit = false;
        this.viewer.fitCamera(
          this.camera,
          this.controls,
          this.fitCameraOptions()
        );
        this.renderNow();
      }
      return;
    }
    const prevAspect = prev.w > 0 && prev.h > 0 ? prev.w / prev.h : 0;
    const nextAspect = w / h;
    const aspectDelta =
      prevAspect > 0 ? Math.abs(nextAspect - prevAspect) / prevAspect : 1;
    this.lastCssSize = { w, h };
    const pr = this.renderer.getPixelRatio();
    this.camera.aspect = nextAspect;
    this.camera.updateProjectionMatrix();
    // false: CSS already 100%; only update drawing buffer.
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    const shouldRefit =
      (this.pendingFit && w >= 32 && h >= 32) ||
      (this.autoFit && w >= 32 && h >= 32 && aspectDelta > 0.08) ||
      (gainedLayout && this.autoFit && w >= 32 && h >= 32);
    if (shouldRefit) {
      this.pendingFit = false;
      this.viewer.fitCamera(
        this.camera,
        this.controls,
        this.fitCameraOptions()
      );
    }
    // Buffer/targets were reallocated and cleared; redraw before the browser paints.
    this.renderNow();
  }

  /**
   * Draw the current frame immediately.
   * Hosts that read the canvas (preview snapshots) must call this in the
   * same turn as `toDataURL` — the WebGL buffer is not preserved.
   */
  renderNow(): void {
    this.refreshCssPresented();
    this.paint();
  }

  setHtmlPlatesVisible(visible: boolean): void {
    this.htmlPlatesVisible = visible;
    this.annotationOverlay?.setHtmlPlatesVisible(visible);
  }

  /**
   * Snapshot of the current view, including in-model annotation glyphs.
   * HTML plates are omitted.
   */
  captureFrame(type = "image/png", quality?: number): string | null {
    const prevPlates = this.htmlPlatesVisible;
    const prevHideHelper = this.printHideViewHelper;
    this.printHideViewHelper = true;
    this.setHtmlPlatesVisible(false);
    try {
      this.renderNow();
      const src = this.renderer.domElement;
      return src.toDataURL(type, quality);
    } finally {
      this.printHideViewHelper = prevHideHelper;
      this.setHtmlPlatesVisible(prevPlates);
      this.invalidate();
    }
  }

  /**
   * Paper SVG of the current view: scene raster with in-model annotation
   * glyphs. Does not write a camera into the recipe.
   */
  exportPaperSvg(): string | null {
    const overlay = this.annotationOverlay;
    if (!overlay) return null;
    const prevPlates = this.htmlPlatesVisible;
    const prevHideHelper = this.printHideViewHelper;
    this.printHideViewHelper = true;
    this.setHtmlPlatesVisible(false);
    let href: string | null = null;
    try {
      this.renderNow();
      try {
        href = this.renderer.domElement.toDataURL("image/png");
      } catch {
        href = null;
      }
    } finally {
      this.printHideViewHelper = prevHideHelper;
      this.setHtmlPlatesVisible(prevPlates);
      this.renderNow();
    }
    return overlay.paperSvg(href);
  }

  /**
   * Draw using the current `cssPresented` flag (caller must have refreshed it
   * this turn via `refreshCssPresented` / `renderNow` / tick).
   */
  private paint(): void {
    // CSS-hidden hosts: skip (buffer would be discarded) and paint on reveal.
    if (!this.cssPresented) {
      this.pendingRevealPaint = true;
      this.scheduleRevealWatch();
      return;
    }
    this.pendingRevealPaint = false;
    // Ensure full-canvas viewport after ViewHelper (or any pass) may have changed it.
    const el = this.renderer.domElement;
    this.renderer.setViewport(0, 0, el.clientWidth || 1, el.clientHeight || 1);
    this.renderer.setScissorTest(false);
    // Always EffectComposer → OverlayScenesPass → OutputPass. Direct canvas
    // draws blend transparent materials in sRGB (look darker); composer RTs
    // blend in linear then convert. AA off still uses this path with
    // samples:0 so opacity matches 2x/4x/8x.
    this.overlayPass.scenes = this.overlayScenes;
    this.overlayPass.viewHelper =
      this.viewHelperVisible && !this.printHideViewHelper
        ? this.viewHelper
        : null;
    if (this.filmGrainPass.enabled) {
      this.filmGrainPass.uniforms["time"].value =
        (performance.now() % 100000) * 0.001;
    }
    this.composer.render();
    const plateW = el.clientWidth || 1;
    const plateH = el.clientHeight || 1;
    this.annotationOverlay?.sync(
      this.scene,
      this.camera,
      plateW,
      plateH,
      this.getParams()
    );
  }

  /**
   * Scale PlaneHelper + AxesHelper to a fixed fraction of the viewport
   * (shorter screen side), at the current camera↔helper distance.
   */
  private syncWorldHelpersSize(): void {
    if (!this.planeHelperVisible && !this.axesHelperVisible) return;
    if (!this.planeHelper && !this.axesHelper) return;
    this.syncHelperFrame();
    const planeSize = this.screenHelperPlaneSize();
    if (!Number.isFinite(planeSize) || planeSize <= 0) return;
    if (this.planeHelper) {
      this.planeHelper.scale.setScalar(planeSize / PLANE_UNIT);
      if (this.planeHelperVisible) this.planeHelper.syncScaleBar(planeSize);
    }
    if (this.axesHelper) {
      const axesLen = (planeSize / 2) * AXES_OVER_PLANE_HALF;
      this.axesHelper.scale.setScalar(axesLen / AXES_UNIT);
    }
  }

  /** Copy the active frame onto axes + plane. Null frame stays at the world origin. */
  private syncHelperFrame(): void {
    const src = this.helperFrame;
    if (!src) {
      this.helperAnchor.set(0, 0, 0);
      this.axesHelper?.position.set(0, 0, 0);
      this.axesHelper?.quaternion.identity();
      this.planeHelper?.position.set(0, 0, 0);
      this.planeHelper?.quaternion.identity();
      return;
    }
    src.updateWorldMatrix(true, false);
    src.matrixWorld.decompose(this.helperPos, this.helperQuat, this.helperScale);
    this.helperAnchor.copy(this.helperPos);
    if (this.axesHelper) {
      this.axesHelper.position.copy(this.helperPos);
      this.axesHelper.quaternion.copy(this.helperQuat);
    }
    if (this.planeHelper) {
      this.planeHelper.position.copy(this.helperPos);
      this.planeHelper.quaternion.copy(this.helperQuat);
    }
  }

  /** World-unit plane edge length ≈ `PLANE_SCREEN_FRACTION` of the shorter view side. */
  private screenHelperPlaneSize(): number {
    const dist = Math.max(
      this.camera.position.distanceTo(this.helperAnchor),
      1e-4
    );
    if (!Number.isFinite(dist)) return PLANE_UNIT;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const viewH = 2 * dist * Math.tan(vFov * 0.5);
    const viewW = viewH * Math.max(this.camera.aspect, 1e-4);
    const shorter = Math.min(viewW, viewH);
    const size = Math.max(shorter * PLANE_SCREEN_FRACTION, 1e-3);
    return Number.isFinite(size) ? size : PLANE_UNIT;
  }

  private clearWalkHoldTimer(): void {
    if (this.walkHoldTimer == null) return;
    clearTimeout(this.walkHoldTimer);
    this.walkHoldTimer = null;
  }

  /**
   * Hold RMB → WASD first-person walk (Z_DBWeb model browser).
   * With `firstPersonWalkHoldMs`, short RMB click / double-click never enter walk.
   */
  private bindFirstPersonWalk(): void {
    this.walkHints = new WalkHintsOverlay(this.canvasWrap, this.locale);
    this.firstPerson = createBrowseFirstPerson({
      getCamera: () => this.camera,
      getEyeFloorZ: () => this.helperAnchor.z + 1.7,
      // Locked in enterFirstPerson from orbit/content size (not live reach).
      getMoveScale: () => this.walkMoveScale,
      onInvalidate: () => this.invalidate(),
      onStateChange: (state) => this.walkHints?.setWalkState(state),
    });
    this.walkHints.setWalkState(this.firstPerson.state);

    this.onWalkPointerDown = (event: PointerEvent) => {
      if (event.button !== 2) return;
      event.preventDefault();
      this.clearWalkHoldTimer();
      if (this.walkHoldMs <= 0) {
        this.enterFirstPerson();
        return;
      }
      this.walkHoldTimer = setTimeout(() => {
        this.walkHoldTimer = null;
        this.enterFirstPerson();
      }, this.walkHoldMs);
    };
    this.onWalkPointerUp = (event: PointerEvent) => {
      if (event.button !== 2) return;
      // Released before hold elapsed → never entered walk (host keeps click/dblclick).
      if (this.walkHoldTimer != null) {
        this.clearWalkHoldTimer();
        return;
      }
      this.exitFirstPerson();
    };
    this.onWalkPointerMove = (event: PointerEvent) => {
      if (!this.firstPerson?.active) return;
      this.firstPerson.look(event.movementX || 0, event.movementY || 0);
    };
    this.onPointerLockChange = () => {
      const canvas = this.renderer.domElement;
      const locked = document.pointerLockElement === canvas;
      if (locked) {
        this.pointerLockHeld = true;
        return;
      }
      if (this.pointerLockHeld && this.firstPerson?.active) {
        this.pointerLockHeld = false;
        this.exitFirstPerson();
        return;
      }
      this.pointerLockHeld = false;
    };
    this.onWalkKeyDown = (event: KeyboardEvent) => {
      this.firstPerson?.onKeyDown(event);
    };
    this.onWalkKeyUp = (event: KeyboardEvent) => {
      this.firstPerson?.onKeyUp(event);
    };

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", this.onWalkPointerDown);
    window.addEventListener("pointerup", this.onWalkPointerUp);
    document.addEventListener("pointermove", this.onWalkPointerMove);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    window.addEventListener("keydown", this.onWalkKeyDown);
    window.addEventListener("keyup", this.onWalkKeyUp);
  }

  private lockFirstPersonPointer(): void {
    const canvas = this.renderer.domElement;
    if (!canvas.requestPointerLock) return;
    const req = (
      canvas as HTMLElement & {
        requestPointerLock: (opts?: { unadjustedMovement?: boolean }) =>
          | Promise<void>
          | void;
      }
    ).requestPointerLock({ unadjustedMovement: true });
    if (req && typeof (req as Promise<void>).catch === "function") {
      (req as Promise<void>).catch(() => {
        canvas.requestPointerLock();
      });
    }
  }

  private unlockFirstPersonPointer(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private enterFirstPerson(): void {
    if (!this.firstPerson || this.firstPerson.active) return;
    if (this.camTween || (this.viewHelperVisible && this.viewHelper.animating)) {
      return;
    }
    this.orbitTargetBeforeWalk = this.controls.target.clone();
    const reach = this.camera.position.distanceTo(this.controls.target);
    this.walkMoveScale = Math.max(
      reach * 0.55,
      this.progressiveCamRadius * 0.65,
      12
    );
    (this.controls as unknown as { enabled: boolean }).enabled = false;
    this.wheelDolly.reset();
    this.camTween = null;
    this.autoFit = false;
    this.pendingFit = false;
    this.progressiveCamTrack = false;
    this.firstPerson.enter();
    this.walkHints?.setVisible(this.operationHintsVisible);
    this.lockFirstPersonPointer();
    this.invalidate();
  }

  private exitFirstPerson(): void {
    if (!this.firstPerson?.active) return;
    this.firstPerson.exit();
    this.walkHints?.setVisible(false);
    this.unlockFirstPersonPointer();
    if (this.orbitTargetBeforeWalk) {
      this.controls.target.copy(this.orbitTargetBeforeWalk);
      this.orbitTargetBeforeWalk = null;
    } else {
      this.camera.getWorldDirection(this.walkViewDir);
      this.controls.target
        .copy(this.camera.position)
        .addScaledVector(this.walkViewDir, 8);
    }
    (this.controls as unknown as { enabled: boolean }).enabled = true;
    this.controls.update();
    this.invalidate();
  }

  dispose(): void {
    this.clearWalkHoldTimer();
    this.exitFirstPerson();
    this.firstPerson?.dispose();
    this.firstPerson = null;
    this.walkHints?.dispose();
    this.walkHints = null;
    this.animation.clear();
    this.gltfClips.clear();
    this.revokeGltfObjectUrls();
    disposeGltfDecoders();
    this.animParamOverrides = {};
    this.animScopedOverrides = {};
    this.animNestedParamOverrides = {};
    this.animNestedScopedOverrides = {};
    this.setContinuousRender(false);
    this.clearAnimHeartbeat();
    this.animSuspendWallMs = null;
    this.canvasIo?.disconnect();
    this.canvasIo = null;
    if (this.onDocVisibility) {
      document.removeEventListener("visibilitychange", this.onDocVisibility);
      this.onDocVisibility = null;
    }
    this.presentationMo?.disconnect();
    this.presentationMo = null;
    cancelAnimationFrame(this.raf);
    if (this.resizeRaf) {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = 0;
    }
    if (this.revealWatchRaf) {
      cancelAnimationFrame(this.revealWatchRaf);
      this.revealWatchRaf = 0;
    }
    if (this.onPointerDown) {
      this.renderer.domElement.removeEventListener(
        "pointerdown",
        this.onPointerDown
      );
    }
    if (this.onPointerUp) {
      this.renderer.domElement.removeEventListener(
        "pointerup",
        this.onPointerUp
      );
    }
    if (this.onWalkPointerDown) {
      this.renderer.domElement.removeEventListener(
        "pointerdown",
        this.onWalkPointerDown
      );
      this.onWalkPointerDown = null;
    }
    if (this.onWalkPointerUp) {
      window.removeEventListener("pointerup", this.onWalkPointerUp);
      this.onWalkPointerUp = null;
    }
    if (this.onWalkPointerMove) {
      document.removeEventListener("pointermove", this.onWalkPointerMove);
      this.onWalkPointerMove = null;
    }
    if (this.onPointerLockChange) {
      document.removeEventListener(
        "pointerlockchange",
        this.onPointerLockChange
      );
      this.onPointerLockChange = null;
    }
    if (this.onWalkKeyDown) {
      window.removeEventListener("keydown", this.onWalkKeyDown);
      this.onWalkKeyDown = null;
    }
    if (this.onWalkKeyUp) {
      window.removeEventListener("keyup", this.onWalkKeyUp);
      this.onWalkKeyUp = null;
    }
    if (this.onWheel) {
      this.renderer.domElement.removeEventListener("wheel", this.onWheel);
      this.onWheel = null;
    }
    if (this.onContextMenu) {
      this.renderer.domElement.removeEventListener(
        "contextmenu",
        this.onContextMenu
      );
      this.onContextMenu = null;
    }
    this.wheelDolly.reset();
    this.outlinePass.selectedObjects = [];
    this.outlinePass.enabled = false;
    this.viewHelper.dispose();
    if (this.axesHelper) {
      this.scene.remove(this.axesHelper);
      this.axesHelper.geometry.dispose();
      const mat = this.axesHelper.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
      this.axesHelper = null;
    }
    if (this.planeHelper) {
      this.scene.remove(this.planeHelper);
      this.planeHelper.dispose();
      this.planeHelper = null;
    }
    const ro = (this as unknown as { _ro?: ResizeObserver })._ro;
    ro?.disconnect();
    this.settingsBar?.dispose();
    this.displayModeBar?.dispose();
    if (typeof window !== "undefined") {
      window.removeEventListener("beforeprint", this.onBeforePrint);
      window.removeEventListener("afterprint", this.onAfterPrint);
    }
    this.annotationBar?.dispose();
    this.annotationOverlay?.dispose();
    this.gltfChromeBar?.dispose();
    this.paramsBar?.dispose();
    this.modelBar?.dispose();
    this.leftChrome?.remove();
    this.rightChrome?.remove();
    this.paramPanel?.dispose();
    this.scene.environment = null;
    this.envMap?.dispose();
    this.envMap = null;
    // Composer owns HalfFloat MSAA targets; free them before the renderer so
    // Browse/Edit HMR remounts do not leak GPU memory across recreations.
    for (const pass of this.composer?.passes ?? []) {
      pass.dispose?.();
    }
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.kernelHost.replaceChildren();
    // Owned root holds stage / chrome / progress — remove only this instance.
    this.root.remove();
  }
}
