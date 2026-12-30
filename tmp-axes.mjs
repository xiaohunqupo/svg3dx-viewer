import * as THREE from "three";
import { ensureDefaultFont } from "./src/fontOutlines.ts";
import { buildPrimitive } from "./src/primitive.ts";

await ensureDefaultFont();
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function axes(obj) {
  obj.updateMatrixWorld(true);
  let g = null;
  obj.traverse((c) => {
    if (!g && c.userData?.svg3dxGlyph) g = c;
  });
  const b = new THREE.Vector3(1, 0, 0).transformDirection(g.matrixWorld);
  const n = new THREE.Vector3(0, 0, 1).transformDirection(g.matrixWorld);
  const u = new THREE.Vector3(0, 1, 0).transformDirection(g.matrixWorld);
  const r = (v) => [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
  return { baseline: r(b), up: r(u), normal: r(n) };
}

const samples = {
  L: buildPrimitive(
    "dimension",
    { form: "linear", from: [0, 0, 0], to: [0, 0, 120], offset: [0, 104, 0], text: "120" },
    identity,
    "solid"
  ),
  D: buildPrimitive(
    "dimension",
    { form: "diameter", from: [-40, 0, 120], to: [40, 0, 120], offset: [0, -76, 24], text: "D 80" },
    identity,
    "solid"
  ),
  R: buildPrimitive(
    "dimension",
    {
      form: "radius",
      center: [-148, -18, 8],
      to: [-148, -54, 8],
      offset: [-52, 0, 8],
      text: "R 36",
    },
    identity,
    "solid"
  ),
  sweep: buildPrimitive(
    "dimension",
    {
      form: "angle",
      center: [-148, -18, 8],
      from: [-148, -54, 8],
      to: [-112, -18, 8],
      radius: 14,
      text: "90",
    },
    identity,
    "solid"
  ),
  local: buildPrimitive(
    "dimension",
    {
      form: "linear",
      from: [0, 0, 0],
      to: [0, 0, 120],
      offset: [0, 104, 0],
      "text-plane": "local",
      text: "120",
    },
    identity,
    "solid"
  ),
};

console.log(
  JSON.stringify(
    Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, axes(v)])),
    null,
    2
  )
);
