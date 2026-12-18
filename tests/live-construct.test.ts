import { describe, expect, it } from "vitest";
import {
  buildConstructSolidParts,
  patchConstructSectionTransform,
} from "../src/liveConstruct.js";
import type { Value } from "../src/types.js";

function squareSection(transformM?: number[]): Record<string, Value> {
  const sec: Record<string, Value> = {
    shapes: [
      {
        tag: "path",
        d: "M -10 -10 H 10 V 10 H -10 Z",
      },
    ],
  };
  if (transformM) sec.transform = { m: transformM };
  return sec;
}

describe("liveConstruct", () => {
  it("patches extrude section transform", () => {
    const params: Record<string, Value> = {
      length: 30,
      dir: [0, 0, 1],
      section: squareSection([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    };
    const next = patchConstructSectionTransform(
      "extrude",
      params,
      0,
      [1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 0, 0]
    );
    expect(next).not.toBeNull();
    const sec = next!.section as Record<string, Value>;
    const xf = sec.transform as { m: number[] };
    expect(xf.m[9]).toBe(5);
  });

  it("patches loft section by ordinal", () => {
    const params: Record<string, Value> = {
      solid: true,
      sections: [
        squareSection([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
        squareSection([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 40]),
      ],
    };
    const next = patchConstructSectionTransform(
      "loft",
      params,
      1,
      [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 80]
    );
    expect(next).not.toBeNull();
    const sections = next!.sections as Value[];
    const sec = sections[1] as Record<string, Value>;
    const xf = sec.transform as { m: number[] };
    expect(xf.m[11]).toBe(80);
    const first = sections[0] as Record<string, Value>;
    expect((first.transform as { m: number[] }).m[11]).toBe(0);
  });

  it("builds extrude solid parts", () => {
    const parts = buildConstructSolidParts("extrude", {
      length: 20,
      dir: [0, 0, 1],
      section: squareSection(),
    });
    expect(parts).not.toBeNull();
    expect(parts!.geometry.getAttribute("position")!.count).toBeGreaterThan(0);
    parts!.geometry.dispose();
    for (const g of parts!.openCurves) g.dispose();
  });
});
