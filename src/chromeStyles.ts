/** Shared overlay chrome tokens (Model / Params bars). Hosts can override via CSS vars. */
const STYLE_ID = "svg3dx-viewer-chrome-styles";

/**
 * Stable root class for chrome CSS scope.
 * `createViewer` puts this on an owned child inside the host container;
 * `ParamPanel` still carries it on its own element.
 */
export const VIEWER_ROOT_CLASS = "svg3dx-viewer-root";

const CSS = `
.${VIEWER_ROOT_CLASS} .svg3dx-params-bar,
.${VIEWER_ROOT_CLASS} .svg3dx-display-mode-bar,
.${VIEWER_ROOT_CLASS} .svg3dx-annotation-bar,
.${VIEWER_ROOT_CLASS} .svg3dx-gltf-chrome-bar,
.${VIEWER_ROOT_CLASS} .svg3dx-settings-bar__frame {
  background: var(--svg3dx-chrome-bg, rgba(255, 255, 255, 0.92));
  border: 1px solid var(--svg3dx-chrome-border, #c5ced8);
  border-radius: 6px;
  box-shadow: 0 1px 2px var(--svg3dx-chrome-shadow, rgba(15, 23, 42, 0.06));
  font: 12px/1.3 system-ui, sans-serif;
  color: var(--svg3dx-chrome-fg, #1f2937);
}

.${VIEWER_ROOT_CLASS} .svg3dx-label-plate,
.${VIEWER_ROOT_CLASS} .svg3dx-dim-plate {
  position: absolute;
  left: 0;
  top: 0;
  align-items: center;
  gap: 4px;
  padding: 1px 6px 1px 2px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid #c5ced8;
  font: 12px/1.3 system-ui, sans-serif;
  color: #1f2937;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.${VIEWER_ROOT_CLASS} .svg3dx-dim-plate {
  padding: 1px 6px 1px 2px;
  background: #1f4b99;
  border-color: #1f4b99;
  color: #fff;
}
.${VIEWER_ROOT_CLASS} .svg3dx-dim-plate .svg3dx-label-badge {
  min-width: 0;
  padding: 0 1px;
  background: transparent;
  border-color: transparent;
  color: inherit;
  font-weight: 600;
  font-size: inherit;
}
.${VIEWER_ROOT_CLASS} .svg3dx-dim-plate .svg3dx-label-badge.is-driven {
  min-width: 1.4em;
  padding: 0 4px;
  background: transparent;
  border-color: rgba(255, 255, 255, 0.88);
  color: inherit;
  font-weight: 700;
}
.${VIEWER_ROOT_CLASS} .svg3dx-dim-affix {
  user-select: none;
}
.${VIEWER_ROOT_CLASS} .svg3dx-dim-edit {
  width: 4.5em;
  min-width: 3em;
  border: 0;
  border-radius: 3px;
  padding: 0 4px;
  background: #fff;
  color: #1f2937;
  font: inherit;
}
.${VIEWER_ROOT_CLASS} .svg3dx-annotation-ink {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}

@media print {
  .${VIEWER_ROOT_CLASS} .svg3dx-params-bar,
  .${VIEWER_ROOT_CLASS} .svg3dx-display-mode-bar,
  .${VIEWER_ROOT_CLASS} .svg3dx-annotation-bar,
  .${VIEWER_ROOT_CLASS} .svg3dx-gltf-chrome-bar,
  .${VIEWER_ROOT_CLASS} .svg3dx-settings-bar,
  .${VIEWER_ROOT_CLASS} .svg3dx-settings-bar__frame,
  .${VIEWER_ROOT_CLASS} .svg3dx-model-bar,
  .${VIEWER_ROOT_CLASS} .svg3dx-annotation-overlay {
    display: none !important;
  }
  .${VIEWER_ROOT_CLASS} .svg3dx-annotation-ink {
    display: none !important;
  }
}

.${VIEWER_ROOT_CLASS} .svg3dx-label-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.4em;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 3px;
  color: #fff;
  font-weight: 700;
  font-size: 11px;
  box-sizing: border-box;
}

.${VIEWER_ROOT_CLASS} .svg3dx-model-bar {
  font: 12px/1.3 system-ui, sans-serif;
  color: var(--svg3dx-chrome-fg, #1f2937);
  background: transparent;
  border: 0;
  box-shadow: none;
}

.${VIEWER_ROOT_CLASS} .svg3dx-model-bar select,
.${VIEWER_ROOT_CLASS} .svg3dx-gltf-chrome-bar select,
.${VIEWER_ROOT_CLASS} .svg3dx-params-bar input[type="text"],
.${VIEWER_ROOT_CLASS} .svg3dx-params-bar input[type="number"],
.${VIEWER_ROOT_CLASS} .svg3dx-settings-bar__frame select,
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel input[type="text"],
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel input[type="number"] {
  border: 1px solid var(--svg3dx-chrome-border, #c5ced8);
  border-radius: 4px;
  background: var(--svg3dx-chrome-input-bg, #fff);
  color: inherit;
  font: inherit;
}

.${VIEWER_ROOT_CLASS} .svg3dx-settings-bar__btn:hover,
.${VIEWER_ROOT_CLASS} .svg3dx-settings-bar__row:hover {
  background: var(--svg3dx-chrome-hover, rgba(15, 23, 42, 0.04));
}

.${VIEWER_ROOT_CLASS} .svg3dx-params-bar__body {
  border-top: 1px solid var(--svg3dx-chrome-divider, #e5eaf0);
}

.${VIEWER_ROOT_CLASS} .svg3dx-params-bar__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.75;
}
.${VIEWER_ROOT_CLASS} .svg3dx-params-bar__icon-btn:hover {
  opacity: 1;
  background: var(--svg3dx-chrome-hover, rgba(15, 23, 42, 0.04));
}
.${VIEWER_ROOT_CLASS} .svg3dx-params-bar__icon-btn svg {
  display: block;
  width: 14px;
  height: 14px;
  pointer-events: none;
}

.${VIEWER_ROOT_CLASS} .svg3dx-kernel-host {
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--svg3dx-kernel-bg, transparent);
}

.${VIEWER_ROOT_CLASS} .svg3dx-kernel-host > svg {
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  flex: 0 0 auto;
}

.${VIEWER_ROOT_CLASS} .svg3dx-load-progress {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  z-index: 100;
  pointer-events: none;
  opacity: 0;
  overflow: hidden;
  background: var(--svg3dx-progress-track, rgba(15, 23, 42, 0.12));
  transition: opacity 100ms ease;
}
.${VIEWER_ROOT_CLASS} .svg3dx-load-progress--visible {
  opacity: 1;
}
.${VIEWER_ROOT_CLASS} .svg3dx-load-progress__fill {
  height: 100%;
  width: 100%;
  transform-origin: left center;
  transform: scaleX(0);
  background: var(--svg3dx-progress-fill, var(--td-brand-color, #0052d9));
  transition: transform 90ms linear;
}
.${VIEWER_ROOT_CLASS} .svg3dx-load-progress--indeterminate .svg3dx-load-progress__fill {
  width: 35%;
  transform: none;
  animation: svg3dx-load-progress-slide 0.85s ease-in-out infinite;
}

/* ParamPanel always carries VIEWER_ROOT_CLASS on the same element. */
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  font: 13px/1.4 system-ui, sans-serif;
  color: var(--svg3dx-chrome-fg, #1f2937);
}
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel .svg3dx-param-panel__row {
  display: grid;
  grid-template-columns: 7rem 1fr;
  gap: 0.5rem;
  align-items: center;
}
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel .svg3dx-param-panel__name {
  font-weight: 600;
}
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel .svg3dx-param-panel__empty {
  opacity: 0.6;
}
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel input[type="text"],
.${VIEWER_ROOT_CLASS}.svg3dx-param-panel input[type="number"] {
  padding: 0.25rem 0.4rem;
}

@keyframes svg3dx-load-progress-slide {
  0% { transform: translateX(-120%); }
  100% { transform: translateX(320%); }
}

/* First-person walk control legend (bottom center). */
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints {
  position: absolute;
  left: 50%;
  /* Match viewport chrome inset (left/right bars use 10px). */
  bottom: 10px;
  transform: translateX(-50%) translateY(8px);
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  z-index: 40;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 120ms ease, transform 120ms ease, visibility 120ms;
  font: 11px/1.2 system-ui, "Segoe UI", sans-serif;
  color: var(--svg3dx-chrome-fg, #1f2937);
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints--visible {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__cluster,
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__wasd,
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__speed-jump {
  display: grid;
  gap: 4px;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__wasd {
  grid-template-columns: repeat(3, 36px);
  grid-template-rows: 36px 36px;
  grid-template-areas:
    "q w ."
    "a s d";
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key--q { grid-area: q; }
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key--w { grid-area: w; }
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key--a { grid-area: a; }
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key--s { grid-area: s; }
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key--d { grid-area: d; }
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__cluster {
  grid-template-columns: 36px;
  grid-template-rows: 36px 36px;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__speed-jump {
  grid-template-columns: 64px;
  grid-template-rows: 36px 36px;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 36px;
  min-height: 36px;
  width: 36px;
  height: 36px;
  padding: 2px 3px;
  border: 1px solid var(--svg3dx-chrome-border, #c5ced8);
  border-radius: 6px;
  background: var(--svg3dx-chrome-bg, rgba(255, 255, 255, 0.92));
  box-shadow: 0 1px 2px var(--svg3dx-chrome-shadow, rgba(15, 23, 42, 0.06));
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key--wide {
  width: 64px;
  min-width: 64px;
  height: 36px;
  min-height: 36px;
  padding-left: 6px;
  padding-right: 6px;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__speeds {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  align-self: stretch;
  width: 100%;
  gap: 0.2em;
  letter-spacing: 0;
  box-sizing: border-box;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__digit {
  font-weight: 700;
  opacity: 0.55;
  transition: opacity 100ms ease, color 100ms ease;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__digit--active {
  opacity: 1;
  color: var(--svg3dx-chrome-accent-fg, #1d4ed8);
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__digit-gap {
  display: none;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__key--mouse {
  width: 56px;
  min-width: 56px;
  min-height: 76px;
  height: 76px;
  gap: 4px;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__code {
  font-weight: 700;
  font-size: 11px;
  letter-spacing: 0.02em;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: inherit;
  line-height: 0;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__icon svg {
  display: block;
}
.${VIEWER_ROOT_CLASS} .svg3dx-walk-hints__label {
  font-size: 9px;
  opacity: 0.78;
  white-space: nowrap;
}
`;

/** Inject / refresh chrome CSS; safe to call from multiple widgets. */
export function ensureChromeStyles(): void {
  if (typeof document === "undefined") return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = CSS;
}
