export type {
  ChangeFields,
  EvalBatch,
  EvalPhase,
  EvaluationResult,
  GeometryInstruction,
  MaterialDesc,
  TextureDesc,
  ModelDesc,
  NodeChange,
  NodeChangeKind,
  UpdateResult,
  Value,
} from "./types.js";
export {
  BUILTIN_MATERIALS,
  DEFAULT_FILL,
  SVG3DX_APPEARANCE,
  composeColor,
  materialLibraryFromResult,
  resolveAppearance,
  resolveMaterialDesc,
  toThreeMaterial,
  applyAppearanceMaps,
  rebindAppearanceMaps,
} from "./materials.js";
export type { MaterialLibrary, ResolvedAppearance } from "./materials.js";
export {
  CREASE_EDGE_DEGREES,
  applyModelDisplayMode,
  creaseEdgesGeometry,
} from "./creaseEdges.js";
export {
  TextureRuntime,
  textureLibraryFromResult,
  withTextureLookup,
} from "./textures.js";
export type { ParamMap, ParseSvgOptions } from "./wasm.js";
export type { ParamDesc } from "./params.js";
export type { CreateViewerOptions, LoadPhase } from "./createViewer.js";
export type { Svg3dxPickData } from "./pick.js";
export type { DisplayModeState } from "./DisplayModeBar.js";
export {
  normalizePixelRatioLevel,
} from "./SettingsBar.js";
export type {
  AntialiasLevel,
  AnisotropyLevel,
  PixelRatioLevel,
  QualityPreset,
  ViewerUiState,
} from "./SettingsBar.js";
export {
  VIEWER_UI_STORAGE_KEY,
  loadPersistedViewerUi,
  persistedViewerUiFromState,
  savePersistedViewerUi,
} from "./viewerUiPersistence.js";
export type { PersistedViewerUi } from "./viewerUiPersistence.js";
export {
  classifyGpuTier,
  clampAnisotropy,
  detectGpuQuality,
  maxPixelRatioForAntialias,
  probeGpuQuality,
  resolveQualityPreset,
} from "./gpuQuality.js";
export type {
  GpuTier,
  GpuQualityProfile,
  QualityResolved,
} from "./gpuQuality.js";
export type { FitCameraOptions, FitPose, SceneBuildHooks } from "./scene.js";
export type { ViewerLocale, ChromeStrings } from "./chromeLocale.js";

export {
  initWasm,
  parseSvg,
  DocumentEvalSession,
  optimizeXml,
  serializeXml,
  openSvg3dxz,
  openDocumentBytes,
  createSvg3dxzPackage,
} from "./wasm.js";
export type {
  OptimizeXmlResult,
  OpenedSvg3dxPackage,
} from "./wasm.js";
export {
  extractStyleParams,
  externalOverridesFromDisplay,
  listParams,
  paramValuesEqual,
  pruneOverridesToSeed,
  seedParamsFromDeclared,
} from "./params.js";
export type { DeclaredParam } from "./params.js";
export { ParamPanel } from "./ParamPanel.js";
export { ModelBar } from "./ModelBar.js";
export { ParamsBar } from "./ParamsBar.js";
export { DisplayModeBar } from "./DisplayModeBar.js";
export { SettingsBar } from "./SettingsBar.js";
export {
  ensureChromeStyles,
  VIEWER_ROOT_CLASS,
} from "./chromeStyles.js";
export { isCssPresented } from "./cssPresentation.js";
export {
  chromeStrings,
  detectViewerLocale,
} from "./chromeLocale.js";
export { Svg3dxViewer } from "./scene.js";
export { buildThreeObject } from "./primitive.js";
export {
  SVG3DX_CONSTRUCT_LIVE,
  isConstructLiveKind,
  patchConstructSectionTransform,
  buildConstructSolidParts,
  refreshConstructSectionTransform,
} from "./liveConstruct.js";
export type { ConstructLiveData, ConstructSolidParts } from "./liveConstruct.js";
export {
  GLTF_Y_UP_TO_Z_UP,
  SVG3DX_GLTF_PENDING,
  SVG3DX_GLTF_INSTANCE,
  resolveGltfUrl,
  coerceAbsoluteBaseUrl,
  relativeHrefEscapesDocumentDir,
  normalizeDocumentRelativeHref,
  hydrateGltfPlaceholders,
  clearGltfCache,
  loadGltfAsset,
  collectGltfClipNames,
  applyGltfDisplayMode,
  SVG3DX_GLTF_CLIP,
  SVG3DX_GLTF_CLIP_NAMES,
} from "./gltf.js";
export type {
  GltfAssetUrlMap,
  GltfHydrateHooks,
  GltfLoadedAsset,
  GltfClipTrack,
} from "./gltf.js";
export { resolveActiveModel } from "./model.js";
export { createViewer, EmbedViewer } from "./createViewer.js";
export { browseFitClipPlanes } from "./browseOrbit.js";
export type {
  AnimationDesc,
  AnimationTiming,
  AnimateTransformType,
} from "./animation/types.js";
export {
  AnimationRuntime,
  findObjectsByGroupId,
  findObjectsByXmlId,
} from "./animation/runtime.js";
export {
  animationProgress,
  applyEase,
  approachWeight,
  calcModeWeight,
  parseDurationSecs,
  parseRepeat,
  sampleAnimateTransformMatrix,
  sampleScalar,
} from "./animation/sample.js";
export { PlaneHelper } from "./PlaneHelper.js";
export type { PlaneHelperOptions } from "./PlaneHelper.js";
export {
  sectionFrame,
  parseSectionShapes2D,
  parseSectionProfiles2D,
  sectionToOpenCurves3D,
  sectionToProfiles3D,
  sectionToRevolveOpenCurves3D,
  parseSvgPath2D,
  parseSvgPathSubpaths2D,
  REVOLVE_DEFAULT_SECTION_XF,
} from "./section.js";
export {
  classifyProfiles2D,
  parseFillRule,
} from "./profile.js";
export type { FillRule, Profile2D as ClassifiedProfile2D } from "./profile.js";
export { pathToPoints } from "./curves.js";
export { pointsFromValue, flattenNumbers } from "./valuePoints.js";
export { buildSvg2dObjects, getDefaultSvg2dFont } from "./svg2d.js";
export {
  DEFAULT_FONT_FAMILY,
  ensureDefaultFont,
  layoutTextProfiles,
  syncDocumentFonts,
  takeFontWarnings,
  textFontsReady,
} from "./fontOutlines.js";
export type { TextLayout } from "./fontOutlines.js";
export {
  isSvg3dxDocument,
  emptyEvaluationResult,
} from "./documentKind.js";
export {
  WORLD_UP,
  DEFAULT_VIEW_DIR,
  DEFAULT_EYE_OFFSET,
  TOP_EYE_OFFSET,
  applyWorldUp,
} from "./coords.js";
export {
  getPickData,
  matchesHighlight,
  pickPathFromObject,
  setPickData,
} from "./pick.js";
export { SelectionHighlight } from "./highlight.js";
export {
  SVG3DX_ANNOTATION_PICK,
  SVG3DX_ANNOTATION_DRAG,
  SVG3DX_ANNOTATION_VALUE,
} from "./annotations.js";
export type {
  AnnotationPickDetail,
  AnnotationDragDetail,
  AnnotationValueDetail,
} from "./annotations.js";
export {
  annotationCaption,
  collectAnnotationInk,
  buildAnnotationPaperSvg,
} from "./annotationInk.js";
export type { AnnotationInkItem, AnnotationInkMode } from "./annotationInk.js";
export {
  dimensionDriveParam,
  parseDimensionMeasure,
  splitDimensionCaption,
  scaledParamValue,
  formatParamNumber,
  currentParamNumber,
} from "./dimensionParam.js";
export type { DimensionCaptionParts } from "./dimensionParam.js";
