import { describe, expect, it } from "vitest";
import { AnimationRuntime } from "../src/animation/runtime.js";
import type { AnimationDesc } from "../src/animation/types.js";

const rootParam = (from: string, to: string, dur = "2s"): AnimationDesc => ({
  kind: "param",
  attribute_name: "--w",
  parent_tag: "svg",
  root_scope: true,
  timing: { from, to, dur },
});

const scopedParam = (gid: string): AnimationDesc => ({
  kind: "param",
  attribute_name: "--local",
  parent_id: gid,
  parent_tag: "g",
  root_scope: false,
  timing: { from: "0", to: "1", dur: "1s" },
});

const nestedRootParam = (from: string, to: string): AnimationDesc => ({
  kind: "param",
  attribute_name: "--H",
  parent_tag: "svg",
  root_scope: true,
  timing: { from, to, dur: "4s" },
});

describe("AnimationRuntime scrub / sample key", () => {
  it("setDocTime keeps lastParamKey so unchanged samples are not dirty", () => {
    const rt = new AnimationRuntime();
    rt.reset([rootParam("0", "10")]);
    const a = rt.sampleAtDocTime();
    expect(a.paramsChanged).toBe(true);
    expect(a.paramOverrides.w).toBe(0);

    rt.setDocTime(0);
    const b = rt.sampleAtDocTime();
    expect(b.paramsChanged).toBe(false);
    expect(b.paramOverrides.w).toBe(0);

    rt.setDocTime(1);
    const c = rt.sampleAtDocTime();
    expect(c.paramsChanged).toBe(true);
    expect(c.paramOverrides.w).toBeCloseTo(5, 6);
  });

  it("replaceDescs with identical list does not force paramsChanged", () => {
    const descs = [rootParam("0", "10"), scopedParam("box")];
    const rt = new AnimationRuntime();
    rt.reset(descs);
    rt.setDocTime(0.5);
    const first = rt.sampleAtDocTime();
    expect(first.paramsChanged).toBe(true);

    rt.replaceDescs(descs.map((d) => ({ ...d })));
    const second = rt.sampleAtDocTime();
    expect(second.paramsChanged).toBe(false);
    expect(second.paramOverrides).toEqual(first.paramOverrides);
    expect(second.scopedOverrides).toEqual(first.scopedOverrides);
  });

  it("replaceDescs with changed timing invalidates the sample key", () => {
    const rt = new AnimationRuntime();
    rt.reset([rootParam("0", "10")]);
    rt.sampleAtDocTime();
    rt.replaceDescs([rootParam("0", "20")]);
    const frame = rt.sampleAtDocTime();
    expect(frame.paramsChanged).toBe(true);
    expect(frame.paramOverrides.w).toBe(0);
  });

  it("emits scoped overrides under parent_id", () => {
    const rt = new AnimationRuntime();
    rt.reset([scopedParam("g1")]);
    rt.setDocTime(0.5);
    const frame = rt.sampleAtDocTime();
    expect(frame.scopedOverrides.g1?.local).toBeCloseTo(0.5, 6);
    expect(frame.paramOverrides).toEqual({});
  });

  it("samples nested recipe params under sourceUrl", () => {
    const rt = new AnimationRuntime();
    rt.resetTracks([
      { sourceUrl: null, desc: rootParam("0", "360", "4s") },
      {
        sourceUrl: "parts/nested-child-animate.svg3dx",
        desc: nestedRootParam("60", "140"),
      },
    ]);
    rt.setDocTime(2);
    const frame = rt.sampleAtDocTime();
    expect(frame.paramOverrides.w).toBeCloseTo(180, 5);
    expect(
      frame.nestedParamOverrides["parts/nested-child-animate.svg3dx"]?.H
    ).toBeCloseTo(100, 5);
    expect(frame.nestedScopedOverrides).toEqual({});
  });
});
