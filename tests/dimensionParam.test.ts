import { describe, expect, it } from "vitest";
import {
  dimensionDriveParam,
  parseDimensionMeasure,
  scaledParamValue,
  splitDimensionCaption,
} from "../src/dimensionParam.js";

describe("dimension param writeback", () => {
  it("reads the measured number from caption prefixes", () => {
    expect(parseDimensionMeasure("120")).toBe(120);
    expect(parseDimensionMeasure("Ø 80")).toBe(80);
    expect(parseDimensionMeasure("SØ 48")).toBe(48);
    expect(parseDimensionMeasure("R 36")).toBe(36);
    expect(parseDimensionMeasure("90°")).toBe(90);
    expect(parseDimensionMeasure("⌒ 56.55")).toBe(56.55);
  });

  it("keeps form marks and units outside the editable number", () => {
    expect(splitDimensionCaption("120")).toEqual({
      prefix: "",
      measure: "120",
      suffix: "",
    });
    expect(splitDimensionCaption("Ø 80")).toEqual({
      prefix: "Ø ",
      measure: "80",
      suffix: "",
    });
    expect(splitDimensionCaption("SØ 48")).toEqual({
      prefix: "SØ ",
      measure: "48",
      suffix: "",
    });
    expect(splitDimensionCaption("R 36")).toEqual({
      prefix: "R ",
      measure: "36",
      suffix: "",
    });
    expect(splitDimensionCaption("90°")).toEqual({
      prefix: "",
      measure: "90",
      suffix: "°",
    });
    expect(splitDimensionCaption("⌒ 56.55")).toEqual({
      prefix: "⌒ ",
      measure: "56.55",
      suffix: "",
    });
    expect(splitDimensionCaption("120 mm")).toEqual({
      prefix: "",
      measure: "120",
      suffix: " mm",
    });
  });

  it("binds a badge that names a live parameter", () => {
    expect(dimensionDriveParam("L", { L: 120 })).toBe("L");
    expect(dimensionDriveParam("--L", { L: 120 })).toBe("L");
    expect(dimensionDriveParam("", { L: 120 })).toBeNull();
    expect(dimensionDriveParam("arc", { R: 36, sweep: 90 })).toBeNull();
  });

  it("scales the parameter with the edited measure", () => {
    expect(scaledParamValue(120, 120, 150)).toBe(150);
    expect(scaledParamValue(80, 80, 100)).toBe(100);
    expect(scaledParamValue(36, 56.55, 75.4)).toBeCloseTo(48, 2);
  });
});
