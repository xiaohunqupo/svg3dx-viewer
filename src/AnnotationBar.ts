import { ensureChromeStyles } from "./chromeStyles.js";
import {
  chromeStrings,
  detectViewerLocale,
  type ViewerLocale,
} from "./chromeLocale.js";

export interface AnnotationBarState {
  labels: boolean;
  dimensions: boolean;
  plates: boolean;
}

export interface AnnotationBarOptions {
  locale?: ViewerLocale;
  onChange?: (state: AnnotationBarState) => void;
}

/** Show / hide camera-facing labels and dimensions when the document has them. */
export class AnnotationBar {
  readonly el: HTMLElement;
  private titleEl: HTMLSpanElement;
  private labelsLabel: HTMLSpanElement;
  private dimsLabel: HTMLSpanElement;
  private platesLabel: HTMLSpanElement;
  private labelsInput: HTMLInputElement;
  private dimsInput: HTMLInputElement;
  private platesInput: HTMLInputElement;
  private onChange?: (state: AnnotationBarState) => void;
  private locale: ViewerLocale;
  private hasLabels = false;
  private hasDimensions = false;

  constructor(parent: HTMLElement, options: AnnotationBarOptions = {}) {
    this.onChange = options.onChange;
    this.locale = options.locale ?? detectViewerLocale();
    ensureChromeStyles();

    this.el = document.createElement("div");
    this.el.className = "svg3dx-annotation-bar";
    this.el.style.cssText = [
      "display:none",
      "align-items:center",
      "flex-wrap:wrap",
      "gap:10px",
      "padding:4px 8px",
      "pointer-events:auto",
      "user-select:none",
      "align-self:flex-start",
    ].join(";");

    this.titleEl = document.createElement("span");
    this.titleEl.style.cssText = "font-weight:600;white-space:nowrap;";

    const labels = this.makeToggle(true);
    this.labelsInput = labels.input;
    this.labelsLabel = labels.labelSpan;
    const dims = this.makeToggle(true);
    this.dimsInput = dims.input;
    this.dimsLabel = dims.labelSpan;
    const plates = this.makeToggle(false);
    this.platesInput = plates.input;
    this.platesLabel = plates.labelSpan;

    for (const type of ["pointerdown", "pointerup", "wheel", "click"] as const) {
      this.el.addEventListener(type, (e) => e.stopPropagation());
    }

    this.el.append(this.titleEl, labels.row, dims.row, plates.row);
    parent.appendChild(this.el);
    this.applyLocale();
  }

  getState(): AnnotationBarState {
    return {
      labels: this.labelsInput.checked,
      dimensions: this.dimsInput.checked,
      plates: this.platesInput.checked,
    };
  }

  setPresence(hasLabels: boolean, hasDimensions: boolean): void {
    this.hasLabels = hasLabels;
    this.hasDimensions = hasDimensions;
    this.labelsInput.parentElement!.style.display = hasLabels ? "inline-flex" : "none";
    this.dimsInput.parentElement!.style.display = hasDimensions ? "inline-flex" : "none";
    this.platesInput.parentElement!.style.display =
      hasLabels || hasDimensions ? "inline-flex" : "none";
    this.el.style.display = hasLabels || hasDimensions ? "flex" : "none";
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
    this.titleEl.textContent = s.annotations;
    this.labelsLabel.textContent = s.labels;
    this.dimsLabel.textContent = s.dimensions;
    this.platesLabel.textContent = s.plates;
  }

  private makeToggle(checked: boolean): {
    row: HTMLElement;
    input: HTMLInputElement;
    labelSpan: HTMLSpanElement;
  } {
    const row = document.createElement("label");
    row.style.cssText =
      "display:inline-flex;align-items:center;gap:4px;cursor:pointer;white-space:nowrap;";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.addEventListener("change", () => this.onChange?.(this.getState()));
    const labelSpan = document.createElement("span");
    row.append(input, labelSpan);
    return { row, input, labelSpan };
  }
}
