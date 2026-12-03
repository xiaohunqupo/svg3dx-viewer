/// <reference types="vite/client" />

declare module "svg3dx-ffi-wasm" {
  export function parse_svg3dx(input: string): unknown;
  export function parse_svg3dx_json(input: string): string;
  export function parse_svg3dx_with_params(
    input: string,
    params_json: string,
    model?: string | null,
    retain_inactive?: boolean | null,
    extra_defs_json?: string | null
  ): unknown;

  export class Svg3dxSession {
    free(): void;
    constructor(input: string);
    static openWith(
      input: string,
      params_json: string,
      model?: string | null
    ): Svg3dxSession;
    static beginOpenProgressive(
      input: string,
      params_json: string,
      model?: string | null,
      retain_inactive?: boolean | null,
      extra_defs_json?: string | null
    ): Svg3dxSession;
    static openWithProgressive(
      input: string,
      params_json: string,
      model: string | null | undefined,
      on_batch: Function
    ): Svg3dxSession;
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
    setModel(model?: string | null): unknown;
    setExtraDefs(extra_defs_json: string): unknown;
    setRetainInactive(retain: boolean): unknown;
    reload(input: string): unknown;
    resolveAttr(raw: string): unknown;
    revision(): bigint;
    lastUpdate(): unknown;
  }

  export default function init(module_or_path?: unknown): Promise<unknown>;
}

declare module "three/addons/controls/OrbitControls.js" {
  import type { Camera, EventDispatcher } from "three";
  export class OrbitControls extends EventDispatcher {
    constructor(object: Camera, domElement?: HTMLElement);
    enableDamping: boolean;
    target: import("three").Vector3;
    update(): boolean;
  }
}
