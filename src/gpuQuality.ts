import type { WebGLRenderer } from "three";
import type { AntialiasLevel, AnisotropyLevel } from "./SettingsBar.js";

/** Coarse GPU performance band used for quality defaults. */
export type GpuTier = "low" | "medium" | "high";

/**
 * Settings preset; `auto` picks a tier from the active GPU.
 * `custom` means the user overrode AA / AF / pixel ratio / IBL by hand.
 */
export type QualityPreset = "auto" | "low" | "medium" | "high" | "custom";

export interface GpuQualityProfile {
  tier: GpuTier;
  antialias: AntialiasLevel;
  anisotropy: AnisotropyLevel;
  maxAnisotropy: number;
  /** UNMASKED_RENDERER_WEBGL when available, else empty. */
  renderer: string;
}

export type QualityResolved = {
  antialias: AntialiasLevel;
  anisotropy: AnisotropyLevel;
  tier: GpuTier;
  /** Cap for `renderer.setPixelRatio` (fill-rate lever on HiDPI). */
  maxPixelRatio: number;
  /** RoomEnvironment IBL — expensive per-fragment; off on low. */
  environment: boolean;
};

const PRESET_TABLE: Record<
  GpuTier,
  {
    antialias: AntialiasLevel;
    anisotropy: AnisotropyLevel;
    maxPixelRatio: number;
    environment: boolean;
  }
> = {
  // Orbit of a single mesh must stay light on iGPU / mobile: 1× buffer, no MSAA, no IBL.
  low: { antialias: 0, anisotropy: 1, maxPixelRatio: 1, environment: false },
  medium: { antialias: 4, anisotropy: 8, maxPixelRatio: 1.5, environment: true },
  high: { antialias: 8, anisotropy: 16, maxPixelRatio: 2, environment: true },
};

/** Clamp to 1|2|4|8|16 and the GPU's max anisotropy. */
export function clampAnisotropy(
  level: number,
  maxAnisotropy: number
): AnisotropyLevel {
  const allowed: AnisotropyLevel[] = [1, 2, 4, 8, 16];
  const n = allowed.includes(level as AnisotropyLevel)
    ? (level as AnisotropyLevel)
    : 1;
  if (n <= 1 || maxAnisotropy <= 1) return 1;
  let best: AnisotropyLevel = 1;
  for (const cand of allowed) {
    if (cand <= n && cand <= maxAnisotropy) best = cand;
  }
  return best;
}

function readRendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  if (!ext) return "";
  try {
    return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "");
  } catch {
    return "";
  }
}

function isMobileUa(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry/i.test(
    navigator.userAgent
  );
}

/**
 * Classify GPU from WebGL renderer string + coarse capability hints.
 * Heuristic only — vendors rename chips often; fail soft to medium.
 */
export function classifyGpuTier(
  rendererName: string,
  opts: { maxAnisotropy: number; maxTextureSize: number; mobile?: boolean }
): GpuTier {
  const name = rendererName.toLowerCase();
  const mobile = opts.mobile ?? isMobileUa();

  // Software / unknown tiny contexts.
  if (
    /swiftshader|llvmpipe|softpipe|microsoft basic render|gdi generic/.test(
      name
    )
  ) {
    return "low";
  }
  if (opts.maxTextureSize > 0 && opts.maxTextureSize < 4096) return "low";
  if (opts.maxAnisotropy > 0 && opts.maxAnisotropy < 4) return "low";

  // Explicit mobile / integrated class.
  if (
    mobile ||
    /adreno|mali|powervr|apple gpu|apple m[1-9]|intel.+uhd|intel.+iris|intel.+hd graphics|radeon graphics(?!.*rx)|vega.*(igpu|graphics)|qualcomm/.test(
      name
    )
  ) {
    // Apple discrete-class silicon still counts as capable.
    if (/apple m([2-9]|[1-9]\d).*(pro|max|ultra)/i.test(rendererName)) {
      return "high";
    }
    if (/apple m[1-9]/i.test(name)) return "medium";
    return "low";
  }

  // High-end discrete (NVIDIA / AMD).
  if (
    /rtx (30[6-9]0|3[1-9]\d{2}|40\d{2}|50\d{2})|rtx a\d|quadro rtx|rx (6[7-9]\d{2}|7\d{3}|8\d{3})|radeon pro w\d|arc a[57]\d{2}/i.test(
      rendererName
    )
  ) {
    return "high";
  }

  // Entry / older discrete → medium.
  if (
    /geforce|rtx|gtx|radeon rx|radeon pro|quadro|arc a/i.test(rendererName)
  ) {
    return "medium";
  }

  // No debug string (privacy browsers) or unrecognized chip — prefer medium.
  return "medium";
}

function profileFromGl(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  maxAnisotropyHint?: number
): GpuQualityProfile {
  const anisoExt =
    gl.getExtension("EXT_texture_filter_anisotropic") ||
    gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
  const maxAnisotropy = Math.max(
    1,
    Math.floor(
      maxAnisotropyHint ??
        (anisoExt
          ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
          : 1) ??
        1
    )
  );
  const maxTextureSize = Math.max(
    0,
    Math.floor(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0
  );
  const rendererName = readRendererName(gl);
  const tier = classifyGpuTier(rendererName, {
    maxAnisotropy,
    maxTextureSize,
    mobile: isMobileUa(),
  });
  const preset = PRESET_TABLE[tier];
  return {
    tier,
    antialias: preset.antialias,
    anisotropy: clampAnisotropy(preset.anisotropy, maxAnisotropy),
    maxAnisotropy,
    renderer: rendererName,
  };
}

/**
 * Probe GPU before creating the Three.js renderer so power preference and
 * quality presets can match the tier (canvas MSAA stays off; scene AA is
 * composer RT samples chosen after this probe).
 */
export function probeGpuQuality(): GpuQualityProfile {
  if (typeof document === "undefined") {
    return {
      tier: "medium",
      antialias: 4,
      anisotropy: 8,
      maxAnisotropy: 16,
      renderer: "",
    };
  }
  const canvas = document.createElement("canvas");
  const gl = (canvas.getContext("webgl2", { antialias: false }) ||
    canvas.getContext("webgl", { antialias: false })) as
    | WebGLRenderingContext
    | WebGL2RenderingContext
    | null;
  if (!gl) {
    return {
      tier: "low",
      antialias: 0,
      anisotropy: 1,
      maxAnisotropy: 1,
      renderer: "",
    };
  }
  const profile = profileFromGl(gl);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return profile;
}

/** Probe an existing Three.js renderer for a quality profile. */
export function detectGpuQuality(renderer: WebGLRenderer): GpuQualityProfile {
  const gl = renderer.getContext() as WebGLRenderingContext | WebGL2RenderingContext;
  return profileFromGl(
    gl,
    renderer.capabilities.getMaxAnisotropy()
  );
}

/** Resolve a named preset into concrete draw settings. `custom` is not resolved. */
export function resolveQualityPreset(
  preset: Exclude<QualityPreset, "custom">,
  profile: GpuQualityProfile
): QualityResolved {
  const tier: GpuTier =
    preset === "auto" ? profile.tier : (preset as GpuTier);
  const base = PRESET_TABLE[tier];
  return {
    tier,
    antialias: base.antialias,
    anisotropy: clampAnisotropy(base.anisotropy, profile.maxAnisotropy),
    maxPixelRatio: base.maxPixelRatio,
    environment: base.environment,
  };
}

/**
 * Fallback pixel-ratio when `quality: "custom"` is set at construct time
 * without an explicit `pixelRatio`. Runtime custom edits use the PR control.
 */
export function maxPixelRatioForAntialias(antialias: AntialiasLevel): number {
  if (antialias <= 0) return 1;
  if (antialias <= 2) return 1.25;
  if (antialias <= 4) return 1.5;
  return 2;
}
