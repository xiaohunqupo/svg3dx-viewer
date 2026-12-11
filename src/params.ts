import type { EvaluationResult } from "./types.js";
import type { ParamMap } from "./wasm.js";

export interface ParamDesc {
  name: string;
  value: string | number | boolean;
  /** Inferred from current value */
  kind: "number" | "boolean" | "string" | "vector";
}

/** Collect editable external-style params from current values + optional seed map. */
export function listParams(
  current: ParamMap,
  result?: EvaluationResult | null
): ParamDesc[] {
  const names = new Set<string>(Object.keys(current));
  // Heuristic: surface common CSS custom props mentioned in warnings is too weak;
  // host should seed params. Also expose model id as read-only context separately.
  void result;

  return [...names].sort().map((name) => {
    const value = current[name];
    return { name, value, kind: kindOf(value) };
  });
}

const NUM_LIT =
  "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";

function kindOf(v: string | number | boolean): ParamDesc["kind"] {
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "number") return "number";
  if (
    typeof v === "string" &&
    new RegExp(`^${NUM_LIT}(?:\\s+${NUM_LIT})+$`).test(v.trim())
  ) {
    return "vector";
  }
  return "string";
}

/** CSS Values L4 math funcs + calc — keep in sync with svg3dx-core `MATH_FUNCS`. */
const MATH_FUNCS = [
  "calc",
  "min",
  "max",
  "clamp",
  "round",
  "mod",
  "rem",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan2",
  "atan",
  "pow",
  "sqrt",
  "hypot",
  "log",
  "exp",
  "abs",
  "sign",
] as const;

function nameBoundaryAt(s: string, i: number): boolean {
  if (i <= 0) return true;
  const prev = s[i - 1]!;
  if (/[a-z0-9_]/i.test(prev)) return false;
  if (prev === "-") {
    if (i >= 2) {
      const before = s[i - 2]!;
      if (/[a-z0-9_]/i.test(before) || before === "-") return false;
    }
    return true; // unary `-sin(`
  }
  return true;
}

function isDirectParamValue(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  const names = ["var", ...MATH_FUNCS];
  for (const name of names) {
    let from = 0;
    while (from < lower.length) {
      const i = lower.indexOf(name + "(", from);
      if (i < 0) break;
      if (nameBoundaryAt(lower, i)) return false;
      from = i + 1;
    }
  }
  return true;
}

/** Strip CSS block comments so `}` inside them does not truncate `:root` bodies. */
function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Read `:root` direct literals (external-param whitelist / UI seed).
 * Later `:root` blocks override earlier ones (matches core `parse_style_block`).
 * These are DOM defaults — not host overrides. Spec §2.3: only
 * explicitly supplied external params outrank animation samples.
 */
export function extractStyleParams(svgText: string): ParamMap {
  const out: ParamMap = {};
  const cleaned = stripCssComments(svgText);
  const rootBlock = /:root\s*\{([^}]*)\}/gi;
  let block: RegExpExecArray | null;
  while ((block = rootBlock.exec(cleaned))) {
    const body = block[1] ?? "";
    const re = /--([A-Za-z_][\w-]*)\s*:\s*([^;]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body))) {
      const name = m[1]!;
      const raw = m[2]!.trim();
      if (!isDirectParamValue(raw)) continue;
      // Later declarations win (same as core).
      out[name] = parseLiteral(raw);
    }
  }
  return out;
}

/** Mirrors wasm `ParamDesc` (serde: `default`, not `value`). */
export type DeclaredParam = {
  name: string;
  external: boolean;
  /** Core field name. */
  default?: unknown;
  /** Older / hand-rolled alias. */
  value?: unknown;
  sources?: string[];
};

function declaredLiteral(
  raw: unknown
): string | number | boolean | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (
    typeof raw === "string" ||
    typeof raw === "number" ||
    typeof raw === "boolean"
  ) {
    return raw;
  }
  // Value::Vector → number[] after reviveMaps; keep space-separated (CSS / core).
  if (Array.isArray(raw) || ArrayBuffer.isView(raw)) {
    const arr = raw as ArrayLike<unknown>;
    const nums: number[] = [];
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      if (typeof x === "number" && Number.isFinite(x)) nums.push(x);
    }
    if (nums.length === 0) return undefined;
    if (nums.length === 1) return nums[0];
    return nums.join(" ");
  }
  return undefined;
}

/**
 * Seed external params from a session's `declaredParams()` (preferred over
 * regex when WASM is available). Falls back to `extractStyleParams`.
 */
export function seedParamsFromDeclared(
  declared: DeclaredParam[],
  fallbackSvg?: string
): ParamMap {
  const out: ParamMap = {};
  for (const d of declared) {
    if (!d.external) continue;
    const lit = declaredLiteral(d.default ?? d.value);
    if (lit === undefined) continue;
    out[d.name] = lit;
  }
  if (Object.keys(out).length > 0 || !fallbackSvg) return out;
  return extractStyleParams(fallbackSvg);
}

export function paramValuesEqual(
  a: string | number | boolean | undefined,
  b: string | number | boolean | undefined
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (typeof a === "number" && typeof b === "number") return a === b;
  return String(a) === String(b);
}

/**
 * Drop overrides whose keys left the `:root` whitelist (after document edit).
 */
export function pruneOverridesToSeed(
  overrides: ParamMap,
  seed: ParamMap
): ParamMap {
  const out: ParamMap = {};
  for (const [k, v] of Object.entries(overrides)) {
    if (k in seed) out[k] = v;
  }
  return out;
}

/**
 * ParamsBar / ParamPanel emit the full display map. Keep only values that
 * differ from the DOM seed so animation can still drive unpinned keys.
 */
export function externalOverridesFromDisplay(
  display: ParamMap,
  seed: ParamMap
): ParamMap {
  const out: ParamMap = {};
  for (const [k, v] of Object.entries(display)) {
    if (!(k in seed)) continue;
    if (!paramValuesEqual(v, seed[k])) out[k] = v;
  }
  return out;
}

function parseLiteral(raw: string): string | number | boolean {
  if (/^true$/i.test(raw)) return true;
  if (/^false$/i.test(raw)) return false;
  // Spec §2.4: optional sign + scientific notation (e.g. `1e-3`, `-2.5E+1`).
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

