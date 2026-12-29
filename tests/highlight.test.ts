import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildPrimitive } from "../src/primitive.js";
import { SelectionHighlight } from "../src/highlight.js";
import { SELECTION_EDGE } from "../src/selectionStyle.js";

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function linesOf(root: THREE.Object3D): THREE.Line[] {
  const lines: THREE.Line[] = [];
  root.traverse((obj) => {
    const line = obj as THREE.Line;
    if (line.isLine) lines.push(line);
  });
  return lines;
}

describe("SelectionHighlight", () => {
  it("restores a material shared by several annotation lines", () => {
    const dim = buildPrimitive(
      "dimension",
      { form: "linear", from: [0, 0, 0], to: [80, 0, 0], text: "80" },
      identity,
      "solid"
    )!;
    const lines = linesOf(dim);
    expect(lines.length).toBeGreaterThan(1);
    const material = lines[0]!.material as THREE.LineBasicMaterial;
    const original = material.color.getHex();
    expect(lines.every((line) => line.material === material)).toBe(true);

    const highlight = new SelectionHighlight();
    highlight.setObjects(lines, "defs:main.0");
    expect(material.color.getHex()).toBe(SELECTION_EDGE.getHex());
    highlight.clear();
    expect(material.color.getHex()).toBe(original);
  });
});
