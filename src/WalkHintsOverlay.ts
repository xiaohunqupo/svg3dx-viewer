import { chromeStrings, type ViewerLocale } from "./chromeLocale.js";
import type { BrowseFirstPersonState } from "./browseFirstPerson.js";

/**
 * Bottom-center first-person control legend (Z_DBWeb-style hold-RMB walk).
 * Assembled from labels — matches the sketch layout, not a bitmap.
 */
export class WalkHintsOverlay {
  readonly root: HTMLElement;
  private locale: ViewerLocale;
  private qLabelEl: HTMLElement | null = null;
  private speedDigits = new Map<number, HTMLElement>();
  private fly = true;
  private speedMul = 1;

  constructor(parent: HTMLElement, locale: ViewerLocale) {
    this.locale = locale;
    this.root = document.createElement("div");
    this.root.className = "svg3dx-walk-hints";
    this.root.setAttribute("aria-hidden", "true");
    parent.appendChild(this.root);
    this.rebuild();
    this.setVisible(false);
  }

  setLocale(locale: ViewerLocale): void {
    if (this.locale === locale) return;
    this.locale = locale;
    this.rebuild();
  }

  /** Sync Q mode label + 1–4 speed highlight from first-person state. */
  setWalkState(state: BrowseFirstPersonState): void {
    this.fly = state.fly;
    this.speedMul = state.speedMul;
    this.syncQLabel();
    this.syncSpeedHighlight();
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle("svg3dx-walk-hints--visible", visible);
    this.root.setAttribute("aria-hidden", visible ? "false" : "true");
  }

  dispose(): void {
    this.root.remove();
  }

  private syncQLabel(): void {
    if (!this.qLabelEl) return;
    const s = chromeStrings(this.locale);
    // Q label = current stance after pressing (fly ↔ gravity).
    this.qLabelEl.textContent = this.fly ? s.walkFly : s.walkGravity;
  }

  private syncSpeedHighlight(): void {
    for (const [mul, el] of this.speedDigits) {
      el.classList.toggle(
        "svg3dx-walk-hints__digit--active",
        mul === this.speedMul
      );
    }
  }

  private rebuild(): void {
    const s = chromeStrings(this.locale);
    this.root.replaceChildren();
    this.qLabelEl = null;
    this.speedDigits.clear();

    const cluster = (...nodes: HTMLElement[]) => {
      const el = document.createElement("div");
      el.className = "svg3dx-walk-hints__cluster";
      el.append(...nodes);
      return el;
    };

    const key = (
      code: string | HTMLElement,
      label: string,
      extraClass = ""
    ) => {
      const el = document.createElement("div");
      el.className = `svg3dx-walk-hints__key${extraClass ? ` ${extraClass}` : ""}`;
      if (typeof code === "string") {
        const codeEl = document.createElement("span");
        codeEl.className = "svg3dx-walk-hints__code";
        codeEl.textContent = code;
        el.append(codeEl);
      } else {
        el.append(code);
      }
      const labelEl = document.createElement("span");
      labelEl.className = "svg3dx-walk-hints__label";
      labelEl.textContent = label;
      el.append(labelEl);
      return el;
    };

    // Q sits with ASDW; C/V match that key size.
    const wasd = document.createElement("div");
    wasd.className = "svg3dx-walk-hints__wasd";
    const qKey = key("Q", "", "svg3dx-walk-hints__key--q");
    this.qLabelEl = qKey.querySelector(".svg3dx-walk-hints__label");
    wasd.append(
      qKey,
      key("W", s.walkForward, "svg3dx-walk-hints__key--w"),
      key("A", s.walkLeft, "svg3dx-walk-hints__key--a"),
      key("S", s.walkBack, "svg3dx-walk-hints__key--s"),
      key("D", s.walkRight, "svg3dx-walk-hints__key--d")
    );
    const elev = cluster(key("C", s.walkDown), key("V", s.walkUp));

    // One key cell: "1 2 3 4" — only the active digit text is highlighted.
    const speedCode = document.createElement("span");
    speedCode.className = "svg3dx-walk-hints__code svg3dx-walk-hints__speeds";
    for (const mul of [1, 2, 3, 4] as const) {
      if (mul > 1) {
        const gap = document.createElement("span");
        gap.className = "svg3dx-walk-hints__digit-gap";
        gap.textContent = " ";
        speedCode.append(gap);
      }
      const digit = document.createElement("span");
      digit.className = "svg3dx-walk-hints__digit";
      digit.textContent = String(mul);
      this.speedDigits.set(mul, digit);
      speedCode.append(digit);
    }
    const speedKey = key(speedCode, s.walkSpeed, "svg3dx-walk-hints__key--wide");

    const speedJump = document.createElement("div");
    speedJump.className = "svg3dx-walk-hints__speed-jump";
    speedJump.append(
      speedKey,
      key(s.walkSpaceKey, s.walkJump, "svg3dx-walk-hints__key--wide")
    );

    const mouseIcon = this.makeMouseIcon(s.walkMouseKey);
    const mouse = key(
      mouseIcon,
      s.walkLook,
      "svg3dx-walk-hints__key--mouse"
    );

    this.root.append(wasd, elev, speedJump, mouse);
    this.syncQLabel();
    this.syncSpeedHighlight();
  }

  /** Simple mouse glyph (body + button split) for the look hint. */
  private makeMouseIcon(ariaLabel: string): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "svg3dx-walk-hints__icon";
    wrap.setAttribute("role", "img");
    wrap.setAttribute("aria-label", ariaLabel);
    wrap.innerHTML = `<svg viewBox="0 0 24 32" width="18" height="24" aria-hidden="true" focusable="false">
  <rect x="4.5" y="1.5" width="15" height="29" rx="7.5" fill="none" stroke="currentColor" stroke-width="1.75"/>
  <line x1="12" y1="1.5" x2="12" y2="12" stroke="currentColor" stroke-width="1.75"/>
  <line x1="4.5" y1="12" x2="19.5" y2="12" stroke="currentColor" stroke-width="1.75"/>
  <circle cx="12" cy="7.5" r="1.35" fill="currentColor"/>
</svg>`;
    return wrap;
  }
}
