/**
 * Glyph outline extraction for section text, `<s3dx:text>`, and paper labels.
 * Uses unhinted OTF/TTF outlines. Document `font-family` matches `<s3dx:font family>`.
 */
import opentype from "opentype.js";
import * as THREE from "three";
import { classifyProfiles2D, type Profile2D } from "./profile.js";
import type { FontDesc, Value } from "./types.js";

export const DEFAULT_FONT_FAMILY = "Noto Sans SC";

type LoadedFace = {
  family: string;
  font: opentype.Font;
};

type CurveSegs = number;

let defaultFace: LoadedFace | null = null;
let defaultLoad: Promise<LoadedFace | null> | null = null;
let defaultBytesOverride: ArrayBuffer | null = null;
const facesByFamily = new Map<string, LoadedFace>();
let warnedNoFont = false;
const fontWarnings: string[] = [];

function noteFontWarning(message: string, ...detail: unknown[]): void {
  if (!fontWarnings.includes(message)) fontWarnings.push(message);
  if (detail.length) console.warn(message, ...detail);
  else console.warn(message);
}

/** Font and baseline warnings collected since the last take. */
export function takeFontWarnings(): string[] {
  return fontWarnings.splice(0);
}

/** True when the default face or a document face can draw outlines. */
export function textFontsReady(): boolean {
  return defaultFace != null || facesByFamily.size > 0;
}

export function setDefaultFontBytes(bytes: ArrayBuffer | null): void {
  defaultBytesOverride = bytes;
  defaultFace = null;
  defaultLoad = null;
}

function parseFace(family: string, bytes: ArrayBuffer): LoadedFace | null {
  try {
    const font = opentype.parse(bytes);
    return { family, font };
  } catch (err) {
    noteFontWarning(`[svg3dx-viewer] font parse failed: ${family}`, err);
    return null;
  }
}

type NodeProcess = {
  cwd?: () => string;
  versions?: { node?: string };
};

type NodeFs = {
  existsSync(path: string): boolean;
  readFileSync(path: string): {
    buffer: ArrayBufferLike;
    byteOffset: number;
    byteLength: number;
  };
};

type NodePath = {
  join(...parts: string[]): string;
};

type NodeUrl = {
  fileURLToPath(url: string | URL): string;
};

function nodeProcess(): NodeProcess | undefined {
  return (globalThis as { process?: NodeProcess }).process;
}

function isNodeRuntime(): boolean {
  return typeof nodeProcess()?.versions?.node === "string";
}

/**
 * Non-literal specifier so browser TypeScript (Studio) can compile this file
 * without `@types/node`. Node/vitest still reads the OTF from disk.
 */
async function importNodeModule<T>(specifier: string): Promise<T> {
  return (await import(/* @vite-ignore */ specifier)) as T;
}

function bytesFromFile(buf: {
  buffer: ArrayBufferLike;
  byteOffset: number;
  byteLength: number;
}): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

async function readNodeFile(path: string): Promise<ArrayBuffer | null> {
  if (!isNodeRuntime()) return null;
  try {
    const fs = await importNodeModule<NodeFs>("node:fs");
    if (!fs.existsSync(path)) return null;
    return bytesFromFile(fs.readFileSync(path));
  } catch {
    return null;
  }
}

async function fileUrlToPath(url: string | URL): Promise<string | null> {
  if (!isNodeRuntime()) return null;
  try {
    const { fileURLToPath } = await importNodeModule<NodeUrl>("node:url");
    return fileURLToPath(url);
  } catch {
    return null;
  }
}

async function readDefaultBytes(): Promise<ArrayBuffer | null> {
  if (defaultBytesOverride) return defaultBytesOverride;
  try {
    const url = new URL("./assets/fonts/NotoSansSC-Regular.otf", import.meta.url);
    if (url.protocol === "file:") {
      const filePath = await fileUrlToPath(url);
      if (filePath) {
        const fromUrl = await readNodeFile(filePath);
        if (fromUrl) return fromUrl;
      }
    }
    const cwd = nodeProcess()?.cwd;
    if (cwd) {
      const path = await importNodeModule<NodePath>("node:path");
      const fromCwd = await readNodeFile(
        path.join(cwd(), "src", "assets", "fonts", "NotoSansSC-Regular.otf")
      );
      if (fromCwd) return fromCwd;
    }
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch (err) {
    noteFontWarning("[svg3dx-viewer] default font load failed", err);
    return null;
  }
}

export async function ensureDefaultFont(): Promise<boolean> {
  if (defaultFace) return true;
  if (!defaultLoad) {
    defaultLoad = (async () => {
      const bytes = await readDefaultBytes();
      if (!bytes) return null;
      defaultFace = parseFace(DEFAULT_FONT_FAMILY, bytes);
      return defaultFace;
    })();
  }
  return (await defaultLoad) != null;
}

export function defaultFontReady(): boolean {
  return defaultFace != null;
}

function familyKey(name: string): string {
  return name.trim().replace(/^["']|["']$/g, "");
}

function resolveFontUrl(
  href: string,
  documentBaseUrl: string | undefined,
  assetUrls: Record<string, string> | undefined
): string | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed.toLowerCase().startsWith("data:")) return null;
  if (assetUrls?.[trimmed]) return assetUrls[trimmed]!;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith("//")) {
    return trimmed;
  }
  if (documentBaseUrl === "") return null;
  if (!documentBaseUrl) return trimmed;
  try {
    return new URL(trimmed, documentBaseUrl).href;
  } catch {
    return null;
  }
}

async function fetchBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    if (url.startsWith("file:")) {
      const filePath = await fileUrlToPath(url);
      if (!filePath) return null;
      return await readNodeFile(filePath);
    }
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

export async function syncDocumentFonts(
  fonts: FontDesc[] | undefined,
  documentBaseUrl?: string,
  assetUrls?: Record<string, string>
): Promise<void> {
  await ensureDefaultFont();
  facesByFamily.clear();
  for (const desc of fonts ?? []) {
    if (!desc.valid || !desc.href || !desc.family) continue;
    const url = resolveFontUrl(desc.href, documentBaseUrl, assetUrls);
    if (!url) {
      noteFontWarning(
        `[svg3dx-viewer] font href unresolved: ${desc.family} ${desc.href}`
      );
      continue;
    }
    const bytes = await fetchBytes(url);
    if (!bytes) {
      noteFontWarning(
        `[svg3dx-viewer] font load failed: ${desc.family} ${desc.href}`
      );
      continue;
    }
    const face = parseFace(desc.family, bytes);
    if (face) facesByFamily.set(familyKey(desc.family), face);
  }
}

function faceHasChar(face: LoadedFace, ch: string): boolean {
  const idx = face.font.charToGlyphIndex(ch);
  return idx > 0;
}

function pickFace(families: string[], ch: string): LoadedFace | null {
  for (const raw of families) {
    const key = familyKey(raw);
    if (!key) continue;
    const face =
      key === DEFAULT_FONT_FAMILY ? defaultFace : facesByFamily.get(key) ?? null;
    if (face && faceHasChar(face, ch)) return face;
  }
  if (defaultFace && faceHasChar(defaultFace, ch)) return defaultFace;
  return defaultFace;
}

function parseFamilies(raw: unknown): string[] {
  const text =
    typeof raw === "string" && raw.trim() ? raw : DEFAULT_FONT_FAMILY;
  return text.split(",").map(familyKey).filter(Boolean);
}

function num(v: unknown, fallback: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) {
    return Number(v);
  }
  return fallback;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

type Pt = { x: number; y: number };

function flattenQuad(p0: Pt, p1: Pt, p2: Pt, segs: number, out: Pt[]): void {
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const u = 1 - t;
    out.push({
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    });
  }
}

function flattenCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, segs: number, out: Pt[]): void {
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const u = 1 - t;
    out.push({
      x:
        u * u * u * p0.x +
        3 * u * u * t * p1.x +
        3 * u * t * t * p2.x +
        t * t * t * p3.x,
      y:
        u * u * u * p0.y +
        3 * u * u * t * p1.y +
        3 * u * t * t * p2.y +
        t * t * t * p3.y,
    });
  }
}

/** opentype.js paths are Y-down from the baseline; section / s3dx:text use Y-up. */
function pathToSectionRings(
  path: opentype.Path,
  baselineY: number,
  segs: CurveSegs
): { points: THREE.Vector2[]; closed: boolean }[] {
  const rings: { points: THREE.Vector2[]; closed: boolean }[] = [];
  let cur: Pt[] = [];
  let cx = 0;
  let cy = 0;
  const toSec = (x: number, yCanvas: number): Pt => ({
    x,
    y: 2 * baselineY - yCanvas,
  });
  const pushRing = (closed: boolean) => {
    if (cur.length >= 2) {
      rings.push({
        points: cur.map((p) => new THREE.Vector2(p.x, p.y)),
        closed,
      });
    }
    cur = [];
  };
  for (const cmd of path.commands) {
    if (cmd.type === "M") {
      pushRing(false);
      const p = toSec(cmd.x, cmd.y);
      cur.push(p);
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === "L") {
      cur.push(toSec(cmd.x, cmd.y));
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === "Q") {
      const p0 = { x: cx, y: cy };
      const flat: Pt[] = [];
      flattenQuad(p0, { x: cmd.x1, y: cmd.y1 }, { x: cmd.x, y: cmd.y }, segs, flat);
      for (const p of flat) cur.push(toSec(p.x, p.y));
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === "C") {
      const p0 = { x: cx, y: cy };
      const flat: Pt[] = [];
      flattenCubic(
        p0,
        { x: cmd.x1, y: cmd.y1 },
        { x: cmd.x2, y: cmd.y2 },
        { x: cmd.x, y: cmd.y },
        segs,
        flat
      );
      for (const p of flat) cur.push(toSec(p.x, p.y));
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === "Z") {
      pushRing(true);
    }
  }
  pushRing(false);
  return rings;
}

function glyphAdvance(face: LoadedFace, ch: string, fontSize: number): number {
  const glyph = face.font.charToGlyph(ch);
  const upem = face.font.unitsPerEm || 1000;
  return ((glyph.advanceWidth ?? upem) * fontSize) / upem;
}

export type TextLayout = {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontFamily: string;
  textAnchor: string;
  /** SVG baseline identifier. Omitted, empty, and `auto` mean alphabetic. */
  dominantBaseline?: string;
};

const BASELINE_IDS = new Set([
  "text-before-edge",
  "hanging",
  "central",
  "mathematical",
  "middle",
  "alphabetic",
  "ideographic",
  "text-after-edge",
]);

export function textLayoutFromShape(shape: Record<string, Value>): TextLayout {
  return {
    text: str(shape.text),
    x: num(shape.x, 0),
    y: num(shape.y, 0),
    fontSize: Math.max(num(shape["font-size"], 16), 1e-6),
    fontFamily: str(shape["font-family"], DEFAULT_FONT_FAMILY),
    textAnchor: str(shape["text-anchor"], "start").trim() || "start",
    dominantBaseline:
      str(shape["dominant-baseline"], "alphabetic").trim() || "alphabetic",
  };
}

type FontMetrics = {
  upem: number;
  ascent: number;
  descent: number;
  xHeight: number;
  mathCenter: number | null;
};

function faceMetrics(face: LoadedFace): FontMetrics {
  const font = face.font;
  const upem = font.unitsPerEm || 1000;
  const os2 = font.tables.os2 as
    | { sTypoAscender?: number; sTypoDescender?: number; sxHeight?: number }
    | undefined;
  const hhea = font.tables.hhea as
    | { ascender?: number; descender?: number }
    | undefined;
  const ascent = os2?.sTypoAscender ?? hhea?.ascender ?? upem * 0.8;
  let descent = os2?.sTypoDescender ?? hhea?.descender ?? -upem * 0.2;
  if (descent > 0) descent = -descent;
  const xHeight =
    os2?.sxHeight && os2.sxHeight > 0 ? os2.sxHeight : upem * 0.5;
  let mathCenter: number | null = null;
  if (faceHasChar(face, "\u2212")) {
    const bb = font.charToGlyph("\u2212").getBoundingBox();
    mathCenter = (bb.y1 + bb.y2) / 2;
  }
  return { upem, ascent, descent, xHeight, mathCenter };
}

/** Baseline offset from the alphabetic baseline, in font units, +Y up. */
export function baselineOffsetUnits(
  baseline: string | undefined,
  metrics: FontMetrics
): number {
  const id = !baseline || baseline === "auto" ? "alphabetic" : baseline;
  switch (id) {
    case "text-before-edge":
      return metrics.ascent;
    case "hanging":
      return metrics.upem * 0.6;
    case "central":
      return (metrics.ascent + metrics.descent) / 2;
    case "mathematical":
      return metrics.mathCenter ?? metrics.xHeight / 2;
    case "middle":
      return metrics.xHeight / 2;
    case "ideographic":
    case "text-after-edge":
      return metrics.descent;
    default:
      return 0;
  }
}

function layoutFace(layout: TextLayout): LoadedFace | null {
  const families = parseFamilies(layout.fontFamily);
  for (const ch of layout.text) {
    if (ch === " " || ch === "\u00a0") continue;
    const face = pickFace(families, ch);
    if (face) return face;
  }
  return defaultFace;
}

function resolvedBaseline(layout: TextLayout): string {
  const raw = (layout.dominantBaseline ?? "").trim();
  if (!raw || raw === "auto" || raw === "alphabetic") return "alphabetic";
  if (BASELINE_IDS.has(raw)) return raw;
  noteFontWarning(
    `[svg3dx-viewer] dominant-baseline '${raw}' is not an alignment point; using alphabetic`
  );
  return "alphabetic";
}

/** Y-up shift that moves an alphabetic-baseline outline onto the chosen baseline. */
export function paperBaselineShift(layout: TextLayout): number {
  return drawBaselineY({ ...layout, y: 0 });
}

/** Alphabetic-baseline Y that places the chosen baseline on `layout.y`. */
function drawBaselineY(layout: TextLayout): number {
  const face = layoutFace(layout);
  if (!face) return layout.y;
  const metrics = faceMetrics(face);
  const offset =
    (baselineOffsetUnits(resolvedBaseline(layout), metrics) * layout.fontSize) /
    metrics.upem;
  return layout.y - offset;
}

function measureWidth(layout: TextLayout): number {
  const families = parseFamilies(layout.fontFamily);
  let w = 0;
  for (const ch of layout.text) {
    const face = pickFace(families, ch);
    if (!face) continue;
    w += glyphAdvance(face, ch, layout.fontSize);
  }
  return w;
}

function anchorShift(layout: TextLayout, width: number): number {
  const anchor = layout.textAnchor.trim();
  if (anchor === "middle") return -width / 2;
  if (anchor === "end") return -width;
  return 0;
}

/** Closed glyph profiles in section-local XY (Y-up). */
export function layoutTextProfiles(
  layout: TextLayout,
  curveSegs = 8
): Profile2D[] {
  if (!layout.text) return [];
  if (!defaultFace && facesByFamily.size === 0) {
    if (!warnedNoFont) {
      noteFontWarning("[svg3dx-viewer] text outlines skipped — fonts not loaded");
      warnedNoFont = true;
    }
    return [];
  }
  const families = parseFamilies(layout.fontFamily);
  const width = measureWidth(layout);
  let cursor = layout.x + anchorShift(layout, width);
  const baselineY = drawBaselineY(layout);
  const out: Profile2D[] = [];
  const segs = Math.max(4, curveSegs);
  for (const ch of layout.text) {
    const face = pickFace(families, ch);
    if (!face) continue;
    if (ch === " " || ch === "\u00a0") {
      cursor += glyphAdvance(face, ch, layout.fontSize);
      continue;
    }
    const glyph = face.font.charToGlyph(ch);
    const path = glyph.getPath(cursor, baselineY, layout.fontSize);
    const rings = pathToSectionRings(path, baselineY, segs);
    const classified = classifyProfiles2D(
      rings.map((r) => ({
        points: r.points,
        closed: r.closed || r.points.length >= 3,
        // Sampled font curves: loft keeps one edge per chord instead of densifying lines.
        edgeGroups: Array(r.points.length).fill(1),
      })),
      "nonzero"
    );
    out.push(...classified);
    cursor += glyphAdvance(face, ch, layout.fontSize);
  }
  return out;
}

export function textProfilesFromParams(
  params: Record<string, Value> | undefined,
  curveSegs = 8
): Profile2D[] {
  if (!params) return [];
  return layoutTextProfiles(textLayoutFromShape(params), curveSegs);
}

/**
 * Paper-label shapes in Y-up font space (baseline at 0), matching Helvetiker
 * `generateShapes`. The svg2d layer then flips Y for the paper plane.
 */
export function layoutPaperTextShapes(
  layout: TextLayout,
  curveSegs = 8
): THREE.Shape[] {
  const profiles = layoutTextProfiles(
    { ...layout, x: 0, y: 0 },
    curveSegs
  );
  const shapes: THREE.Shape[] = [];
  for (const prof of profiles) {
    if (prof.outer.points.length < 3) continue;
    const shape = new THREE.Shape(prof.outer.points);
    for (const hole of prof.holes) {
      if (hole.points.length < 3) continue;
      shape.holes.push(new THREE.Path(hole.points));
    }
    shapes.push(shape);
  }
  return shapes;
}
