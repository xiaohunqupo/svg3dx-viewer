import { describe, expect, it, vi } from "vitest";
import { TextureRuntime } from "../src/textures.js";
import type { TextureDesc } from "../src/types.js";

function noiseDesc(id: string, resolution = 32): TextureDesc {
  return {
    id,
    fn_name: "noise",
    resolution,
    params: { scale: "4" },
  };
}

function imageDesc(id: string, href: string): TextureDesc {
  return {
    id,
    fn_name: "image",
    href,
  };
}

describe("TextureRuntime", () => {
  it("bakes procedural maps synchronously and fingerprints skip rebuild", () => {
    const rt = new TextureRuntime();
    const descs = [noiseDesc("n1")];
    rt.syncFromDescs(descs);
    const a = rt.get("n1");
    expect(a).not.toBeNull();
    rt.syncFromDescs(descs);
    expect(rt.get("n1")).toBe(a);
    rt.dispose();
  });

  it("invalidateExternalMaps drops image entries but keeps procedural", () => {
    const rt = new TextureRuntime();
    rt.syncFromDescs([noiseDesc("n1"), imageDesc("img", "https://example.com/a.png")]);
    expect(rt.get("n1")).not.toBeNull();

    // Seed a fake image map as if load completed.
    const fake = rt.get("n1")!.clone();
    (rt as unknown as { cache: Map<string, unknown> }).cache.set("img", fake);
    expect(rt.get("img")).toBe(fake);

    rt.invalidateExternalMaps();
    expect(rt.get("n1")).not.toBeNull();
    expect(rt.get("img")).toBeNull();
    rt.dispose();
  });

  it("commitLoaded ignores stale epoch after invalidateExternalMaps", () => {
    const rt = new TextureRuntime();
    rt.syncFromDescs([noiseDesc("n1"), imageDesc("img", "https://example.com/a.png")]);
    const inner = rt as unknown as {
      loadEpoch: number;
      commitLoaded: (id: string, tex: unknown, epoch: number) => void;
    };
    const staleEpoch = inner.loadEpoch;
    const tex = rt.get("n1")!.clone();
    rt.invalidateExternalMaps();
    expect(inner.loadEpoch).toBeGreaterThan(staleEpoch);
    inner.commitLoaded("img", tex, staleEpoch);
    expect(rt.get("img")).toBeNull();
    const fresh = rt.get("n1")!.clone();
    inner.commitLoaded("img", fresh, inner.loadEpoch);
    expect(rt.get("img")).toBe(fresh);
    rt.dispose();
  });

  it("setOnUpdated fires after anisotropy touch", () => {
    const rt = new TextureRuntime();
    const spy = vi.fn();
    rt.setOnUpdated(spy);
    rt.syncFromDescs([noiseDesc("n1")]);
    rt.setAnisotropy(4);
    expect(spy).toHaveBeenCalled();
    rt.dispose();
  });
});
