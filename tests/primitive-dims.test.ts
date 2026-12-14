import { describe, expect, it } from "vitest";
import { buildPrimitive } from "../src/primitive.js";
import { buildExtrudeGeometry, buildRevolveGeometry } from "../src/solids.js";

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

const rectSection = {
  shapes: [{ tag: "rect", x: 10, y: 0, width: 20, height: 40 }],
};

describe("primitive non-positive dimensions (spec §3.2.2)", () => {
  it("skips cylinder with height 0 or diameter 0", () => {
    expect(
      buildPrimitive(
        "cylinder",
        { diameter: 100, height: 0 },
        identity,
        "solid"
      )
    ).toBeNull();
    expect(
      buildPrimitive(
        "cylinder",
        { diameter: 0, height: 100 },
        identity,
        "solid"
      )
    ).toBeNull();
  });

  it("draws a normal cylinder", () => {
    expect(
      buildPrimitive(
        "cylinder",
        { diameter: 100, height: 100 },
        identity,
        "solid"
      )
    ).not.toBeNull();
  });

  it("skips sphere with radius 0", () => {
    expect(
      buildPrimitive("sphere", { radius: 0 }, identity, "solid")
    ).toBeNull();
  });

  it("skips box with a zero edge", () => {
    expect(
      buildPrimitive(
        "box",
        { length: 100, width: 100, height: 0 },
        identity,
        "solid"
      )
    ).toBeNull();
  });

  it("allows cone tip topDiameter=0 but skips zero height / bottom", () => {
    expect(
      buildPrimitive(
        "cone",
        { bottomDiameter: 100, topDiameter: 0, height: 100 },
        identity,
        "solid"
      )
    ).not.toBeNull();
    expect(
      buildPrimitive(
        "cone",
        { bottomDiameter: 100, topDiameter: 0, height: 0 },
        identity,
        "solid"
      )
    ).toBeNull();
    expect(
      buildPrimitive(
        "cone",
        { bottomDiameter: 0, topDiameter: 40, height: 100 },
        identity,
        "solid"
      )
    ).toBeNull();
  });

  it("skips prism with non-positive height or radius", () => {
    expect(
      buildPrimitive(
        "prism",
        { sides: 6, radius: 50, height: 0 },
        identity,
        "solid"
      )
    ).toBeNull();
    expect(
      buildPrimitive(
        "prism",
        { sides: 6, radius: 0, height: 100 },
        identity,
        "solid"
      )
    ).toBeNull();
  });

  it("skips sector-cylinder with height 0 or angle 0", () => {
    expect(
      buildPrimitive(
        "sector-cylinder",
        { diameter: 100, height: 0, angle: 90 },
        identity,
        "solid"
      )
    ).toBeNull();
    expect(
      buildPrimitive(
        "sector-cylinder",
        { diameter: 100, height: 100, angle: 0 },
        identity,
        "solid"
      )
    ).toBeNull();
  });

  it("skips torus with angle 0 or non-positive diameters", () => {
    expect(
      buildPrimitive(
        "torus",
        { diameter1: 100, diameter2: 25, angle: 0 },
        identity,
        "solid"
      )
    ).toBeNull();
    expect(
      buildPrimitive(
        "torus",
        { diameter1: 0, diameter2: 25 },
        identity,
        "solid"
      )
    ).toBeNull();
  });

  it("skips extrude with length 0 (no ε clamp)", () => {
    expect(buildExtrudeGeometry(rectSection, undefined, 0)).toBeNull();
    expect(
      buildPrimitive(
        "extrude",
        { length: 0, section: rectSection },
        identity,
        "solid"
      )
    ).toBeNull();
  });

  it("skips revolve with angle 0", () => {
    expect(buildRevolveGeometry(rectSection, 0, true)).toBeNull();
    expect(
      buildPrimitive(
        "revolve",
        { angle: 0, solid: true, section: rectSection },
        identity,
        "solid"
      )
    ).toBeNull();
  });
});
