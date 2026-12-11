import { describe, expect, it } from "vitest";
import { buildSvg2dObjects } from "../src/svg2d.js";

describe("buildSvg2dObjects local <use>", () => {
  it("resolves local #id references from defs", () => {
    const svg = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs>
    <rect id="r" x="0" y="0" width="10" height="10" fill="#f00"/>
  </defs>
  <use href="#r" x="20" y="30"/>
</svg>`;
    const root = buildSvg2dObjects(svg);
    expect(root).not.toBeNull();
    let found = false;
    root!.traverse((o) => {
      if (o.name === "use:r") found = true;
    });
    expect(found).toBe(true);
  });

  it("returns null for empty plain svg without drawable content", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"></svg>`;
    expect(buildSvg2dObjects(svg)).toBeNull();
  });
});
