import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildBoolOp } from "../src/bool.js";
import { buildThreeObject } from "../src/primitive.js";
import type { GeometryInstruction } from "../src/types.js";

const identityXf = { m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };

function box(
  length: number,
  width: number,
  height: number,
  center?: [number, number, number]
): GeometryInstruction {
  return {
    type: "primitive",
    node_id: "box",
    kind: "box",
    params: {
      length,
      width,
      height,
      ...(center ? { center } : {}),
    },
    styles: {},
    transform: identityXf,
  };
}

function sphere(radius: number): GeometryInstruction {
  return {
    type: "primitive",
    node_id: "sphere",
    kind: "sphere",
    params: { radius },
    styles: {},
    transform: identityXf,
  };
}

function resultTriangleCount(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((c) => {
    if (!(c as THREE.Mesh).isMesh || !c.userData?.svg3dxBoolResult) return;
    const g = (c as THREE.Mesh).geometry;
    n += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
  });
  return n;
}

describe("boolean CSG with three-mesh-bvh 0.10+", () => {
  const build = (inst: GeometryInstruction, mode = "solid") =>
    buildThreeObject(inst, mode);

  it("subtracts overlapping boxes into a non-empty watertight-ish result", () => {
    const root = buildBoolOp(
      {
        type: "bool_op",
        node_id: "bool-sub",
        op: "subtract",
        operands: [box(100, 100, 100), box(60, 60, 60, [20, 20, 20])],
        styles: { fill: "#888" },
        transform: identityXf,
      },
      "solid",
      build
    );
    expect(root).not.toBeNull();
    expect(root!.userData.svg3dxBoolHasResult).toBe(true);
    const tris = resultTriangleCount(root!);
    // Swiss-cheese / failed CSG historically produced empty or tiny meshes.
    expect(tris).toBeGreaterThan(12);
  });

  it("intersects sphere with box without collapsing", () => {
    const root = buildBoolOp(
      {
        type: "bool_op",
        node_id: "bool-int",
        op: "intersect",
        operands: [sphere(50), box(80, 80, 80, [-10, -10, -10])],
        styles: { fill: "#4af" },
        transform: identityXf,
      },
      "solid",
      build
    );
    expect(root).not.toBeNull();
    expect(root!.userData.svg3dxBoolHasResult).toBe(true);
    expect(resultTriangleCount(root!)).toBeGreaterThan(20);
  });
});
