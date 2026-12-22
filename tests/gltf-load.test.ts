import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { installCanvasContextStub } from "./webglStub.js";
import {
  GLTF_Y_UP_TO_Z_UP,
  makeGltfLoader,
  SVG3DX_GLTF_INSTANCE,
} from "../src/gltf.js";
beforeAll(() => {
  installCanvasContextStub();
});

function triangleGltf(options: { clip?: string } = {}): string {
  const positions = new Float32Array([0, 1, 0, 1, 0, 0, 0, 0, 0]);
  const bytes = new Uint8Array(positions.buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const uri = `data:application/octet-stream;base64,${btoa(binary)}`;
  const gltf: Record<string, unknown> = {
    asset: { version: "2.0" },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [{ attributes: { POSITION: 0 } }],
      },
    ],
    buffers: [{ byteLength: 36, uri }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        max: [1, 1, 0],
        min: [0, 0, 0],
      },
    ],
  };
  if (options.clip) {
    gltf.animations = [
      {
        name: options.clip,
        samplers: [{ input: 1, output: 2, interpolation: "LINEAR" }],
        channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
      },
    ];
    const times = new Float32Array([0, 1]);
    const translations = new Float32Array([0, 0, 0, 0, 0.2, 0]);
    const timeBytes = new Uint8Array(times.buffer);
    const transBytes = new Uint8Array(translations.buffer);
    let timeBin = "";
    let transBin = "";
    for (const b of timeBytes) timeBin += String.fromCharCode(b);
    for (const b of transBytes) transBin += String.fromCharCode(b);
    (gltf.buffers as unknown[]).push(
      {
        byteLength: 8,
        uri: `data:application/octet-stream;base64,${btoa(timeBin)}`,
      },
      {
        byteLength: 24,
        uri: `data:application/octet-stream;base64,${btoa(transBin)}`,
      }
    );
    (gltf.bufferViews as unknown[]).push(
      { buffer: 1, byteLength: 8 },
      { buffer: 2, byteLength: 24 }
    );
    (gltf.accessors as unknown[]).push(
      {
        bufferView: 1,
        componentType: 5126,
        count: 2,
        type: "SCALAR",
        max: [1],
        min: [0],
      },
      {
        bufferView: 2,
        componentType: 5126,
        count: 2,
        type: "VEC3",
      }
    );
  }
  return JSON.stringify(gltf);
}

/** happy-dom cannot fetch `blob:` URLs; `data:` still exercises loadGltf. */
function gltfDataUrl(options: { clip?: string } = {}): string {
  return `data:model/gltf+json,${encodeURIComponent(triangleGltf(options))}`;
}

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

const NS =
  'xmlns="http://www.w3.org/2000/svg" xmlns:s3dx="urn:s3dx:draft:0.2"';
const staticSvg = `<svg ${NS}><s3dx:box id="b" width="10" height="10" depth="10"/></svg>`;

describe("glTF loader extensions", () => {
  it("attaches Draco and meshopt decoders", () => {
    const loader = makeGltfLoader(undefined, undefined);
    const anyLoader = loader as unknown as {
      dracoLoader?: unknown;
      meshoptDecoder?: unknown;
    };
    expect(anyLoader.dracoLoader).toBeTruthy();
    expect(anyLoader.meshoptDecoder).toBeTruthy();
  });
});

describe("standalone glTF display", () => {
  it("hides the load progress line after a standalone glTF finishes", async () => {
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
      settingsButton: false,
      modelBar: false,
      paramsBar: false,
    });
    await viewer.loadGltf(gltfDataUrl(), { fitCamera: false });
    const bar = host.querySelector(".svg3dx-load-progress");
    expect(bar?.classList.contains("svg3dx-load-progress--visible")).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("keeps bind pose and demand-render when clip is empty", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl({ clip: "Walk" }), { fitCamera: false });
    expect(viewer.isStandaloneGltf()).toBe(true);
    expect(viewer.listGltfClips()).toContain("Walk");
    expect(viewer.getContinuousRender()).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("plays a named clip and enters continuousRender", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl({ clip: "Walk" }), {
      clip: "Walk",
      fitCamera: false,
    });
    expect(viewer.getContinuousRender()).toBe(true);
    expect(viewer.getAnimationPlaying()).toBe(true);
    viewer.setAnimationPlaying(false);
    expect(viewer.getContinuousRender()).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("applies glTF Y-up to svg3dx Z-up", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl(), { fitCamera: false });
    let instance: THREE.Object3D | undefined;
    viewer.viewer.root.traverse((obj) => {
      if (obj.userData?.[SVG3DX_GLTF_INSTANCE]) instance = obj;
    });
    expect(instance).toBeTruthy();
    const expected = new THREE.Vector3(0, 1, 0).applyMatrix4(GLTF_Y_UP_TO_Z_UP);
    const world = new THREE.Vector3(0, 1, 0);
    instance!.updateWorldMatrix(true, true);
    world.applyMatrix4(instance!.matrixWorld);
    expect(world.x).toBeCloseTo(expected.x, 5);
    expect(world.y).toBeCloseTo(expected.y, 5);
    expect(world.z).toBeCloseTo(expected.z, 5);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("returns to document mode after loadSvg", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl({ clip: "Walk" }), {
      clip: "Walk",
      fitCamera: false,
    });
    expect(viewer.isStandaloneGltf()).toBe(true);
    await viewer.loadSvg(staticSvg, { fitCamera: false });
    expect(viewer.isStandaloneGltf()).toBe(false);
    expect(viewer.getContinuousRender()).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("restores bind pose when the clip is cleared", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl({ clip: "Walk" }), {
      clip: "Walk",
      fitCamera: false,
    });
    const bindY = maxLocalY(viewer.viewer.root);
    (
      viewer as unknown as { gltfClips: { update: (dt: number) => void } }
    ).gltfClips.update(0.5);
    expect(maxLocalY(viewer.viewer.root)).toBeGreaterThan(bindY + 0.05);
    viewer.setStandaloneGltfClip("");
    expect(maxLocalY(viewer.viewer.root)).toBeCloseTo(bindY, 5);
    expect(viewer.getContinuousRender()).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("exposes clip playback on the animation timeline clock", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl({ clip: "Walk" }), {
      clip: "Walk",
      fitCamera: false,
    });
    expect(viewer.hasDocumentAnimations()).toBe(false);
    expect(viewer.hasGltfClipPlayback()).toBe(true);
    expect(viewer.getAnimationDuration()).toBeCloseTo(1, 5);
    const tracks = viewer.listGltfClipTracks();
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.clip).toBe("Walk");
    expect(tracks[0]?.id).toBe("");
    expect(tracks[0]?.duration).toBeCloseTo(1, 5);

    viewer.setAnimationPlaying(false);
    viewer.setAnimationTime(0);
    const bindY = maxLocalY(viewer.viewer.root);
    viewer.setAnimationTime(0.5);
    expect(viewer.getAnimationScrubberTime()).toBeCloseTo(0.5, 5);
    expect(maxLocalY(viewer.viewer.root)).toBeGreaterThan(bindY + 0.05);

    viewer.resetAnimationClock();
    expect(viewer.getAnimationScrubberTime()).toBeCloseTo(0, 5);
    expect(maxLocalY(viewer.viewer.root)).toBeCloseTo(bindY, 5);

    viewer.setStandaloneGltfClip("");
    expect(viewer.hasGltfClipPlayback()).toBe(false);
    expect(viewer.listGltfClipTracks()).toEqual([]);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("keeps pause across a clip rebind", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl({ clip: "Walk" }), {
      clip: "Walk",
      fitCamera: false,
    });
    viewer.setAnimationPlaying(false);
    expect(viewer.getAnimationPlaying()).toBe(false);
    viewer.setStandaloneGltfClip("Walk");
    expect(viewer.getAnimationPlaying()).toBe(false);
    expect(viewer.getContinuousRender()).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("restores solid materials after a standalone mode switch", async () => {
    const { host, viewer } = await mountViewer();
    await viewer.loadGltf(gltfDataUrl(), { fitCamera: false });
    viewer.setMode("wireframe");
    let edges = 0;
    viewer.viewer.root.traverse((obj) => {
      if (obj.userData?.svg3dxGltfEdges) edges += 1;
    });
    expect(edges).toBeGreaterThan(0);
    viewer.setMode("solid");
    edges = 0;
    let hiddenFaces = 0;
    viewer.viewer.root.traverse((obj) => {
      if (obj.userData?.svg3dxGltfEdges) edges += 1;
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (mats.some((m) => m && m.visible === false)) hiddenFaces += 1;
    });
    expect(edges).toBe(0);
    expect(hiddenFaces).toBe(0);
    viewer.dispose();
    host.remove();
  }, 60_000);
});

describe("document glTF clips", () => {
  const clipDoc = (clip: string) =>
    `<svg ${NS}><defs><g id="tri"><s3dx:gltf href="tri.gltf" clip="${clip}"/></g></defs><s3dx:model id="m" active="true"><s3dx:use href="#tri"/></s3dx:model></svg>`;

  it("keeps continuousRender after a soft clip edit", async () => {
    const { host, viewer } = await mountViewer();
    const assets = { "tri.gltf": gltfDataUrl({ clip: "Walk" }) };
    await viewer.loadSvg(clipDoc("Walk"), {
      fitCamera: false,
      documentBaseUrl: "",
      documentAssetUrls: assets,
    });
    expect(viewer.getContinuousRender()).toBe(true);
    await viewer.applySvg(clipDoc("Walk"), {
      fitCamera: false,
      documentBaseUrl: "",
      documentAssetUrls: assets,
    });
    expect(viewer.getContinuousRender()).toBe(true);
    expect(viewer.getAnimationPlaying()).toBe(true);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("keeps pause after a soft clip edit", async () => {
    const { host, viewer } = await mountViewer();
    const assets = { "tri.gltf": gltfDataUrl({ clip: "Walk" }) };
    await viewer.loadSvg(clipDoc("Walk"), {
      fitCamera: false,
      documentBaseUrl: "",
      documentAssetUrls: assets,
    });
    viewer.setAnimationPlaying(false);
    await viewer.applySvg(clipDoc("Walk"), {
      fitCamera: false,
      documentBaseUrl: "",
      documentAssetUrls: assets,
    });
    expect(viewer.getAnimationPlaying()).toBe(false);
    expect(viewer.getContinuousRender()).toBe(false);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("lists timeline tracks for the visible model use, not the hidden defs copy", async () => {
    const { host, viewer } = await mountViewer();
    viewer.viewer.includeDefsWorld = true;
    const assets = { "tri.gltf": gltfDataUrl({ clip: "Walk" }) };
    await viewer.loadSvg(clipDoc("Walk"), {
      fitCamera: false,
      documentBaseUrl: "",
      documentAssetUrls: assets,
    });
    let instances = 0;
    viewer.viewer.root.traverse((obj) => {
      if (obj.userData?.[SVG3DX_GLTF_INSTANCE]) instances += 1;
    });
    expect(instances).toBe(2);
    expect(viewer.listGltfClipTracks().map((track) => track.clip)).toEqual([
      "Walk",
    ]);
    expect(viewer.listGltfClipTracks()[0]?.id).toBe("");

    const named = `<svg ${NS}><defs><g id="tri"><s3dx:gltf id="walker" href="tri.gltf" clip="Walk"/></g></defs><s3dx:model id="m" active="true"><s3dx:use href="#tri"/></s3dx:model></svg>`;
    await viewer.loadSvg(named, {
      fitCamera: false,
      documentBaseUrl: "",
      documentAssetUrls: assets,
    });
    expect(viewer.listGltfClipTracks()).toEqual([
      expect.objectContaining({ id: "walker", clip: "Walk" }),
    ]);
    viewer.dispose();
    host.remove();
  }, 60_000);

  it("lists clips for the selected glTF node only", async () => {
    const { host, viewer } = await mountViewer();
    const svg = `<svg ${NS}><defs><g id="walk"><s3dx:gltf href="a.gltf"/></g><g id="run"><s3dx:gltf href="b.gltf"/></g></defs><s3dx:model id="m" active="true"><s3dx:use href="#walk"/><s3dx:use href="#run"/></s3dx:model></svg>`;
    await viewer.loadSvg(svg, {
      fitCamera: false,
      documentBaseUrl: "",
      documentAssetUrls: {
        "a.gltf": gltfDataUrl({ clip: "Walk" }),
        "b.gltf": gltfDataUrl({ clip: "Run" }),
      },
    });
    expect(viewer.listGltfClips().sort()).toEqual(["Run", "Walk"]);
    const paths = new Map<string, string[]>();
    viewer.viewer.root.traverse((obj) => {
      if (!obj.userData?.[SVG3DX_GLTF_INSTANCE]) return;
      let cur: THREE.Object3D | null = obj;
      let path = "";
      while (cur) {
        const pick = cur.userData?.svg3dx as { treePath?: string } | undefined;
        if (pick?.treePath) {
          path = pick.treePath;
          break;
        }
        cur = cur.parent;
      }
      if (path) paths.set(path, viewer.listGltfClips(path));
    });
    const listed = [...paths.values()].map((names) => names.slice().sort().join(","));
    expect(listed.sort()).toEqual(["Run", "Walk"]);
    viewer.dispose();
    host.remove();
  }, 60_000);
});

function maxLocalY(root: THREE.Object3D): number {
  let y = -Infinity;
  root.traverse((obj) => {
    y = Math.max(y, obj.position.y);
  });
  return y;
}
