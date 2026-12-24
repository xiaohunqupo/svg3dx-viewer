/** Mirrors svg3dx-core JSON output (serde). */

export type Value = number | number[] | boolean | string | Value[] | { [k: string]: Value };

export interface EvaluationResult {
  instructions: GeometryInstruction[];
  models: ModelDesc[];
  /** Document-defined materials from `<s3dx:materials>` (built-ins are host-side). */
  materials?: MaterialDesc[];
  /** Document-defined textures from `<s3dx:textures>`. */
  textures?: TextureDesc[];
  /** Document-defined fonts from `<s3dx:fonts>`. */
  fonts?: FontDesc[];
  active_model: string | null;
  warnings: string[];
  /** SMIL-shaped animation descriptors (draft 0.2 §10). */
  animations?: import("./animation/types.js").AnimationDesc[];
  /**
   * Nested `<s3dx:svg3dx>` evaluation results keyed by fingerprint
   * (`href|model|params…`). Parent tree holds opaque `svg3dx_ref` leaves only.
   */
  nested?: Record<string, EvaluationResult>;
}

/** Mirrors svg3dx-core `EvalPhase`. */
export type EvalPhase = "evaluating" | "done";

/** One progressive evaluation batch from core. */
export interface EvalBatch {
  instructions: GeometryInstruction[];
  group_id: string | null;
  index: number;
  total_hint: number | null;
  phase: EvalPhase;
}

export type NodeChangeKind = "added" | "removed" | "updated";

export interface ChangeFields {
  params: boolean;
  transform: boolean;
  styles: boolean;
  structure: boolean;
}

export interface NodeChange {
  node_id: string;
  kind: NodeChangeKind;
  instruction: GeometryInstruction | null;
  fields: ChangeFields;
}

/** Mirrors svg3dx-core `UpdateResult` (session diffs). */
export interface UpdateResult {
  revision: number;
  result: EvaluationResult;
  changes: NodeChange[];
  changed_params: string[];
  params: Record<string, Value>;
}

export interface MaterialDesc {
  id: string;
  /** RGBA sRGB, typically ∈ [0,1]. */
  color: [number, number, number, number] | number[];
  metalness: number;
  roughness: number;
  emissive?: [number, number, number] | number[];
  emissive_intensity?: number;
  ior?: number;
  transmission?: number;
  thickness?: number;
  clearcoat?: number;
  clearcoat_roughness?: number;
  occlusion?: number;
  normal_scale?: [number, number] | number[];
  color_map?: string | null;
  metalness_map?: string | null;
  roughness_map?: string | null;
  emissive_map?: string | null;
  normal_map?: string | null;
  occlusion_map?: string | null;
  orm_map?: string | null;
}

export interface FontDesc {
  family: string;
  href?: string | null;
  valid?: boolean;
}

export interface TextureDesc {
  id: string;
  fn_name: string;
  href?: string | null;
  resolution?: number;
  wrap?: string;
  offset?: [number, number] | number[];
  repeat?: [number, number] | number[];
  rotation?: number;
  color_space?: string | null;
  params?: Record<string, string>;
  valid?: boolean;
}

export interface ModelDesc {
  id: string;
  mode: string;
  active: boolean;
  transform: { m: number[] };
  uses: { group_id: string; transform: { m: number[] } }[];
}

export type GeometryInstruction =
  | {
      type: "primitive";
      node_id: string;
      /** XML `id` when present (animateTransform / pick). */
      id?: string | null;
      kind: string;
      params: Record<string, Value>;
      styles: Record<string, Value>;
      transform: { m: number[] };
    }
  | {
      type: "bool_op";
      node_id: string;
      op: "union" | "subtract" | "intersect";
      styles: Record<string, Value>;
      operands: GeometryInstruction[];
      transform: { m: number[] };
    }
  | {
      type: "instance";
      node_id: string;
      group_id: string;
      styles: Record<string, Value>;
      transform: { m: number[] };
    }
  | {
      type: "group";
      node_id: string;
      id: string | null;
      styles: Record<string, Value>;
      children: GeometryInstruction[];
      transform: { m: number[] };
      /** Present when evaluation retained a skipped condition branch. */
      inactive?: boolean;
    }
  | {
      /** Opaque nested recipe reference (`<s3dx:svg3dx>`). */
      type: "svg3dx_ref";
      node_id: string;
      id?: string | null;
      href: string;
      model: string;
      nested_key: string;
      styles: Record<string, Value>;
      transform: { m: number[] };
    };

