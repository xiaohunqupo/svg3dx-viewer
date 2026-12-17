/**
 * Whether `el` is CSS-presented for WebGL (ancestors not `display:none` /
 * `visibility:hidden`, and the document tab is visible).
 *
 * IntersectionObserver still reports intersecting under `visibility:hidden`,
 * so hosts that warm-mount with that pattern need this check instead.
 */
export function isCssPresented(el: Element | null | undefined): boolean {
  if (!el || typeof document === "undefined") return false;
  if (document.visibilityState === "hidden") return false;
  let node: Element | null = el;
  while (node) {
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    node = node.parentElement;
  }
  return true;
}
