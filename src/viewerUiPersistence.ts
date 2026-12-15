import {
  normalizePixelRatioLevel,
  type AntialiasLevel,
  type AnisotropyLevel,
  type PixelRatioLevel,
  type QualityPreset,
  type ViewerUiState,
} from "./SettingsBar.js";

/** localStorage key shared by Browse / Edit (and other hosts using createViewer). */
export const VIEWER_UI_STORAGE_KEY = "svg3dx.viewer.uiState";

/**
 * Quality knobs that should survive remounting the viewer (e.g. Browse → Edit).
 * Overlay chrome (model/params bars) stays host-owned.
 */
export type PersistedViewerUi = {
  quality: QualityPreset;
  antialias: AntialiasLevel;
  anisotropy: AnisotropyLevel;
  environment: boolean;
  pixelRatio: PixelRatioLevel;
};

const QUALITY: QualityPreset[] = ["auto", "low", "medium", "high", "custom"];
const AA: AntialiasLevel[] = [0, 2, 4, 8];
const AF: AnisotropyLevel[] = [1, 2, 4, 8, 16];

function isQuality(v: unknown): v is QualityPreset {
  return typeof v === "string" && QUALITY.includes(v as QualityPreset);
}

function isAa(v: unknown): v is AntialiasLevel {
  return typeof v === "number" && AA.includes(v as AntialiasLevel);
}

function isAf(v: unknown): v is AnisotropyLevel {
  return typeof v === "number" && AF.includes(v as AnisotropyLevel);
}

/** Pick a persistable quality snapshot from live UI state. */
export function persistedViewerUiFromState(
  state: Pick<
    ViewerUiState,
    "quality" | "antialias" | "anisotropy" | "environment" | "pixelRatio"
  >
): PersistedViewerUi {
  return {
    quality: isQuality(state.quality) ? state.quality : "auto",
    antialias: isAa(state.antialias) ? state.antialias : 0,
    anisotropy: isAf(state.anisotropy) ? state.anisotropy : 1,
    environment: !!state.environment,
    pixelRatio: normalizePixelRatioLevel(Number(state.pixelRatio)),
  };
}

/** Read last saved quality settings (null when missing / invalid / unavailable). */
export function loadPersistedViewerUi(
  storage: Pick<Storage, "getItem"> | null = defaultStorage()
): PersistedViewerUi | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(VIEWER_UI_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedViewerUi>;
    if (!isQuality(parsed.quality)) return null;
    if (!isAa(parsed.antialias) || !isAf(parsed.anisotropy)) return null;
    if (typeof parsed.environment !== "boolean") return null;
    const pixelRatio = normalizePixelRatioLevel(Number(parsed.pixelRatio));
    return {
      quality: parsed.quality,
      antialias: parsed.antialias,
      anisotropy: parsed.anisotropy,
      environment: parsed.environment,
      pixelRatio,
    };
  } catch {
    return null;
  }
}

/** Persist quality settings for the next viewer instance. */
export function savePersistedViewerUi(
  state: PersistedViewerUi,
  storage: Pick<Storage, "setItem"> | null = defaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(
      VIEWER_UI_STORAGE_KEY,
      JSON.stringify(persistedViewerUiFromState(state))
    );
  } catch {
    // Quota / private mode — ignore.
  }
}

function defaultStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}
