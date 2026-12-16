import type {
  EvalBatch,
  EvaluationResult,
  UpdateResult,
} from "./types.js";

export type ParamMap = Record<string, string | number | boolean>;

type WasmSession = {
  free(): void;
  beginReloadProgressive(input: string): void;
  nextBatch(): unknown;
  finishProgressive(): unknown;
  progressiveModels(): unknown;
  progressiveMaterials(): unknown;
  progressiveTextures(): unknown;
  progressiveWarnings(): unknown;
  progressiveTotalHint(): number | undefined;
  setParams(params_json: string): unknown;
  patchParams(params_json: string): unknown;
  /** Store group-scoped overrides without re-eval. */
  replaceScopedParams?(scoped_json: string): void;
  setScopedParams?(scoped_json: string): unknown;
  /** Nested recipe animation samples: external_json + scoped_json. */
  replaceNestedAnimParams?(external_json: string, scoped_json: string): void;
  clearParam?(name: string): unknown;
  setModel(model?: string | null): unknown;
  setExtraDefs(extra_defs_json: string): unknown;
  setRetainInactive(retain: boolean): unknown;
  /** Optional: path → nested recipe XML for `<s3dx:svg3dx>`. */
  setNestedDocuments?(docs_json: string): void;
  reload(input: string): unknown;
  evaluate?(): unknown;
  declaredParams?(): unknown;
  /** Host attribute resolve: `{ ok, value }` or `{ ok: false, warning }`. */
  resolveAttr?(raw: string): unknown;
  revision(): bigint | number;
  lastUpdate(): unknown;
  lastUpdateJson?(): string;
  resultJson?(): string;
};

type WasmSessionCtor = {
  new (input: string): WasmSession;
  openWith(
    input: string,
    params_json: string,
    model?: string | null
  ): WasmSession;
  beginOpenProgressive(
    input: string,
    params_json: string,
    model?: string | null,
    retain_inactive?: boolean | null,
    extra_defs_json?: string | null,
    nested_documents_json?: string | null
  ): WasmSession;
};

type WasmPkg = {
  parse_svg3dx: (input: string) => unknown;
  parse_svg3dx_with_params: (
    input: string,
    params_json: string,
    model?: string | null,
    retain_inactive?: boolean | null,
    extra_defs_json?: string | null,
    nested_documents_json?: string | null
  ) => unknown;
  optimizeXml?: (input: string, options_json?: string | null) => string;
  serializeXml?: (input: string) => string;
  openSvg3dxz?: (data: Uint8Array | ArrayBuffer) => WasmPackageHandle;
  openDocumentBytes?: (
    data: Uint8Array | ArrayBuffer,
    hint?: string | null
  ) => WasmPackageHandle;
  Svg3dxPackageBuilder?: new (main_xml: string) => WasmPackageBuilder;
  Svg3dxSession: WasmSessionCtor;
  default?: unknown;
};

type WasmPackageHandle = {
  mainXml: string;
  assetPaths(): string[];
  assetBytes(path: string): Uint8Array | undefined;
  write(): Uint8Array;
  free?(): void;
};

type WasmPackageBuilder = {
  setAsset(path: string, data: Uint8Array): void;
  write(): Uint8Array;
  free?(): void;
};

export type ParseSvgOptions = {
  /** Keep skipped if/if-not branches as `inactive` groups (default false). */
  retainInactive?: boolean;
  /** Extra named defs group ids to evaluate beyond the active model. */
  extraDefs?: string[];
  /** Root-relative path → nested recipe XML for `<s3dx:svg3dx>`. */
  nestedDocuments?: Record<string, string>;
};

let pkg: WasmPkg | null = null;
let initPromise: Promise<void> | null = null;

/**
 * serde-wasm-bindgen emits JS `Map` for Rust IndexMap/HashMap.
 * `JSON.stringify(Map)` becomes `{}`, which wiped geometry params (boxes → size 1).
 * Convert Maps (and nested structures) into plain objects first.
 */
function reviveMaps(value: unknown): unknown {
  if (value instanceof Map) {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of value.entries()) {
      obj[String(k)] = reviveMaps(v);
    }
    return obj;
  }
  // serde-wasm-bindgen emits Float64Array for Vec<f64>; normalize to number[].
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return Array.from(value as unknown as ArrayLike<number>);
  }
  if (Array.isArray(value)) {
    return value.map(reviveMaps);
  }
  if (value && typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        obj[k] = reviveMaps(v);
      }
      return obj;
    }
  }
  return value;
}

function normalizeResult(raw: unknown): EvaluationResult {
  return reviveMaps(raw) as EvaluationResult;
}

function normalizeUpdate(raw: unknown): UpdateResult {
  const u = reviveMaps(raw) as UpdateResult;
  // bigint revision from WASM → number for hosts
  if (typeof (u as { revision?: unknown }).revision === "bigint") {
    u.revision = Number(u.revision);
  }
  return u;
}

function normalizeBatch(raw: unknown): EvalBatch {
  return reviveMaps(raw) as EvalBatch;
}

async function defaultPkgImport(): Promise<WasmPkg> {
  // Resolved via bundler alias → ../svg3dx-core/pkg (see examples/embed/vite.config.ts)
  return import("svg3dx-ffi-wasm") as unknown as Promise<WasmPkg>;
}

/** Load WASM from svg3dx-core. Safe to call multiple times; failed loads can retry. */
export async function initWasm(
  importPkg: () => Promise<WasmPkg> = defaultPkgImport
): Promise<void> {
  if (pkg) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const loaded = await importPkg();
      const init = loaded.default;
      if (typeof init === "function") {
        await (init as (module_or_path?: unknown) => Promise<unknown>)();
      }
      pkg = loaded;
    } catch (err) {
      initPromise = null;
      throw err;
    }
  })();
  return initPromise;
}

function requirePkg(): WasmPkg {
  if (!pkg) throw new Error("WASM not initialized");
  return pkg;
}

export async function parseSvg(
  svgText: string,
  params: ParamMap = {},
  model?: string,
  options: ParseSvgOptions = {}
): Promise<EvaluationResult> {
  await initWasm();
  const p = requirePkg();
  const retainInactive = options.retainInactive === true;
  const extraDefs = (options.extraDefs ?? []).filter(Boolean);
  const nestedDocuments = options.nestedDocuments ?? {};
  const nestedKeys = Object.keys(nestedDocuments);
  const paramsJson = JSON.stringify(params);
  const raw =
    Object.keys(params).length > 0 ||
    model ||
    retainInactive ||
    extraDefs.length > 0 ||
    nestedKeys.length > 0
      ? p.parse_svg3dx_with_params(
          svgText,
          paramsJson,
          model ?? undefined,
          retainInactive ? true : undefined,
          extraDefs.length ? JSON.stringify(extraDefs) : undefined,
          nestedKeys.length ? JSON.stringify(nestedDocuments) : undefined
        )
      : p.parse_svg3dx(svgText);
  return normalizeResult(raw);
}

/** Thin wrapper around WASM `Svg3dxSession` for progressive open + param diffs. */
export class DocumentEvalSession {
  private inner: WasmSession;
  private source: string;

  private constructor(inner: WasmSession, source: string) {
    this.inner = inner;
    this.source = source;
  }

  get svgText(): string {
    return this.source;
  }

  static async beginOpenProgressive(
    svgText: string,
    params: ParamMap = {},
    model?: string,
    options: ParseSvgOptions = {}
  ): Promise<DocumentEvalSession> {
    await initWasm();
    const p = requirePkg();
    const extraDefs = (options.extraDefs ?? []).filter(Boolean);
    const nestedDocuments = options.nestedDocuments ?? {};
    const nestedKeys = Object.keys(nestedDocuments);
    const inner = p.Svg3dxSession.beginOpenProgressive(
      svgText,
      JSON.stringify(params),
      model ?? undefined,
      options.retainInactive === true ? true : undefined,
      extraDefs.length ? JSON.stringify(extraDefs) : undefined,
      nestedKeys.length ? JSON.stringify(nestedDocuments) : undefined
    );
    return new DocumentEvalSession(inner, svgText);
  }

  /** Update nested recipe map without re-evaluating (null on older WASM). */
  setNestedDocuments(docs: Record<string, string>): boolean {
    if (typeof this.inner.setNestedDocuments !== "function") return false;
    this.inner.setNestedDocuments(JSON.stringify(docs));
    return true;
  }

  beginReloadProgressive(svgText: string): void {
    this.inner.beginReloadProgressive(svgText);
    this.source = svgText;
  }

  nextBatch(): EvalBatch | null {
    const raw = this.inner.nextBatch();
    if (raw == null) return null;
    return normalizeBatch(raw);
  }

  progressiveModels(): import("./types.js").ModelDesc[] {
    return (reviveMaps(this.inner.progressiveModels()) ??
      []) as import("./types.js").ModelDesc[];
  }

  progressiveMaterials(): import("./types.js").MaterialDesc[] {
    return (reviveMaps(this.inner.progressiveMaterials()) ??
      []) as import("./types.js").MaterialDesc[];
  }

  progressiveTextures(): import("./types.js").TextureDesc[] {
    return (reviveMaps(this.inner.progressiveTextures()) ??
      []) as import("./types.js").TextureDesc[];
  }

  progressiveWarnings(): string[] {
    return (reviveMaps(this.inner.progressiveWarnings()) ?? []) as string[];
  }

  progressiveTotalHint(): number | undefined {
    const n = this.inner.progressiveTotalHint();
    return typeof n === "number" && Number.isFinite(n) ? n : undefined;
  }

  finishProgressive(): UpdateResult {
    return normalizeUpdate(this.inner.finishProgressive());
  }

  setParams(params: ParamMap): UpdateResult {
    return normalizeUpdate(this.inner.setParams(JSON.stringify(params)));
  }

  patchParams(params: ParamMap): UpdateResult {
    return normalizeUpdate(this.inner.patchParams(JSON.stringify(params)));
  }

  /**
   * Store group-scoped custom-property overrides without re-evaluating.
   * Call `setParams` / `evaluate` afterward. No-op on older WASM builds.
   */
  replaceScopedParams(scoped: Record<string, ParamMap>): void {
    if (typeof this.inner.replaceScopedParams !== "function") return;
    this.inner.replaceScopedParams(JSON.stringify(scoped));
  }

  /**
   * Store nested-recipe animation samples without re-evaluating.
   * No-op on older WASM builds (nested recipes stay at DOM defaults).
   */
  replaceNestedAnimParams(
    external: Record<string, ParamMap>,
    scoped: Record<string, Record<string, ParamMap>> = {}
  ): void {
    if (typeof this.inner.replaceNestedAnimParams !== "function") return;
    this.inner.replaceNestedAnimParams(
      JSON.stringify(external),
      JSON.stringify(scoped)
    );
  }

  /** Replace group-scoped overrides and re-evaluate (null if WASM lacks API). */
  setScopedParams(scoped: Record<string, ParamMap>): UpdateResult | null {
    if (typeof this.inner.setScopedParams !== "function") return null;
    return normalizeUpdate(this.inner.setScopedParams(JSON.stringify(scoped)));
  }

  clearParam(name: string): UpdateResult | null {
    if (typeof this.inner.clearParam !== "function") return null;
    return normalizeUpdate(this.inner.clearParam(name));
  }

  evaluate(): UpdateResult | null {
    if (typeof this.inner.evaluate !== "function") return null;
    return normalizeUpdate(this.inner.evaluate());
  }

  /**
   * Declared custom properties from the document (`external` = `:root` direct literals).
   * Empty array when WASM lacks the export.
   */
  declaredParams(): import("./params.js").DeclaredParam[] {
    if (typeof this.inner.declaredParams !== "function") return [];
    const raw = reviveMaps(this.inner.declaredParams());
    return Array.isArray(raw)
      ? (raw as import("./params.js").DeclaredParam[])
      : [];
  }

  setModel(model?: string): UpdateResult {
    return normalizeUpdate(this.inner.setModel(model ?? undefined));
  }

  setExtraDefs(ids: string[]): UpdateResult {
    return normalizeUpdate(
      this.inner.setExtraDefs(JSON.stringify(ids.filter(Boolean)))
    );
  }

  setRetainInactive(retain: boolean): UpdateResult {
    return normalizeUpdate(this.inner.setRetainInactive(retain));
  }

  /** Full sync reload (parse + evaluate). Prefer progressive for large docs. */
  reload(svgText: string): UpdateResult {
    const update = normalizeUpdate(this.inner.reload(svgText));
    this.source = svgText;
    return update;
  }

  /**
   * Resolve an attribute string in the document-root param scope (metadata hosts).
   * Returns null if the WASM build has no `resolveAttr`.
   */
  resolveAttr(
    raw: string
  ): { ok: true; value: unknown } | { ok: false; warning: string } | null {
    if (typeof this.inner.resolveAttr !== "function") return null;
    try {
      const rawResult = reviveMaps(this.inner.resolveAttr(raw));
      if (!rawResult || typeof rawResult !== "object") return null;
      const o = rawResult as Record<string, unknown>;
      if (o.ok === true) return { ok: true, value: o.value };
      if (o.ok === false) {
        return {
          ok: false,
          warning: typeof o.warning === "string" ? o.warning : "resolve failed",
        };
      }
      return null;
    } catch (e) {
      return {
        ok: false,
        warning: e instanceof Error ? e.message : "resolveAttr threw",
      };
    }
  }

  dispose(): void {
    try {
      this.inner.free();
    } catch {
      /* already freed */
    }
  }
}

export type OptimizeXmlResult = {
  xml: string;
  changed: boolean;
  stats: Record<string, number>;
};

/** Optimize document XML (null if WASM build lacks `optimizeXml`). */
export async function optimizeXml(
  input: string,
  options?: Record<string, boolean>
): Promise<OptimizeXmlResult | null> {
  await initWasm();
  const p = requirePkg();
  if (typeof p.optimizeXml !== "function") return null;
  const raw = p.optimizeXml(
    input,
    options ? JSON.stringify(options) : undefined
  );
  return JSON.parse(raw) as OptimizeXmlResult;
}

/** Pretty DOM round-trip serialize (null if WASM lacks `serializeXml`). */
export async function serializeXml(input: string): Promise<string | null> {
  await initWasm();
  const p = requirePkg();
  if (typeof p.serializeXml !== "function") return null;
  const raw = JSON.parse(p.serializeXml(input)) as { xml?: string };
  return typeof raw.xml === "string" ? raw.xml : null;
}

export type OpenedSvg3dxPackage = {
  mainXml: string;
  assetPaths: string[];
  assetBytes: (path: string) => Uint8Array | undefined;
  write: () => Uint8Array;
  dispose: () => void;
};

function wrapPackageHandle(h: WasmPackageHandle): OpenedSvg3dxPackage {
  return {
    mainXml: h.mainXml,
    assetPaths: h.assetPaths(),
    assetBytes: (path) => h.assetBytes(path),
    write: () => h.write(),
    dispose: () => {
      try {
        h.free?.();
      } catch {
        /* already freed */
      }
    },
  };
}

/** Open a `.svg3dxz` ZIP (null if WASM lacks the export). */
export async function openSvg3dxz(
  data: Uint8Array | ArrayBuffer
): Promise<OpenedSvg3dxPackage | null> {
  await initWasm();
  const p = requirePkg();
  if (typeof p.openSvg3dxz !== "function") return null;
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  return wrapPackageHandle(p.openSvg3dxz(bytes));
}

/** Open standalone `.svg3dx` UTF-8 or `.svg3dxz` ZIP by bytes + filename hint. */
export async function openDocumentBytes(
  data: Uint8Array | ArrayBuffer,
  hint?: string
): Promise<OpenedSvg3dxPackage | null> {
  await initWasm();
  const p = requirePkg();
  if (typeof p.openDocumentBytes !== "function") return null;
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  return wrapPackageHandle(p.openDocumentBytes(bytes, hint ?? undefined));
}

/** Build a `.svg3dxz` package (null if WASM lacks the builder). */
export async function createSvg3dxzPackage(
  mainXml: string,
  assets: Record<string, Uint8Array> = {}
): Promise<Uint8Array | null> {
  await initWasm();
  const p = requirePkg();
  if (typeof p.Svg3dxPackageBuilder !== "function") return null;
  const builder = new p.Svg3dxPackageBuilder(mainXml);
  try {
    for (const [path, bytes] of Object.entries(assets)) {
      builder.setAsset(path, bytes);
    }
    return builder.write();
  } finally {
    try {
      builder.free?.();
    } catch {
      /* already freed */
    }
  }
}
