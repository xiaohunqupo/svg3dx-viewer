import { ensureChromeStyles, VIEWER_ROOT_CLASS } from "./chromeStyles.js";
import {
  chromeStrings,
  detectViewerLocale,
  type ViewerLocale,
} from "./chromeLocale.js";
import type { ParamDesc } from "./params.js";
import type { ParamMap } from "./wasm.js";

export interface ParamPanelOptions {
  onChange?: (params: ParamMap) => void;
  locale?: ViewerLocale;
}

/** Lightweight parameter form for embed hosts. */
export class ParamPanel {
  readonly el: HTMLElement;
  private params: ParamMap = {};
  private onChange?: (params: ParamMap) => void;
  private locale: ViewerLocale;

  constructor(container: HTMLElement, options: ParamPanelOptions = {}) {
    ensureChromeStyles();
    this.locale = options.locale ?? detectViewerLocale();
    this.el = document.createElement("div");
    this.el.className = `${VIEWER_ROOT_CLASS} svg3dx-param-panel`;
    container.appendChild(this.el);
    this.onChange = options.onChange;
  }

  setLocale(locale: ViewerLocale): void {
    this.locale = locale;
    // Refresh empty-state copy if the panel is currently empty.
    const empty = this.el.querySelector(".svg3dx-param-panel__empty");
    if (empty) {
      empty.textContent = chromeStrings(this.locale).noEditableParams;
    }
  }

  setParams(params: ParamMap, descs?: ParamDesc[]): void {
    this.params = { ...params };
    this.el.replaceChildren();
    const list = descs ?? Object.keys(this.params).sort().map((name) => ({
      name,
      value: this.params[name],
      kind: typeof this.params[name] === "number"
        ? ("number" as const)
        : typeof this.params[name] === "boolean"
          ? ("boolean" as const)
          : ("string" as const),
    }));

    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "svg3dx-param-panel__empty";
      empty.textContent = chromeStrings(this.locale).noEditableParams;
      this.el.appendChild(empty);
      return;
    }

    for (const d of list) {
      const row = document.createElement("label");
      row.className = "svg3dx-param-panel__row";
      const name = document.createElement("span");
      name.className = "svg3dx-param-panel__name";
      name.textContent = d.name;
      row.appendChild(name);

      if (d.kind === "boolean") {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = Boolean(this.params[d.name]);
        input.addEventListener("change", () => {
          this.params[d.name] = input.checked;
          this.onChange?.({ ...this.params });
        });
        row.appendChild(input);
      } else {
        const input = document.createElement("input");
        input.type = d.kind === "number" ? "number" : "text";
        input.value = String(this.params[d.name] ?? d.value ?? "");
        input.addEventListener("change", () => {
          const raw = input.value;
          this.params[d.name] =
            d.kind === "number" && raw !== "" && !Number.isNaN(Number(raw))
              ? Number(raw)
              : raw;
          this.onChange?.({ ...this.params });
        });
        row.appendChild(input);
      }
      this.el.appendChild(row);
    }
  }

  getParams(): ParamMap {
    return { ...this.params };
  }

  dispose(): void {
    this.el.remove();
  }
}
