import { ensureChromeStyles } from "./chromeStyles.js";
import {
  chromeStrings,
  detectViewerLocale,
  type ViewerLocale,
} from "./chromeLocale.js";

const ICON_PLAY =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICON_PAUSE =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';

export type GltfChromeState = {
  visible: boolean;
  showPlay: boolean;
  playing: boolean;
  showMode: boolean;
  mode: string;
};

export interface GltfChromeBarOptions {
  locale?: ViewerLocale;
  onTogglePlay?: () => void;
  onMode?: (mode: string) => void;
}

/**
 * Compact chrome for glTF clip playback and standalone render mode.
 * Hidden unless a clip is bound or the viewport is showing a standalone file.
 */
export class GltfChromeBar {
  readonly el: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly modeSelect: HTMLSelectElement;
  private locale: ViewerLocale;
  private playing = false;
  private onTogglePlay?: () => void;
  private onMode?: (mode: string) => void;

  constructor(parent: HTMLElement, options: GltfChromeBarOptions = {}) {
    this.locale = options.locale ?? detectViewerLocale();
    this.onTogglePlay = options.onTogglePlay;
    this.onMode = options.onMode;
    ensureChromeStyles();

    this.el = document.createElement("div");
    this.el.className = "svg3dx-gltf-chrome-bar";
    this.el.style.cssText = [
      "display:none",
      "align-items:center",
      "gap:8px",
      "padding:4px 8px",
      "pointer-events:auto",
      "user-select:none",
      "align-self:flex-start",
    ].join(";");

    for (const type of ["pointerdown", "pointerup", "wheel", "click"] as const) {
      this.el.addEventListener(type, (e) => e.stopPropagation());
    }

    this.playBtn = document.createElement("button");
    this.playBtn.type = "button";
    this.playBtn.className = "svg3dx-params-bar__icon-btn";
    this.playBtn.addEventListener("click", () => this.onTogglePlay?.());

    this.modeSelect = document.createElement("select");
    this.modeSelect.addEventListener("change", () => {
      this.onMode?.(this.modeSelect.value);
    });

    this.el.append(this.playBtn, this.modeSelect);
    parent.appendChild(this.el);
    this.applyLocale();
  }

  setState(state: GltfChromeState): void {
    this.el.style.display = state.visible ? "flex" : "none";
    this.playBtn.style.display = state.showPlay ? "inline-flex" : "none";
    this.modeSelect.style.display = state.showMode ? "inline-block" : "none";
    this.playing = state.playing;
    const mode =
      state.mode === "wireframe" || state.mode === "hidden-line"
        ? state.mode
        : "solid";
    this.modeSelect.value = mode;
    this.applyLocale();
  }

  setLocale(locale: ViewerLocale): void {
    this.locale = locale;
    this.applyLocale();
  }

  dispose(): void {
    this.el.remove();
  }

  private applyLocale(): void {
    const s = chromeStrings(this.locale);
    this.playBtn.innerHTML = this.playing ? ICON_PAUSE : ICON_PLAY;
    this.playBtn.title = this.playing ? s.gltfClipPause : s.gltfClipPlay;
    this.playBtn.setAttribute(
      "aria-label",
      this.playing ? s.gltfClipPause : s.gltfClipPlay
    );
    const labels: Record<string, string> = {
      solid: s.gltfModeSolid,
      wireframe: s.gltfModeWireframe,
      "hidden-line": s.gltfModeHiddenLine,
    };
    const current = this.modeSelect.value || "solid";
    this.modeSelect.replaceChildren();
    for (const value of ["solid", "wireframe", "hidden-line"]) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = labels[value] ?? value;
      this.modeSelect.appendChild(opt);
    }
    this.modeSelect.value = current;
    this.modeSelect.title = s.display;
  }
}
