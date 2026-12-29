import type { ParamMap } from "./wasm.js";

/** First number in a dimension caption, ignoring prefixes such as Ø / R / ⌒. */
export function parseDimensionMeasure(text: string): number | null {
  const m = text.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export interface DimensionCaptionParts {
  prefix: string;
  measure: string;
  suffix: string;
}

/**
 * Split a caption into the auto prefix / unit and the editable number.
 * `Ø 80` → prefix `Ø `, measure `80`; `90°` → measure `90`, suffix `°`.
 */
export function splitDimensionCaption(text: string): DimensionCaptionParts | null {
  const m = text.match(/-?\d+(?:\.\d+)?/);
  if (!m || m.index === undefined) return null;
  return {
    prefix: text.slice(0, m.index),
    measure: m[0],
    suffix: text.slice(m.index + m[0].length),
  };
}

export function bareParamName(tag: string): string {
  return tag.trim().replace(/^--/, "");
}

function paramValue(params: ParamMap, name: string): number | null {
  const raw = params[name] ?? params[`--${name}`];
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim() && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  return null;
}

/**
 * Parameter driven by a dimension plate.
 * Only a badge that names a live param (`L` or `--L`) can write back.
 */
export function dimensionDriveParam(
  tag: string,
  params: ParamMap
): string | null {
  const fromTag = bareParamName(tag);
  if (fromTag && paramValue(params, fromTag) !== null) return fromTag;
  return null;
}

/** Scale the driving param so the measured caption follows the edited value. */
export function scaledParamValue(
  oldParam: number,
  oldMeasure: number,
  newMeasure: number
): number | null {
  if (![oldParam, oldMeasure, newMeasure].every((n) => Number.isFinite(n))) {
    return null;
  }
  if (Math.abs(oldMeasure) < 1e-12) return null;
  return oldParam * (newMeasure / oldMeasure);
}

export function formatParamNumber(n: number): string {
  const rounded = Math.round(n * 1e6) / 1e6;
  return String(rounded);
}

export function currentParamNumber(params: ParamMap, name: string): number | null {
  return paramValue(params, name);
}
