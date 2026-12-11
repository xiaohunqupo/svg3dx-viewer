import * as THREE from "three";
import type { Value } from "./types.js";

/** Flatten nested number lists / TypedArrays from core Value JSON. */
export function flattenNumbers(v: Value | undefined): number[] {
  if (v == null) return [];
  if (typeof v === "number") return [v];
  // Plain arrays, or TypedArray from serde-wasm-bindgen Vec<f64>
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const arr = v as ArrayLike<unknown>;
    const out: number[] = [];
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      if (typeof x === "number") out.push(x);
      else if (Array.isArray(x) || ArrayBuffer.isView(x)) {
        const inner = x as ArrayLike<unknown>;
        for (let j = 0; j < inner.length; j++) {
          const y = inner[j];
          if (typeof y === "number") out.push(y);
        }
      }
    }
    return out;
  }
  if (typeof v === "object" && v !== null && "points" in v) {
    return flattenNumbers((v as { points?: Value }).points);
  }
  return [];
}

/** Flat number list → Vector3[] (ignores trailing incomplete triples). */
export function pointsFromValue(v: Value | undefined): THREE.Vector3[] {
  const flat = flattenNumbers(v);
  const out: THREE.Vector3[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) {
    out.push(new THREE.Vector3(flat[i]!, flat[i + 1]!, flat[i + 2]!));
  }
  return out;
}
