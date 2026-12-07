/** Shared overlay chrome tokens (Model / Params bars). Hosts can override via CSS vars. */
const STYLE_ID = "svg3dx-viewer-chrome-styles";

/** Stable root class added to the `createViewer` container / standalone ParamPanel. */
export const VIEWER_ROOT_CLASS = "svg3dx-viewer-root";

const CSS = `
.${VIEWER_ROOT_CLASS} .svg3dx-params-bar,
.${VIEWER_ROOT_CLASS} .svg3dx-display-mode-bar,
.${VIEWER_ROOT_CLASS} .svg3dx-settings-bar__frame {
  background: var(--svg3dx-chrome-bg, rgba(255, 255, 255, 0.92));
  border: 1px solid var(--svg3dx-chrome-border, #c5ced8);
  border-radius: 6px;
  box-shadow: 0 1px 2px var(--svg3dx-chrome-shadow, rgba(15, 23, 42, 0.06));
  font: 12px/1.3 system-ui, sans-serif;
  color: var(--svg3dx-chrome-fg, #1f2937);
}

.${VIEWER_ROOT_CLASS} .svg3dx-model-bar {
  font: 12px/1.3 system-ui, sans-serif;
  color: var(--svg3dx-chrome-fg, #1f2937);
  background: transparent;
  border: 0;
  box-shadow: none;
}

.${VIEWER_ROOT_CLASS} .svg3dx-model-bar select,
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
