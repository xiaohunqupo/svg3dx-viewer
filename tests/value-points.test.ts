import { describe, expect, it } from "vitest";
import { flattenNumbers, pointsFromValue } from "../src/valuePoints.js";

describe("flattenNumbers / pointsFromValue", () => {
  it("flattens nested arrays and typed arrays", () => {
    expect(flattenNumbers([1, [2, 3], new Float64Array([4, 5])])).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it("builds Vector3 triples and drops trailing junk", () => {
    const pts = pointsFromValue([0, 0, 0, 1, 2, 3, 9]);
    expect(pts).toHaveLength(2);
    expect(pts[1]!.toArray()).toEqual([1, 2, 3]);
  });
});
