import * as THREE from "three";
import type { MaterialDesc, Value } from "./types.js";
import { activeTextures } from "./textures.js";

/** Resolved metallic-roughness / physical appearance (after fill × material.color). */
export interface ResolvedAppearance {
  color: [number, number, number, number];
  metalness: number;
  roughness: number;
  emissive: [number, number, number];
  emissiveIntensity: number;
  ior: number;
  transmission: number;
  thickness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  occlusion: number;
  normalScale: [number, number];
  colorMapId?: string;
  metalnessMapId?: string;
  roughnessMapId?: string;
  emissiveMapId?: string;
  normalMapId?: string;
  occlusionMapId?: string;
  ormMapId?: string;
  /** Built-in keyword or document id (for diagnostics). */
  materialId: string;
}

const DEFAULT_PBR = {
  emissive: [0, 0, 0] as [number, number, number],
  emissiveIntensity: 1,
  ior: 1.5,
  transmission: 0,
  thickness: 0,
  clearcoat: 0,
  clearcoatRoughness: 0,
  occlusion: 1,
  normalScale: [1, 1] as [number, number],
};

export type MaterialLibrary = Map<string, MaterialDesc>;

/** Spec §8.5 built-in presets. `default` is a neutral multiplier. */
export const BUILTIN_MATERIALS: Record<
  string,
  Omit<MaterialDesc, "id">
> = {
  // metalness 0 so neutral white stays bright even before envMap is available
  default: { color: [1, 1, 1, 1], metalness: 0, roughness: 0.6 },
  steel: { color: [0.56, 0.57, 0.58, 1], metalness: 1, roughness: 0.35 },
  stainless: { color: [0.7, 0.7, 0.72, 1], metalness: 1, roughness: 0.25 },
  aluminum: { color: [0.91, 0.92, 0.92, 1], metalness: 1, roughness: 0.3 },
  copper: { color: [0.95, 0.64, 0.54, 1], metalness: 1, roughness: 0.35 },
  brass: { color: [0.88, 0.78, 0.45, 1], metalness: 1, roughness: 0.3 },
  plastic: { color: [0.85, 0.85, 0.85, 1], metalness: 0, roughness: 0.45 },
  rubber: { color: [0.15, 0.15, 0.15, 1], metalness: 0, roughness: 0.85 },
  concrete: { color: [0.55, 0.55, 0.52, 1], metalness: 0, roughness: 0.9 },
  glass: { color: [0.9, 0.95, 1.0, 0.25], metalness: 0, roughness: 0.05 },
  wood: { color: [0.55, 0.35, 0.18, 1], metalness: 0, roughness: 0.75 },
};

/** Default fill when the element does not declare one (legacy viewer blue-gray). */
export const DEFAULT_FILL: [number, number, number, number] = [
  0.53, 0.67, 0.8, 1,
];

export function materialLibraryFromResult(
  materials: MaterialDesc[] | undefined | null
): MaterialLibrary {
  const map: MaterialLibrary = new Map();
  if (!materials) return map;
  for (const m of materials) {
    if (m?.id) map.set(m.id, m);
  }
  return map;
}

function fallbackRgba(
  fallback: [number, number, number, number]
): [number, number, number, number] {
  return [...fallback] as [number, number, number, number];
}

/** `#RGB` / `#RGBA` / `#RRGGBB` / `#RRGGBBAA`, or `rgb()` / `rgba()`. */
function parseSvgColor(raw: string): [number, number, number, number] | null {
  const s = raw.trim();
  if (s.startsWith("#")) {
    const body = s.slice(1);
    if (!/^[0-9a-fA-F]+$/.test(body)) return null;
    const byte = (hex: string) => parseInt(hex, 16) / 255;
    if (body.length === 3 || body.length === 4) {
      return [
        byte(body[0]! + body[0]!),
        byte(body[1]! + body[1]!),
        byte(body[2]! + body[2]!),
        body.length === 4 ? byte(body[3]! + body[3]!) : 1,
      ];
    }
    if (body.length === 6 || body.length === 8) {
      return [
        byte(body.slice(0, 2)),
        byte(body.slice(2, 4)),
        byte(body.slice(4, 6)),
        body.length === 8 ? byte(body.slice(6, 8)) : 1,
      ];
    }
    return null;
  }
  const fn = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(s);
  if (!fn) return null;
  const parts = fn[1]!.split(/[\s,\/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const channel = (part: string): number => {
    if (part.endsWith("%")) return Number(part.slice(0, -1)) / 100;
    return Number(part) / 255;
  };
  const r = channel(parts[0]!);
  const g = channel(parts[1]!);
  const b = channel(parts[2]!);
  let a = 1;
  if (parts.length >= 4) {
    const part = parts[3]!;
    a = part.endsWith("%") ? Number(part.slice(0, -1)) / 100 : Number(part);
  }
  if (![r, g, b, a].every((n) => Number.isFinite(n))) return null;
  return [r, g, b, a];
}

/** Parse RGBA from a style value (vector, number, space-separated, or SVG color). */
export function parseRgba(
  value: Value | undefined,
  fallback: [number, number, number, number]
): [number, number, number, number] {
  const parsed = tryParseRgba(value);
  return parsed ?? fallbackRgba(fallback);
}

function tryParseRgba(
  value: Value | undefined
): [number, number, number, number] | null {
  if (value == null) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? [value, value, value, 1] : null;
  }
  if (typeof value === "string") {
    const parts = value.trim().split(/\s+/).map(Number);
    if (parts.length >= 4 && parts.every((n) => Number.isFinite(n))) {
      return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
    }
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      return [parts[0]!, parts[1]!, parts[2]!, 1];
    }
    return parseSvgColor(value);
  }
  if (Array.isArray(value)) {
    const nums = value.map(Number);
    if (nums.length >= 4 && nums.every((n) => Number.isFinite(n))) {
      return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
    }
    if (nums.length === 3 && nums.every((n) => Number.isFinite(n))) {
      return [nums[0]!, nums[1]!, nums[2]!, 1];
    }
  }
  return null;
}

function parseOpacity(value: Value | undefined): number {
  if (value == null) return 1;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : 1;
  }
  return 1;
}

function materialRef(styles: Record<string, Value> | undefined): string {
  const v = styles?.["--material"];
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number") return String(v);
  return "default";
}

/** `url(#id)` → id; otherwise return the keyword as-is. */
export function parseMaterialRef(ref: string): { kind: "id" | "keyword"; value: string } {
  const m = /^url\(\s*#([^)\s]+)\s*\)$/i.exec(ref.trim());
  if (m) return { kind: "id", value: m[1]! };
  return { kind: "keyword", value: ref.trim() };
}

function normalizeRgb3(
  c: number[] | [number, number, number] | undefined,
  fallback: [number, number, number]
): [number, number, number] {
  if (!c || c.length < 3) return [...fallback] as [number, number, number];
  return [c[0]!, c[1]!, c[2]!];
}

function normalizeVec2(
  c: number[] | [number, number] | undefined,
  fallback: [number, number]
): [number, number] {
  if (!c) return [...fallback] as [number, number];
  if (c.length >= 2) return [c[0]!, c[1]!];
  if (c.length === 1) return [c[0]!, c[0]!];
  return [...fallback] as [number, number];
}

function materialScalars(desc: Omit<MaterialDesc, "id"> | MaterialDesc) {
  return {
    color: normalizeColor4(desc.color),
    metalness: desc.metalness,
    roughness: desc.roughness,
    emissive: normalizeRgb3(desc.emissive, DEFAULT_PBR.emissive),
    emissiveIntensity: desc.emissive_intensity ?? DEFAULT_PBR.emissiveIntensity,
    ior: desc.ior ?? DEFAULT_PBR.ior,
    transmission: desc.transmission ?? DEFAULT_PBR.transmission,
    thickness: desc.thickness ?? DEFAULT_PBR.thickness,
    clearcoat: desc.clearcoat ?? DEFAULT_PBR.clearcoat,
    clearcoatRoughness:
      desc.clearcoat_roughness ?? DEFAULT_PBR.clearcoatRoughness,
    occlusion: desc.occlusion ?? DEFAULT_PBR.occlusion,
    normalScale: normalizeVec2(desc.normal_scale, DEFAULT_PBR.normalScale),
    colorMapId: desc.color_map ?? undefined,
    metalnessMapId: desc.metalness_map ?? undefined,
    roughnessMapId: desc.roughness_map ?? undefined,
    emissiveMapId: desc.emissive_map ?? undefined,
    normalMapId: desc.normal_map ?? undefined,
    occlusionMapId: desc.occlusion_map ?? undefined,
    ormMapId: desc.orm_map ?? undefined,
  };
}

export function resolveMaterialDesc(
  ref: string,
  library: MaterialLibrary,
  warnings?: string[]
): { id: string; desc: Omit<MaterialDesc, "id"> } {
  const parsed = parseMaterialRef(ref);
  if (parsed.kind === "id") {
    const custom = library.get(parsed.value);
    if (custom) {
      const { id: _id, ...rest } = custom;
      return { id: custom.id, desc: rest };
    }
    warnings?.push(
      `unknown material url(#${parsed.value}) — falling back to default`
    );
    return { id: "default", desc: { ...BUILTIN_MATERIALS.default! } };
  }
  const builtin = BUILTIN_MATERIALS[parsed.value];
  if (builtin) {
    return { id: parsed.value, desc: { ...builtin } };
  }
  // Bare names are built-in keywords only (SVG paint). A document id needs url(#id).
  if (library.has(parsed.value)) {
    warnings?.push(
      `material '${parsed.value}' is a document id — use url(#${parsed.value}); falling back to default`
    );
  } else {
    warnings?.push(
      `unknown material '${parsed.value}' — falling back to default`
    );
  }
  return { id: "default", desc: { ...BUILTIN_MATERIALS.default! } };
}

function normalizeColor4(
  c: number[] | [number, number, number, number]
): [number, number, number, number] {
  if (c.length >= 4) return [c[0]!, c[1]!, c[2]!, c[3]!];
  if (c.length === 3) return [c[0]!, c[1]!, c[2]!, 1];
  return [1, 1, 1, 1];
}

export function composeColor(
  fill: [number, number, number, number],
  materialColor: [number, number, number, number],
  opacity = 1
): [number, number, number, number] {
  return [
    fill[0] * materialColor[0],
    fill[1] * materialColor[1],
    fill[2] * materialColor[2],
    fill[3] * materialColor[3] * opacity,
  ];
}

/** Resolve fill × material from instruction styles. */
export function resolveAppearance(
  styles: Record<string, Value> | undefined,
  library: MaterialLibrary,
  warnings?: string[]
): ResolvedAppearance {
  const fillRaw = styles?.fill;
  const fillParsed = tryParseRgba(fillRaw);
  if (fillRaw != null && fillParsed == null) {
    warnings?.push(
      `unparsed fill '${String(fillRaw)}' — falling back to default`
    );
  }
  const fill = fillParsed ?? fallbackRgba(DEFAULT_FILL);
  const opacity = parseOpacity(styles?.opacity);
  const ref = materialRef(styles);
  const { id, desc } = resolveMaterialDesc(ref, library, warnings);
  const scalars = materialScalars(desc);
  return {
    ...scalars,
    color: composeColor(fill, scalars.color, opacity),
    materialId: id,
  };
}

/** Spec colors are sRGB; Three.js materials expect working/linear color. */
function srgbColor(r: number, g: number, b: number): THREE.Color {
  return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
}

export type TextureLookup = {
  get(id: string | null | undefined): THREE.Texture | null;
};

/** Stored on MeshPhysicalMaterial so late-loaded image maps can rebind. */
export const SVG3DX_APPEARANCE = "svg3dxAppearance";

function pickMap(
  textures: TextureLookup | undefined,
  preferred: string | undefined,
  ormFallback?: string | undefined
): THREE.Texture | null {
  if (!textures) return null;
  if (preferred) {
    const t = textures.get(preferred);
    if (t) return t;
  }
  if (ormFallback) return textures.get(ormFallback);
  return null;
}

/** Apply document texture maps onto a physical material (split channels beat orm). */
export function applyAppearanceMaps(
  mat: THREE.MeshPhysicalMaterial,
  appearance: ResolvedAppearance,
  textures?: TextureLookup
): void {
  if (!textures) return;
  const colorMap = pickMap(textures, appearance.colorMapId);
  if (colorMap) {
    colorMap.colorSpace = THREE.SRGBColorSpace;
    mat.map = colorMap;
  }
  const emissiveMap = pickMap(textures, appearance.emissiveMapId);
  if (emissiveMap) {
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    mat.emissiveMap = emissiveMap;
  }
  const roughnessMap = pickMap(
    textures,
    appearance.roughnessMapId,
    appearance.ormMapId
  );
  if (roughnessMap) {
    roughnessMap.colorSpace = THREE.NoColorSpace;
    mat.roughnessMap = roughnessMap;
  }
  const metalnessMap = pickMap(
    textures,
    appearance.metalnessMapId,
    appearance.ormMapId
  );
  if (metalnessMap) {
    metalnessMap.colorSpace = THREE.NoColorSpace;
    mat.metalnessMap = metalnessMap;
  }
  const aoMap = pickMap(
    textures,
    appearance.occlusionMapId,
    appearance.ormMapId
  );
  if (aoMap) {
    aoMap.colorSpace = THREE.NoColorSpace;
    mat.aoMap = aoMap;
    mat.aoMapIntensity = appearance.occlusion;
  }
  const normalMap = pickMap(textures, appearance.normalMapId);
  if (normalMap) {
    normalMap.colorSpace = THREE.NoColorSpace;
    mat.normalMap = normalMap;
    mat.normalScale.set(appearance.normalScale[0], appearance.normalScale[1]);
  }
  mat.needsUpdate = true;
}

/**
 * Re-apply document maps onto materials that were built before async
 * `fn=image` textures finished loading (preview awaits; scene bind used not to).
 */
export function rebindAppearanceMaps(
  root: THREE.Object3D,
  textures?: TextureLookup
): void {
  if (!textures) return;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of list) {
      if (!(mat instanceof THREE.MeshPhysicalMaterial)) continue;
      const appearance = mat.userData?.[SVG3DX_APPEARANCE] as
        | ResolvedAppearance
        | undefined;
      if (!appearance) continue;
      applyAppearanceMaps(mat, appearance, textures);
    }
  });
}

export function toThreeMaterial(
  appearance: ResolvedAppearance,
  mode: string,
  opts: { vertexColors?: boolean; textures?: TextureLookup } = {}
): THREE.Material {
  const [r, g, b, a] = appearance.color;
  const color = srgbColor(r, g, b);
  const transmission = appearance.transmission ?? 0;
  const transparent = a < 1 - 1e-6 || transmission > 1e-6;
  const vertexColors = !!opts.vertexColors;

  if (mode === "wireframe") {
    return new THREE.MeshBasicMaterial({
      color,
      wireframe: true,
      transparent,
      opacity: a,
      vertexColors,
      side: THREE.DoubleSide,
    });
  }

  const mat = new THREE.MeshPhysicalMaterial({
    color,
    metalness: appearance.metalness,
    roughness: appearance.roughness,
    emissive: srgbColor(
      appearance.emissive[0],
      appearance.emissive[1],
      appearance.emissive[2]
    ),
    emissiveIntensity: appearance.emissiveIntensity,
    ior: appearance.ior,
    transmission,
    thickness: appearance.thickness,
    clearcoat: appearance.clearcoat,
    clearcoatRoughness: appearance.clearcoatRoughness,
    transparent,
    opacity: a,
    depthWrite: !transparent,
    vertexColors,
    side: THREE.DoubleSide,
  });
  mat.userData[SVG3DX_APPEARANCE] = appearance;
  applyAppearanceMaps(mat, appearance, opts.textures ?? activeTextures());
  return mat;
}

export function toThreeLineMaterial(
  appearance: ResolvedAppearance
): THREE.LineBasicMaterial {
  const [r, g, b, a] = appearance.color;
  return new THREE.LineBasicMaterial({
    color: srgbColor(r, g, b),
    transparent: a < 1 - 1e-6,
    opacity: a,
  });
}
