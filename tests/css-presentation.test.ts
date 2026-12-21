import { describe, expect, it } from "vitest";
import { isCssPresented } from "../src/cssPresentation.js";
import { VIEWER_ROOT_CLASS } from "../src/chromeStyles.js";

describe("isCssPresented", () => {
  it("is false for null / disconnected absence", () => {
    expect(isCssPresented(null)).toBe(false);
    expect(isCssPresented(undefined)).toBe(false);
  });

  it("is true for a visible connected element", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    expect(isCssPresented(el)).toBe(true);
    el.remove();
  });

  it("stays true when the document reports hidden but CSS is visible", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const vis = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "visibilityState"
    );
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    try {
      expect(isCssPresented(el)).toBe(true);
    } finally {
      if (vis) Object.defineProperty(document, "visibilityState", vis);
      else delete (document as { visibilityState?: unknown }).visibilityState;
      el.remove();
    }
  });

  it("is false when the element has visibility:hidden", () => {
    const el = document.createElement("div");
    el.style.visibility = "hidden";
    document.body.appendChild(el);
    expect(isCssPresented(el)).toBe(false);
    el.remove();
  });

  it("is false when an ancestor has visibility:hidden", () => {
    const wrap = document.createElement("div");
    wrap.style.visibility = "hidden";
    const el = document.createElement("div");
    wrap.appendChild(el);
    document.body.appendChild(wrap);
    expect(isCssPresented(el)).toBe(false);
    wrap.remove();
  });

  it("is false when the element or an ancestor is display:none", () => {
    const wrap = document.createElement("div");
    wrap.style.display = "none";
    const el = document.createElement("div");
    wrap.appendChild(el);
    document.body.appendChild(wrap);
    expect(isCssPresented(el)).toBe(false);
    wrap.remove();
  });
});

describe("owned viewer root contract (DOM shape)", () => {
  it("keeps VIEWER_ROOT_CLASS on an inner node when the host className is rewritten", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    // Mirror createViewer mount: host owns container; viewer owns root child.
    const root = document.createElement("div");
    root.className = VIEWER_ROOT_CLASS;
    const stage = document.createElement("div");
    stage.className = "svg3dx-stage";
    root.appendChild(stage);
    container.appendChild(root);

    expect(container.classList.contains(VIEWER_ROOT_CLASS)).toBe(false);
    expect(container.querySelector(`.${VIEWER_ROOT_CLASS}`)).toBe(root);

    // Vue-style class patch on the host mount node.
    container.className = "viewport-viewer is-hidden";
    expect(container.classList.contains(VIEWER_ROOT_CLASS)).toBe(false);
    expect(root.classList.contains(VIEWER_ROOT_CLASS)).toBe(true);
    expect(root.querySelector(".svg3dx-stage")).toBe(stage);

    root.remove();
    container.remove();
  });

  it("dispose of one owned root does not remove a sibling instance root", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const rootA = document.createElement("div");
    rootA.className = VIEWER_ROOT_CLASS;
    rootA.dataset.id = "a";
    const rootB = document.createElement("div");
    rootB.className = VIEWER_ROOT_CLASS;
    rootB.dataset.id = "b";
    container.appendChild(rootA);
    container.appendChild(rootB);

    rootA.remove();
    expect(container.querySelectorAll(`.${VIEWER_ROOT_CLASS}`).length).toBe(1);
    expect(container.querySelector(`.${VIEWER_ROOT_CLASS}`)).toBe(rootB);

    rootB.remove();
    container.remove();
  });
});
