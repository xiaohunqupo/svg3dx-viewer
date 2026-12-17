import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { getPickData } from "../src/pick.js";
import { buildThreeObject } from "../src/primitive.js";
import { Svg3dxViewer } from "../src/scene.js";
import type { EvaluationResult, GeometryInstruction, NodeChange } from "../src/types.js";

const identity = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] };

function box(
  nodeId: string,
  length: number,
  width: number,
  height: number
): GeometryInstruction {
  return {
    type: "primitive",
    node_id: nodeId,
    kind: "box",
    params: { length, width, height },
    styles: {},
    transform: identity,
  };
}

function mainGroup(height0: number): GeometryInstruction {
  return {
    type: "group",
    node_id: "main",
    id: "main",
    styles: {},
    transform: identity,
    children: [
      box("main/box:0", 10, 10, height0),
      box("main/box:1", 5, 5, 5),
    ],
  };
}

function findByNodeId(root: THREE.Object3D, nodeId: string): THREE.Object3D | null {
  let hit: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (getPickData(obj)?.nodeId === nodeId) hit = obj;
  });
  return hit;
}

describe("Svg3dxViewer.applyUpdateChanges in-place", () => {
  it("rebuilds only the changed primitive leaf; sibling Object3D stays", () => {
    const viewer = new Svg3dxViewer(new THREE.Scene());
    const group = buildThreeObject(mainGroup(10), "solid", "defs:main");
    expect(group).toBeTruthy();
    group!.userData.svg3dxGroupId = "main";
    viewer.root.add(group!);

    const siblingBefore = findByNodeId(viewer.root, "main/box:1");
    const changedBefore = findByNodeId(viewer.root, "main/box:0");
    expect(siblingBefore).toBeTruthy();
    expect(changedBefore).toBeTruthy();

    const next = mainGroup(40);
    const result: EvaluationResult = {
      instructions: [next],
      models: [],
      active_model: null,
      warnings: [],
    };
    const changes: NodeChange[] = [
      {
        node_id: "main/box:0",
        kind: "updated",
        instruction: (next as Extract<GeometryInstruction, { type: "group" }>).children[0]!,
        fields: { params: true, transform: false, styles: false, structure: false },
      },
    ];

    expect(viewer.applyUpdateChanges(changes, result)).toBe(true);

    const siblingAfter = findByNodeId(viewer.root, "main/box:1");
    const changedAfter = findByNodeId(viewer.root, "main/box:0");
    expect(siblingAfter).toBe(siblingBefore);
    expect(changedAfter).toBeTruthy();
    expect(changedAfter).not.toBe(changedBefore);
    expect(getPickData(changedAfter!)?.nodeId).toBe("main/box:0");
    expect(getPickData(changedAfter!)?.treePath).toBe("defs:main.0");

    viewer.clear();
  });

  it("empty changes keep the live scene (no wipe)", () => {
    const viewer = new Svg3dxViewer(new THREE.Scene());
    const group = buildThreeObject(mainGroup(10), "solid", "defs:main");
    expect(group).toBeTruthy();
    group!.userData.svg3dxGroupId = "main";
    viewer.root.add(group!);
    const before = findByNodeId(viewer.root, "main/box:0");
    expect(before).toBeTruthy();

    const result: EvaluationResult = {
      instructions: [mainGroup(10)],
      models: [],
      active_model: null,
      warnings: [],
    };
    expect(viewer.applyUpdateChanges([], result)).toBe(true);
    expect(findByNodeId(viewer.root, "main/box:0")).toBe(before);
    viewer.clear();
  });
});
