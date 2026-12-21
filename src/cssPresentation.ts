/**
 * Whether `el` is CSS-presented for WebGL (ancestors not `display:none` /
 * `visibility:hidden`).
 *
 * IntersectionObserver still reports intersecting under `visibility:hidden`,
 * so hosts that warm-mount with that pattern need this check instead.
 *
 * Document tab visibility is intentionally *not* part of this check. Some
 * hosts (embedded / IDE preview browsers) keep `visibilityState === "hidden"`
 * while the canvas is on screen; treating that as CSS-hidden skipped every
 * paint and left a blank viewport. Tab hide/show is handled separately so a
 * discarded drawing buffer is redrawn on reveal.
 */
export function isCssPresented(el: Element | null | undefined): boolean {
  if (!el || typeof document === "undefined") return false;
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
