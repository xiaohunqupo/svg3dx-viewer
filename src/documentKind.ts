import type { EvaluationResult } from "./types.js";

const S3DX_NS_RE = /urn:s3dx:draft:0\.2/i;

/**
 * Whether the document opts into svg3dx evaluation.
 * Opt-in is binding `urn:s3dx:draft:0.2` on the root.
 */
export function isSvg3dxDocument(svgText: string): boolean {
  if (typeof DOMParser === "undefined") {
    return S3DX_NS_RE.test(svgText);
  }
  const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml");
  if (parsed.querySelector("parsererror")) return false;
  const root = parsed.documentElement;
  if (!root || root.localName.toLowerCase() !== "svg") return false;

  let s3dxUri: string | null = null;
  if (typeof root.lookupNamespaceURI === "function") {
    s3dxUri = root.lookupNamespaceURI("s3dx");
  }
  if (!s3dxUri || !S3DX_NS_RE.test(s3dxUri)) {
    for (const attr of Array.from(root.attributes)) {
      if (
        (attr.name === "xmlns:s3dx" || attr.name.startsWith("xmlns:")) &&
        S3DX_NS_RE.test(attr.value)
      ) {
        s3dxUri = attr.value.trim();
        break;
      }
    }
  }
  return !!(s3dxUri && S3DX_NS_RE.test(s3dxUri));
}

export function emptyEvaluationResult(
  warnings: string[] = []
): EvaluationResult {
  return {
    instructions: [],
    models: [],
    active_model: null,
    warnings,
  };
}
