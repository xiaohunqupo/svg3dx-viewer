import * as THREE from "three";
import type { TextureDesc } from "./types.js";
import { resolveGltfUrl, type GltfAssetUrlMap } from "./gltf.js";

export type TextureLibrary = Map<string, TextureDesc>;

export type TextureLookup = {
  get(id: string | null | undefined): THREE.Texture | null;
};

let activeTextureLookup: TextureLookup | undefined;

/** Bind a texture lookup for the duration of scene construction. */
export function withTextureLookup<T>(
  lookup: TextureLookup | undefined,
  fn: () => T
): T {
  const prev = activeTextureLookup;
  activeTextureLookup = lookup;
  try {
    return fn();
  } finally {
    activeTextureLookup = prev;
  }
}

export function activeTextures(): TextureLookup | undefined {
  return activeTextureLookup;
}

export function textureLibraryFromResult(
  textures: TextureDesc[] | undefined | null
): TextureLibrary {
  const map: TextureLibrary = new Map();
  if (!textures) return map;
  for (const t of textures) {
    if (t?.id) map.set(t.id, t);
  }
  return map;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseColor4(
  raw: string | undefined,
  fallback: [number, number, number, number]
): [number, number, number, number] {
  if (!raw?.trim()) return fallback;
  const parts = raw.trim().split(/\s+/).map(Number);
  if (parts.length >= 4 && parts.every((n) => Number.isFinite(n))) {
    return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
  }
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return [parts[0]!, parts[1]!, parts[2]!, 1];
  }
  return fallback;
}

function hashSeed(seed: number): number {
  let t = (seed | 0) + 0x6d2b79f5;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function valueNoise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const n = (ix: number, iy: number) =>
    hashSeed(seed + ix * 374761393 + iy * 668265263);
  const x1 = n(xi, yi) * (1 - u) + n(xi + 1, yi) * u;
  const x2 = n(xi, yi + 1) * (1 - u) + n(xi + 1, yi + 1) * u;
  return x1 * (1 - v) + x2 * v;
}

function fbm(
  x: number,
  y: number,
  seed: number,
  octaves: number,
  persistence: number,
  lacunarity: number
): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  const o = Math.max(1, Math.min(8, Math.round(octaves)));
  for (let i = 0; i < o; i++) {
    sum += amp * valueNoise2(x * freq, y * freq, seed + i * 1013);
    norm += amp;
    amp *= persistence;
    freq *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

function applyContrast(t: number, contrast: number): number {
  return Math.max(0, Math.min(1, (t - 0.5) * contrast + 0.5));
}

function lerpColor(
  a: [number, number, number, number],
  b: [number, number, number, number],
  t: number
): [number, number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
    a[3] + (b[3] - a[3]) * t,
  ];
}

function writeRgba(
  data: Uint8Array,
  i: number,
  c: [number, number, number, number]
): void {
  const o = i * 4;
  data[o] = clampByte(c[0] * 255);
  data[o + 1] = clampByte(c[1] * 255);
  data[o + 2] = clampByte(c[2] * 255);
  data[o + 3] = clampByte(c[3] * 255);
}

function bakeProcedural(
  desc: TextureDesc,
  library: TextureLibrary
): Uint8Array {
  const res = Math.max(16, Math.min(2048, Math.round(desc.resolution ?? 256)));
  const data = new Uint8Array(res * res * 4);
  const p = desc.params ?? {};
  const fn = (desc.fn_name || "constant").toLowerCase();
  const colorA = parseColor4(p.colorA, [0, 0, 0, 1]);
  const colorB = parseColor4(p.colorB, [1, 1, 1, 1]);
  const scale = Number(p.scale ?? "4") || 4;
  const axis = (p.axis ?? "u").toLowerCase() === "v" ? "v" : "u";

  if (fn === "constant") {
    const c = parseColor4(p.color, [1, 1, 1, 1]);
    for (let i = 0; i < res * res; i++) writeRgba(data, i, c);
    return data;
  }

  if (fn === "normal-from-height") {
    const height = new Float32Array(res * res);
    const strength = Number(p.strength ?? "1") || 1;
    const sourceId = /^url\(\s*#([^)\s]+)\s*\)$/i.exec(
      (p.source ?? "").trim()
    )?.[1];
    if (sourceId && library.get(sourceId)) {
      const src = bakeProcedural(library.get(sourceId)!, library);
      for (let i = 0; i < res * res; i++) {
        height[i] = (src[i * 4]! ?? 0) / 255;
      }
    } else {
      const seed = Number(p.seed ?? "0") || 0;
      const octaves = Number(p.octaves ?? "1") || 1;
      const persistence = Number(p.persistence ?? "0.5") || 0.5;
      const lacunarity = Number(p.lacunarity ?? "2") || 2;
      const contrast = Number(p.contrast ?? "1") || 1;
      for (let y = 0; y < res; y++) {
        for (let x = 0; x < res; x++) {
          const u = x / res;
          const v = y / res;
          const n = applyContrast(
            fbm(u * scale, v * scale, seed, octaves, persistence, lacunarity),
            contrast
          );
          height[y * res + x] = n;
        }
      }
    }
    for (let y = 0; y < res; y++) {
      for (let x = 0; x < res; x++) {
        const xl = height[y * res + ((x + res - 1) % res)]!;
        const xr = height[y * res + ((x + 1) % res)]!;
        const yd = height[((y + res - 1) % res) * res + x]!;
        const yu = height[((y + 1) % res) * res + x]!;
        const dx = (xr - xl) * strength;
        const dy = (yu - yd) * strength;
        const len = Math.hypot(dx, dy, 1) || 1;
        const nx = (-dx / len) * 0.5 + 0.5;
        const ny = (-dy / len) * 0.5 + 0.5;
        const nz = (1 / len) * 0.5 + 0.5;
        writeRgba(data, y * res + x, [nx, ny, nz, 1]);
      }
    }
    return data;
  }

  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const u = x / res;
      const v = y / res;
      let t = 0;
      if (fn === "noise") {
        const seed = Number(p.seed ?? "0") || 0;
        const octaves = Number(p.octaves ?? "1") || 1;
        const persistence = Number(p.persistence ?? "0.5") || 0.5;
        const lacunarity = Number(p.lacunarity ?? "2") || 2;
        const contrast = Number(p.contrast ?? "1") || 1;
        t = applyContrast(
          fbm(u * scale, v * scale, seed, octaves, persistence, lacunarity),
          contrast
        );
      } else if (fn === "checker") {
        const cx = Math.floor(u * scale);
        const cy = Math.floor(v * scale);
        t = (cx + cy) % 2 === 0 ? 0 : 1;
      } else if (fn === "stripes") {
        const duty = Math.max(0, Math.min(1, Number(p.duty ?? "0.5") || 0.5));
        const s = (axis === "v" ? v : u) * scale;
        t = s - Math.floor(s) < duty ? 0 : 1;
      } else if (fn === "gradient") {
        let g = axis === "v" ? v : u;
        if ((p.ease ?? "linear").toLowerCase() === "smooth") {
          g = g * g * (3 - 2 * g);
        }
        t = g;
      } else if (fn === "dots") {
        const radius = Number(p.radius ?? "0.35") || 0.35;
        const gx = u * scale;
        const gy = v * scale;
        const fx = gx - Math.floor(gx) - 0.5;
        const fy = gy - Math.floor(gy) - 0.5;
        t = Math.hypot(fx, fy) <= radius ? 0 : 1;
      } else {
        t = 1;
      }
      const c =
        p.colorA || p.colorB
          ? lerpColor(colorA, colorB, t)
          : ([t, t, t, 1] as [number, number, number, number]);
      writeRgba(data, y * res + x, c);
    }
  }
  return data;
}

function applyTextureTransform(
  tex: THREE.Texture,
  desc: TextureDesc
): void {
  const wrap =
    desc.wrap === "clamp"
      ? THREE.ClampToEdgeWrapping
      : desc.wrap === "mirror"
        ? THREE.MirroredRepeatWrapping
        : THREE.RepeatWrapping;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  const off = desc.offset ?? [0, 0];
  const rep = desc.repeat ?? [1, 1];
  tex.offset.set(Number(off[0]) || 0, Number(off[1]) || 0);
  tex.repeat.set(Number(rep[0]) || 1, Number(rep[1]) || 1);
  tex.rotation = ((desc.rotation ?? 0) * Math.PI) / 180;
  tex.center.set(0.5, 0.5);
  tex.needsUpdate = true;
}

function whiteTexture(): THREE.DataTexture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1);
  tex.needsUpdate = true;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/**
 * Host-side texture runtime: bakes procedural maps and loads external images.
 * Does not embed images into the document.
 */
function texturesFingerprint(
  textures: TextureDesc[] | undefined | null
): string {
  if (!textures?.length) return "";
  return textures
    .map((t) =>
      [
        t.id,
        t.fn_name ?? "",
        t.href ?? "",
        t.resolution ?? "",
        t.wrap ?? "",
        JSON.stringify(t.offset ?? null),
        JSON.stringify(t.repeat ?? null),
        t.rotation ?? "",
        t.color_space ?? "",
        t.valid === false ? "0" : "1",
        JSON.stringify(t.params ?? null),
      ].join("\t")
    )
    .sort()
    .join("\n");
}

export class TextureRuntime {
  private library: TextureLibrary = new Map();
  private cache = new Map<string, THREE.Texture>();
  private loading = new Map<string, Promise<THREE.Texture>>();
  private disposed = false;
  private documentBaseUrl?: string;
  private assetUrls?: GltfAssetUrlMap;
  private onUpdated?: () => void;
  /** Skip dispose/rebake when finishProgressive re-syncs the same library. */
  private fingerprint = "";

  setDocumentContext(opts: {
    documentBaseUrl?: string;
    assetUrls?: GltfAssetUrlMap;
  }): void {
    this.documentBaseUrl = opts.documentBaseUrl;
    this.assetUrls = opts.assetUrls;
  }

  setOnUpdated(cb: (() => void) | undefined): void {
    this.onUpdated = cb;
  }

  syncFromDescs(textures: TextureDesc[] | undefined | null): void {
    const next = texturesFingerprint(textures);
    // Progressive bind syncs early, then finishProgressiveBind syncs again.
    // Rebuilding would dispose DataTextures already assigned to live materials.
    if (next === this.fingerprint) return;
    this.disposeTextures();
    this.fingerprint = next;
    this.library = textureLibraryFromResult(textures);
    for (const desc of this.library.values()) {
      const fn = (desc.fn_name || "").toLowerCase();
      // Bake procedural maps synchronously so the first solid pass can bind maps.
      if (fn !== "image") {
        this.cacheProcedural(desc);
      } else {
        void this.ensure(desc.id);
      }
    }
  }

  private cacheProcedural(desc: TextureDesc): THREE.Texture {
    if (desc.valid === false) {
      const tex = whiteTexture();
      this.cache.set(desc.id, tex);
      return tex;
    }
    const fn = (desc.fn_name || "").toLowerCase();
    const res = Math.max(16, Math.min(2048, Math.round(desc.resolution ?? 256)));
    const data = bakeProcedural(desc, this.library);
    const tex = new THREE.DataTexture(
      data as unknown as BufferSource,
      res,
      res
    );
    tex.needsUpdate = true;
    tex.flipY = false;
    applyTextureTransform(tex, desc);
    if (fn === "normal-from-height" || desc.color_space === "linear") {
      tex.colorSpace = THREE.NoColorSpace;
    } else if (desc.color_space === "srgb") {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    this.cache.set(desc.id, tex);
    return tex;
  }

  get(id: string | null | undefined): THREE.Texture | null {
    if (!id) return null;
    return this.cache.get(id) ?? null;
  }

  async ensure(id: string): Promise<THREE.Texture> {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const pending = this.loading.get(id);
    if (pending) return pending;
    const promise = this.loadOne(id);
    this.loading.set(id, promise);
    try {
      return await promise;
    } finally {
      this.loading.delete(id);
    }
  }

  private async loadOne(id: string): Promise<THREE.Texture> {
    const desc = this.library.get(id);
    if (!desc || desc.valid === false) {
      const tex = whiteTexture();
      this.cache.set(id, tex);
      return tex;
    }
    const fn = (desc.fn_name || "").toLowerCase();
    if (fn === "image") {
      const href = (desc.href ?? "").trim();
      if (!href || href.toLowerCase().startsWith("data:")) {
        console.warn(
          `[svg3dx-viewer] texture '${id}' image href missing or data: forbidden`
        );
        const tex = whiteTexture();
        this.cache.set(id, tex);
        return tex;
      }
      try {
        const url = resolveGltfUrl(href, this.documentBaseUrl, this.assetUrls);
        if (!url) {
          throw new Error(`unresolved texture href '${href}'`);
        }
        const loader = new THREE.TextureLoader();
        const tex = await loader.loadAsync(url);
        applyTextureTransform(tex, desc);
        if (desc.color_space === "srgb") {
          tex.colorSpace = THREE.SRGBColorSpace;
        } else if (desc.color_space === "linear") {
          tex.colorSpace = THREE.NoColorSpace;
        }
        this.cache.set(id, tex);
        this.onUpdated?.();
        return tex;
      } catch (err) {
        console.warn(`[svg3dx-viewer] failed to load texture '${id}'`, err);
        const tex = whiteTexture();
        this.cache.set(id, tex);
        return tex;
      }
    }

    const tex = this.cacheProcedural(desc);
    this.onUpdated?.();
    return tex;
  }

  private disposeTextures(): void {
    for (const tex of this.cache.values()) {
      tex.dispose();
    }
    this.cache.clear();
    this.loading.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.disposeTextures();
    this.fingerprint = "";
    this.library.clear();
  }
}
