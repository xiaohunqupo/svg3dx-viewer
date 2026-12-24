import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { classifyProfiles2D, parseFillRule } from "../src/profile.js";
import { parseSvgPathSubpaths2D } from "../src/section.js";
import { buildExtrudeGeometry, buildLoftGeometry } from "../src/solids.js";

describe("fill-rule profile holes", () => {
  it("classifies evenodd outer+inner as one profile with a hole", () => {
    const parts = parseSvgPathSubpaths2D(
      "M0 0 H100 V100 H0 Z M25 25 H75 V75 H25 Z"
    );
    const profiles = classifyProfiles2D(parts, "evenodd");
    expect(profiles).toHaveLength(1);
    expect(profiles[0]!.holes).toHaveLength(1);
    expect(profiles[0]!.outer.points.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps two disjoint closed subpaths as two islands", () => {
    const parts = parseSvgPathSubpaths2D(
      "M0 0 H10 V10 H0 Z M50 0 H60 V10 H50 Z"
    );
    const profiles = classifyProfiles2D(parts, "evenodd");
    expect(profiles.length).toBe(2);
    expect(profiles.every((p) => p.holes.length === 0)).toBe(true);
  });

  it("nonzero: island inside a hole stays a solid profile", () => {
    const outer = parseSvgPathSubpaths2D("M0 0 H100 V100 H0 Z")[0]!;
    const hole = parseSvgPathSubpaths2D("M15 15 H85 V85 H15 Z")[0]!;
    hole.points.reverse();
    hole.edgeGroups = [...hole.edgeGroups].reverse();
    const island = parseSvgPathSubpaths2D("M30 30 H70 V70 H30 Z")[0]!;
    const islandHole = parseSvgPathSubpaths2D("M40 40 H60 V60 H40 Z")[0]!;
    islandHole.points.reverse();
    islandHole.edgeGroups = [...islandHole.edgeGroups].reverse();
    const profiles = classifyProfiles2D(
      [outer, hole, island, islandHole],
      "nonzero"
    );
    expect(profiles).toHaveLength(2);
    expect(profiles.every((p) => p.holes.length === 1)).toBe(true);
  });

  it("nonzero: opposite winding child becomes a hole", () => {
    const outer = parseSvgPathSubpaths2D("M0 0 H100 V100 H0 Z")[0]!;
    const inner = parseSvgPathSubpaths2D("M25 25 H75 V75 H25 Z")[0]!;
    // Same subpath winding as outer in Y-up math → reverse for SVG nonzero hole.
    inner.points.reverse();
    inner.edgeGroups = [...inner.edgeGroups].reverse();
    const profiles = classifyProfiles2D([outer, inner], "nonzero");
    expect(profiles).toHaveLength(1);
    expect(profiles[0]!.holes).toHaveLength(1);
  });

  it("parseFillRule defaults to nonzero", () => {
    expect(parseFillRule(undefined)).toBe("nonzero");
    expect(parseFillRule("evenodd")).toBe("evenodd");
  });
});

describe("extrude with path holes", () => {
  it("extrudes an evenodd path as one hollow solid (more verts than outer-only)", () => {
    const section = {
      shapes: [
        {
          tag: "path",
          d: "M0 0 H100 V100 H0 Z M25 25 H75 V75 H25 Z",
          "fill-rule": "evenodd",
        },
      ],
    };
    const holed = buildExtrudeGeometry(section, [0, 0, 1], 20);
    expect(holed).not.toBeNull();
    const holedCount = (holed!.getAttribute("position") as THREE.BufferAttribute)
      .count;

    const outerOnly = {
      shapes: [
        {
          tag: "path",
          d: "M0 0 H100 V100 H0 Z",
          "fill-rule": "evenodd",
        },
      ],
    };
    const solid = buildExtrudeGeometry(outerOnly, [0, 0, 1], 20);
    expect(solid).not.toBeNull();
    const solidCount = (solid!.getAttribute("position") as THREE.BufferAttribute)
      .count;

    expect(holedCount).toBeGreaterThan(solidCount);

    holed!.computeBoundingBox();
    const bb = holed!.boundingBox!;
    expect(bb.max.x - bb.min.x).toBeGreaterThan(90);
    expect(bb.max.z - bb.min.z).toBeCloseTo(20, 5);
  });
});

describe("loft with matching holes", () => {
  it("lofts two holed sections into a continuous tunnel", () => {
    const mk = (z: number, scale: number) => ({
      transform: { m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, z] },
      shapes: [
        {
          tag: "path",
          d: `M${-50 * scale} ${-50 * scale} H${50 * scale} V${50 * scale} H${-50 * scale} Z M${-20 * scale} ${-20 * scale} H${20 * scale} V${20 * scale} H${-20 * scale} Z`,
          "fill-rule": "evenodd",
        },
      ],
    });
    const geom = buildLoftGeometry([mk(0, 1), mk(100, 0.8)], true, "linear");
    expect(geom).not.toBeNull();
    geom!.computeBoundingBox();
    const bb = geom!.boundingBox!;
    expect(bb.max.z - bb.min.z).toBeGreaterThan(80);
  });
});