import { describe, expect, it } from "vitest";
import {
  parseSvgPath2D,
  parseSvgPathSubpaths2D,
} from "../src/section.js";

describe("parseSvgPathSubpaths2D", () => {
  it("splits on subsequent M commands", () => {
    const parts = parseSvgPathSubpaths2D("M0 0 L10 0 L10 10 Z M20 0 L30 0 L30 10 Z");
    expect(parts).toHaveLength(2);
    expect(parts[0]!.closed).toBe(true);
    expect(parts[1]!.closed).toBe(true);
    expect(parts[0]!.points.length).toBeGreaterThanOrEqual(3);
    expect(parts[1]!.points[0]!.x).toBeCloseTo(20, 6);
  });

  it("parseSvgPath2D returns only the first subpath", () => {
    const one = parseSvgPath2D("M0 0 L1 0 M5 5 L6 5");
    expect(one.points[0]!.x).toBeCloseTo(0, 6);
    expect(one.points.some((p) => p.x > 4)).toBe(false);
  });

  it("handles relative moveto starting a new island", () => {
    const parts = parseSvgPathSubpaths2D("M0 0 L10 0 m0 10 L0 10");
    expect(parts.length).toBeGreaterThanOrEqual(2);
  });
});
