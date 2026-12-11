import { describe, expect, it } from "vitest";
import {
  animationProgress,
  applyEase,
  approachWeight,
  calcModeWeight,
  parseDurationSecs,
  parseRepeat,
  sampleScalar,
} from "../src/animation/sample.js";
import type { AnimationTiming } from "../src/animation/types.js";

const base: AnimationTiming = {
  from: "0",
  to: "10",
  dur: "2s",
};

describe("parseDurationSecs / parseRepeat", () => {
  it("parses seconds and milliseconds", () => {
    expect(parseDurationSecs("2s")).toBe(2);
    expect(parseDurationSecs("500ms")).toBe(0.5);
    expect(parseDurationSecs("bad")).toBeNull();
  });

  it("parses repeat counts (0 = indefinite)", () => {
    expect(parseRepeat(undefined)).toEqual({ indefinite: false, count: 1 });
    expect(parseRepeat("3")).toEqual({ indefinite: false, count: 3 });
    expect(parseRepeat("0").indefinite).toBe(true);
  });
});

describe("animationProgress / sampleScalar", () => {
  it("is inactive before begin", () => {
    expect(animationProgress({ ...base, begin: "1s" }, 0.5)).toBeNull();
    expect(sampleScalar({ ...base, begin: "1s" }, 0.5)).toBeNull();
  });

  it("samples mid-cycle linearly", () => {
    expect(sampleScalar(base, 1)).toBeCloseTo(5, 6);
  });

  it("fill=freeze holds end; remove clears", () => {
    expect(animationProgress({ ...base, fill: "freeze" }, 99)).toBe(1);
    expect(animationProgress({ ...base, fill: "remove" }, 99)).toBeNull();
  });
});

describe("calcModeWeight / ease", () => {
  it("linear and sine endpoints", () => {
    expect(calcModeWeight("linear", 0.5)).toBeCloseTo(0.5, 6);
    expect(calcModeWeight("sine", 0)).toBeCloseTo(0, 6);
    expect(calcModeWeight("sine", 1)).toBeCloseTo(1, 6);
  });

  it("applyEase out mirrors in", () => {
    const f = (t: number) => t * t;
    expect(applyEase("out", f, 0.25)).toBeCloseTo(1 - f(0.75), 6);
    expect(approachWeight("linear", "in", 0.4)).toBeCloseTo(0.4, 6);
  });
});
