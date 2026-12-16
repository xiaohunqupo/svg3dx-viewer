import { describe, expect, it } from "vitest";
import { collectClockTracks } from "../src/animation/collectTracks.js";
import type { EvaluationResult } from "../src/types.js";
import type { AnimationDesc } from "../src/animation/types.js";

const rootSpin: AnimationDesc = {
  kind: "param",
  attribute_name: "--Spin",
  parent_tag: "svg",
  root_scope: true,
  timing: { from: "0", to: "360", dur: "4s" },
};

const childH: AnimationDesc = {
  kind: "param",
  attribute_name: "--H",
  parent_tag: "svg",
  root_scope: true,
  timing: { from: "60", to: "140", dur: "4s" },
};

describe("collectClockTracks", () => {
  it("includes nested recipe animations tagged by href", () => {
    const result = {
      instructions: [
        {
          type: "group",
          node_id: "g0",
          id: "assembly",
          children: [
            {
              type: "svg3dx_ref",
              node_id: "n0",
              href: "parts/nested-child-animate.svg3dx",
              model: "solid-view",
              nested_key: "parts/nested-child-animate.svg3dx|solid-view",
              styles: {},
              transform: { m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] },
            },
          ],
          styles: {},
          transform: { m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] },
        },
      ],
      models: [],
      materials: [],
      textures: [],
      warnings: [],
      animations: [rootSpin],
      nested: {
        "parts/nested-child-animate.svg3dx|solid-view": {
          instructions: [],
          models: [],
          materials: [],
          textures: [],
          warnings: [],
          animations: [childH],
        },
      },
    } as EvaluationResult;

    const tracks = collectClockTracks(result);
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toEqual({ sourceUrl: null, desc: rootSpin });
    expect(tracks[1]).toEqual({
      sourceUrl: "parts/nested-child-animate.svg3dx",
      desc: childH,
    });
  });

  it("dedupes nested animations by recipe URL", () => {
    const nestedResult = {
      instructions: [],
      models: [],
      materials: [],
      textures: [],
      warnings: [],
      animations: [childH],
    };
    const result = {
      instructions: [],
      models: [],
      materials: [],
      textures: [],
      warnings: [],
      animations: [],
      nested: {
        "parts/a.svg3dx|m|": nestedResult,
        "parts/a.svg3dx|m|--H=1": nestedResult,
      },
    } as EvaluationResult;

    const tracks = collectClockTracks(result);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.sourceUrl).toBe("parts/a.svg3dx");
  });
});
