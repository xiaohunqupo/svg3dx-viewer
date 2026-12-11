import { describe, expect, it } from "vitest";
import {
  extractStyleParams,
  externalOverridesFromDisplay,
  paramValuesEqual,
  pruneOverridesToSeed,
  seedParamsFromDeclared,
} from "../src/params.js";

describe("extractStyleParams", () => {
  it("reads :root direct literals", () => {
    const svg = `<svg><style>:root { --w: 12; --on: true; --label: hello; }</style></svg>`;
    expect(extractStyleParams(svg)).toEqual({
      w: 12,
      on: true,
      label: "hello",
    });
  });

  it("later :root blocks win; skips var()/calc()", () => {
    const svg = `<svg><style>
      :root { --a: 1; --b: var(--a); }
      :root { --a: 2; --c: calc(1 + 2); }
    </style></svg>`;
    expect(extractStyleParams(svg)).toEqual({ a: 2 });
  });

  it("strips CSS comments so } inside them does not truncate", () => {
    const svg = `<svg><style>:root { /* } */ --x: 3; }</style></svg>`;
    expect(extractStyleParams(svg)).toEqual({ x: 3 });
  });
});

describe("seedParamsFromDeclared", () => {
  it("keeps vector defaults space-separated (not comma)", () => {
    const seeded = seedParamsFromDeclared([
      { name: "axis", external: true, default: [1, 0, 0] },
      { name: "scale", external: true, default: [2] },
      { name: "hidden", external: false, default: 9 },
    ]);
    expect(seeded).toEqual({ axis: "1 0 0", scale: 2 });
  });

  it("falls back to extractStyleParams when no external decls", () => {
    const svg = `<svg><style>:root { --w: 5; }</style></svg>`;
    expect(seedParamsFromDeclared([{ name: "x", external: false, default: 1 }], svg)).toEqual({
      w: 5,
    });
  });
});

describe("param helpers", () => {
  it("paramValuesEqual coerces string/number", () => {
    expect(paramValuesEqual(1, "1")).toBe(true);
    expect(paramValuesEqual(true, false)).toBe(false);
  });

  it("pruneOverridesToSeed drops keys left the whitelist", () => {
    expect(pruneOverridesToSeed({ a: 1, b: 2 }, { a: 0 })).toEqual({ a: 1 });
  });

  it("externalOverridesFromDisplay keeps only diffs from seed", () => {
    expect(
      externalOverridesFromDisplay({ a: 1, b: 2, c: 3 }, { a: 1, b: 0 })
    ).toEqual({ b: 2 });
  });
});
