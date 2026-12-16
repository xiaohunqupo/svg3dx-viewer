import type { EvaluationResult, GeometryInstruction } from "../types.js";
import type { ClockTrack } from "./runtime.js";
import type { AnimationDesc } from "./types.js";

/**
 * Flatten root + nested recipe animations onto one shared-clock track list.
 * Nested entries are deduped by recipe URL (fingerprint map may repeat URLs).
 */
export function collectClockTracks(result: EvaluationResult): ClockTrack[] {
  const tracks: ClockTrack[] = [];
  for (const desc of (result.animations ?? []) as AnimationDesc[]) {
    tracks.push({ sourceUrl: null, desc });
  }

  const hrefByKey = nestedHrefByKey(result.instructions);
  const seenUrls = new Set<string>();
  const nested = result.nested ?? {};
  for (const [key, nestedResult] of Object.entries(nested)) {
    const url =
      hrefByKey.get(key) ?? urlFromNestedKey(key);
    if (!url || seenUrls.has(url)) continue;
    const descs = (nestedResult.animations ?? []) as AnimationDesc[];
    if (!descs.length) continue;
    seenUrls.add(url);
    for (const desc of descs) {
      tracks.push({ sourceUrl: url, desc });
    }
  }
  return tracks;
}

function nestedHrefByKey(
  instructions: GeometryInstruction[]
): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (insts: GeometryInstruction[]) => {
    for (const inst of insts) {
      if (inst.type === "svg3dx_ref") {
        out.set(inst.nested_key, inst.href);
      } else if (inst.type === "group" && inst.children?.length) {
        walk(inst.children);
      } else if (inst.type === "bool_op" && inst.operands?.length) {
        walk(inst.operands);
      }
    }
  };
  walk(instructions);
  return out;
}

/** Fingerprint is `url|model|…` — URL is the first segment. */
function urlFromNestedKey(key: string): string {
  const i = key.indexOf("|");
  return i < 0 ? key : key.slice(0, i);
}
