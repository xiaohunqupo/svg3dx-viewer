import type { Object3D } from "three";
import type { EvaluationResult, GeometryInstruction } from "./types.js";

/**
 * Host extension points for scene construction.
 * Inactive condition branches (`group.inactive`) are hidden by default in
 * `buildThreeObject`; hosts can stamp extra metadata via `afterObjectBuilt`.
 */
export type SceneBuildHooks = {
  /** Return false to omit an instruction from the scene. Default: accept all. */
  acceptInstruction?: (inst: GeometryInstruction) => boolean;
  /** After a non-null Object3D is built from an instruction. */
  afterObjectBuilt?: (obj: Object3D, inst: GeometryInstruction) => void;
  /** After a glTF asset is attached under its placeholder. */
  afterGltfHydrated?: (placeholder: Object3D, instance: Object3D) => void;
  /**
   * Resolve a nested `<s3dx:svg3dx>` evaluation by fingerprint key
   * (`EvaluationResult.nested`). Required to expand `svg3dx_ref` leaves.
   */
  resolveNested?: (nestedKey: string) => EvaluationResult | undefined;
};
