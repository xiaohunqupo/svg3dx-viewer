import { beforeAll, describe, expect, it } from "vitest";
import { installCanvasContextStub } from "./webglStub.js";

beforeAll(() => {
  installCanvasContextStub();
});

const NS =
  'xmlns="http://www.w3.org/2000/svg" xmlns:s3dx="urn:s3dx:draft:0.2"';
const staticSvg = `<svg ${NS}><style>:root{--H:10}</style><s3dx:box id="b" width="10" height="var(--H)" depth="10"/></svg>`;
const animSvg = `<svg ${NS}><style>:root{--H:10}</style><s3dx:animate attributeName="--H" from="10" to="40" dur="2s" repeat="0"/><s3dx:box id="b" width="10" height="var(--H)" depth="10"/></svg>`;

async function mountViewer() {
  const { createViewer } = await import("../src/createViewer.js");
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 200, configurable: true });
  Object.defineProperty(host, "clientHeight", {
    value: 200,
    configurable: true,
  });
  document.body.appendChild(host);
  const viewer = await createViewer(host, {
    persistUiState: false,
    showLoadProgress: false,
    settingsButton: false,
    modelBar: false,
    paramsBar: false,
  });
  return { host, viewer };
}

function waitFrames(n = 2): Promise<void> {
  return new Promise((resolve) => {
    let left = n;
    const step = () => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

describe("createViewer continuousRender lifecycle", () => {
  it("boots with demand-render", async () => {
    const { host, viewer } = await mountViewer();
    expect(viewer.getContinuousRender()).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("clears continuousRender after animated → static hard load", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadSvg(animSvg, { fitCamera: false });
    expect(viewer.hasDocumentAnimations()).toBe(true);
    expect(viewer.getContinuousRender()).toBe(true);

    await viewer.loadSvg(staticSvg, { fitCamera: false });
    expect(viewer.hasDocumentAnimations()).toBe(false);
    expect(viewer.getContinuousRender()).toBe(false);
    expect(viewer.getAnimationPlaying()).toBe(false);

    // Idle tick must not keep scheduling RAF (browse GPU leak).
    await waitFrames(3);
    expect((viewer as unknown as { raf: number }).raf).toBe(0);

    viewer.dispose();
    host.remove();
  }, 60_000);

  it("pause clears continuousRender", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadSvg(animSvg, { fitCamera: false });
    expect(viewer.getContinuousRender()).toBe(true);

    viewer.setAnimationPlaying(false);
    expect(viewer.getContinuousRender()).toBe(false);
    expect(viewer.getAnimationPlaying()).toBe(false);

    await waitFrames(3);
    expect((viewer as unknown as { raf: number }).raf).toBe(0);

    viewer.dispose();
    host.remove();
  }, 60_000);

  it("soft applySvg removing animations clears continuousRender", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadSvg(animSvg, { fitCamera: false });
    expect(viewer.getContinuousRender()).toBe(true);

    await viewer.applySvg(staticSvg, { fitCamera: false });
    expect(viewer.hasDocumentAnimations()).toBe(false);
    expect(viewer.getContinuousRender()).toBe(false);

    viewer.dispose();
    host.remove();
  }, 60_000);
});
