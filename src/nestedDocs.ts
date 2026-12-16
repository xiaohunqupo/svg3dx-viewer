/**
 * Host-side loading of nested `<s3dx:svg3dx>` recipe XML for EvalOptions.nested_documents.
 * Core only accepts a path→XML map; relative hrefs are resolved like glTF assets.
 */

import type { GltfAssetUrlMap } from "./gltf.js";
import { resolveGltfUrl } from "./gltf.js";

/** Match `<s3dx:svg3dx … href="…">` / `<svg3dx href="…">` (draft 0.2). */
const SVG3DX_HREF_RE =
  /<(?:[\w.-]+:)?svg3dx\b[^>]*?\bhref\s*=\s*(["'])([^"']+)\1/gi;

const MAX_NEST_DOCS = 64;

function joinDocRelative(baseDocPath: string, rel: string): string {
  const clean = rel.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!baseDocPath) return clean;
  const slash = baseDocPath.lastIndexOf("/");
  const parent = slash >= 0 ? baseDocPath.slice(0, slash) : "";
  if (!parent) return clean;
  return `${parent}/${clean}`;
}

function scanSvg3dxHrefs(xml: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  SVG3DX_HREF_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SVG3DX_HREF_RE.exec(xml))) {
    const href = (m[2] ?? "").trim();
    if (!href || seen.has(href)) continue;
    seen.add(href);
    out.push(href);
  }
  return out;
}

function isForbiddenHref(href: string): boolean {
  const lower = href.toLowerCase();
  if (!href) return true;
  if (href.startsWith("#") && !href.includes("/")) return true;
  if (lower.startsWith("data:")) return true;
  if (lower.endsWith(".svg3dxz")) return true;
  if (/^(https?:|blob:|file:|\/\/)/i.test(href)) return true;
  if (href.split("/").includes("..")) return true;
  return false;
}

async function loadRecipeText(
  path: string,
  documentBaseUrl: string | undefined,
  assetUrls: GltfAssetUrlMap | undefined
): Promise<string | null> {
  const url = resolveGltfUrl(path, documentBaseUrl, assetUrls);
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * Recursively collect nested recipe XML for every `<s3dx:svg3dx href>` reachable
 * from `rootXml`. Keys are root-relative paths (same as core NestCtx).
 */
export async function collectNestedDocuments(
  rootXml: string,
  options: {
    documentBaseUrl?: string;
    assetUrls?: GltfAssetUrlMap;
  } = {}
): Promise<Record<string, string>> {
  const docs: Record<string, string> = {};
  const queue: { docPath: string; xml: string }[] = [
    { docPath: "", xml: rootXml },
  ];
  const queued = new Set<string>();

  while (queue.length && Object.keys(docs).length < MAX_NEST_DOCS) {
    const item = queue.shift()!;
    for (const href of scanSvg3dxHrefs(item.xml)) {
      if (isForbiddenHref(href)) continue;
      const childPath = joinDocRelative(item.docPath, href);
      if (docs[childPath] != null || queued.has(childPath)) continue;
      queued.add(childPath);
      const text = await loadRecipeText(
        childPath,
        options.documentBaseUrl,
        options.assetUrls
      );
      if (text == null) {
        console.warn(
          `[svg3dx-viewer] s3dx:svg3dx failed to load '${childPath}'`
        );
        continue;
      }
      docs[childPath] = text;
      if (Object.keys(docs).length >= MAX_NEST_DOCS) break;
      queue.push({ docPath: childPath, xml: text });
    }
  }

  return docs;
}
