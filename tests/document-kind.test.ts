import { describe, expect, it } from "vitest";
import {
  emptyEvaluationResult,
  isSvg3dxDocument,
} from "../src/documentKind.js";

describe("isSvg3dxDocument", () => {
  it("detects draft 0.2 namespace on root", () => {
    const ok = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:s3dx="urn:s3dx:draft:0.2"></svg>`;
    expect(isSvg3dxDocument(ok)).toBe(true);
  });

  it("rejects plain SVG and draft 0.1", () => {
    expect(isSvg3dxDocument(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)).toBe(
      false
    );
    expect(
      isSvg3dxDocument(
        `<svg xmlns:s3dx="urn:s3dx:draft:0.1" xmlns="http://www.w3.org/2000/svg"></svg>`
      )
    ).toBe(false);
  });
});

describe("emptyEvaluationResult", () => {
  it("returns a blank shell with optional warnings", () => {
    const r = emptyEvaluationResult(["w"]);
    expect(r.instructions).toEqual([]);
    expect(r.warnings).toEqual(["w"]);
    expect(r.active_model).toBeNull();
  });
});
