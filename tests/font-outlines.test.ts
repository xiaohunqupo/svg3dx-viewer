import { beforeAll, describe, expect, it } from "vitest";
import {
  ensureDefaultFont,
  layoutTextProfiles,
  takeFontWarnings,
} from "../src/fontOutlines.js";
import { parseSectionProfiles2D } from "../src/section.js";

describe("glyph outlines", () => {
  beforeAll(async () => {
    const ok = await ensureDefaultFont();
    expect(ok).toBe(true);
  });

  it("builds holed islands for A, 8, and 中", () => {
    for (const [ch, minHoles] of [
      ["A", 1],
      ["8", 2],
      ["中", 1],
    ] as const) {
      const profiles = layoutTextProfiles({
        text: ch,
        x: 0,
        y: 0,
        fontSize: 48,
        fontFamily: "Noto Sans SC",
        textAnchor: "start",
      });
      expect(profiles.length, ch).toBe(1);
      expect(profiles[0]!.holes.length, ch).toBeGreaterThanOrEqual(minHoles);
      expect(profiles[0]!.outer.edgeGroups.every((g) => g > 0), ch).toBe(true);
      const xs = profiles[0]!.outer.points.map((p) => p.x);
      const ys = profiles[0]!.outer.points.map((p) => p.y);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(1);
    }
  });

  it("keeps the inner island of 回", () => {
    const profiles = layoutTextProfiles({
      text: "回",
      x: 0,
      y: 0,
      fontSize: 48,
      fontFamily: "Noto Sans SC",
      textAnchor: "start",
    });
    expect(profiles.length).toBe(2);
    expect(profiles.every((p) => p.holes.length >= 1)).toBe(true);
  });

  it("shifts the run for middle and end anchors", () => {
    const bounds = (textAnchor: string) => {
      const profiles = layoutTextProfiles({
        text: "AB",
        x: 0,
        y: 0,
        fontSize: 48,
        fontFamily: "Noto Sans SC",
        textAnchor,
      });
      const xs = profiles.flatMap((p) => p.outer.points.map((pt) => pt.x));
      return { min: Math.min(...xs), max: Math.max(...xs) };
    };
    const start = bounds("start");
    const middle = bounds("middle");
    const end = bounds("end");
    expect(start.min).toBeGreaterThan(-1);
    expect(middle.min).toBeLessThan(-1);
    expect(middle.max).toBeGreaterThan(1);
    expect(end.max).toBeLessThan(1);
    expect(end.min).toBeLessThan(middle.min);
  });

  it("places the chosen baseline on y", () => {
    const bounds = (dominantBaseline: string) => {
      const profiles = layoutTextProfiles({
        text: "A",
        x: 0,
        y: 0,
        fontSize: 48,
        fontFamily: "Noto Sans SC",
        textAnchor: "start",
        dominantBaseline,
      });
      const ys = profiles.flatMap((p) => p.outer.points.map((pt) => pt.y));
      return { min: Math.min(...ys), max: Math.max(...ys) };
    };
    const alphabetic = bounds("alphabetic");
    const before = bounds("text-before-edge");
    const after = bounds("text-after-edge");
    expect(alphabetic.max).toBeGreaterThan(1);
    expect(before.max).toBeLessThan(alphabetic.max - 1);
    expect(after.min).toBeGreaterThan(alphabetic.min + 1);

    const hanging = bounds("hanging");
    const central = bounds("central");
    const mathematical = bounds("mathematical");
    const middle = bounds("middle");
    expect(hanging.max).toBeLessThan(alphabetic.max - 1);
    expect(central.max).toBeGreaterThan(hanging.max);
    expect(central.max).toBeLessThan(alphabetic.max);
    expect(mathematical.max).toBeGreaterThan(central.max);
    expect(middle.max).toBeGreaterThan(mathematical.max);
    expect(middle.max).toBeLessThan(alphabetic.max);

    const auto = bounds("auto");
    const ideographic = bounds("ideographic");
    expect(auto.max).toBeCloseTo(alphabetic.max, 5);
    expect(auto.min).toBeCloseTo(alphabetic.min, 5);
    expect(ideographic.max).toBeCloseTo(after.max, 5);
    expect(ideographic.min).toBeCloseTo(after.min, 5);
  });

  it("trims text-anchor and warns on an unknown baseline", () => {
    takeFontWarnings();
    const bounds = (textAnchor: string) => {
      const profiles = layoutTextProfiles({
        text: "AB",
        x: 0,
        y: 0,
        fontSize: 48,
        fontFamily: "Noto Sans SC",
        textAnchor,
      });
      const xs = profiles.flatMap((p) => p.outer.points.map((pt) => pt.x));
      return Math.min(...xs);
    };
    expect(bounds(" middle ")).toBeCloseTo(bounds("middle"), 5);

    layoutTextProfiles({
      text: "A",
      x: 0,
      y: 0,
      fontSize: 48,
      fontFamily: "Noto Sans SC",
      textAnchor: "start",
      dominantBaseline: "use-script",
    });
    expect(
      takeFontWarnings().some(
        (w) => w.includes("use-script") && w.includes("alphabetic")
      )
    ).toBe(true);
  });

  it("expands section text into independent character islands", () => {
    const profiles = parseSectionProfiles2D({
      shapes: [
        {
          tag: "text",
          text: "A8中",
          x: 0,
          y: 0,
          "font-size": 40,
        },
      ],
    });
    expect(profiles).toHaveLength(3);
    expect(profiles[0]!.holes.length).toBeGreaterThanOrEqual(1);
    expect(profiles[1]!.holes.length).toBeGreaterThanOrEqual(2);
  });
});
