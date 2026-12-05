import * as THREE from "three";
import { getDefaultSvg2dFont } from "./svg2d.js";

export type PlaneHelperOptions = {
  /** Bottom-edge tick + numeric label. Default true (world grid). Section overlays pass false. */
  showScaleBar?: boolean;
};

/**
 * World XY reference plane (svg3dx Z-up): outer rectangle + semi-transparent fill
 * + optional scale tick on the bottom edge (left/bottom borders already form the L).
 * No interior grid lines — AxesHelper owns the RGB frame.
 */
export class PlaneHelper extends THREE.Group {
  readonly isSvg3dxPlaneHelper = true;

  private readonly size: number;
  private readonly showScaleBar: boolean;
  private readonly border: THREE.LineLoop;
  private readonly fill: THREE.Mesh;
  private readonly scaleTick: THREE.Line;
  private readonly scaleLabel: THREE.Mesh;
  private readonly scaleTickPos: THREE.BufferAttribute;
  private lastScaleKey = "";

  constructor(
    size = 10,
    color: THREE.ColorRepresentation = 0x7eb6e8,
    options?: PlaneHelperOptions
  ) {
    super();
    this.name = "svg3dx-world-plane";
    this.size = size;
    this.showScaleBar = options?.showScaleBar !== false;

    const half = size / 2;
    const c = new THREE.Color(color);

    const borderGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-half, -half, 0),
      new THREE.Vector3(half, -half, 0),
      new THREE.Vector3(half, half, 0),
      new THREE.Vector3(-half, half, 0),
    ]);
    // Priority: AxesHelper > PlaneHelper > other scene solids (see createViewer).
    const planeRenderOrder = 1;

    const borderMat = new THREE.LineBasicMaterial({
      color: c,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      // Bias toward camera so coplanar entity edges lose to the frame.
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.border = new THREE.LineLoop(borderGeom, borderMat);
    this.border.name = "svg3dx-world-plane-border";
    this.border.renderOrder = planeRenderOrder;

    const fillGeom = new THREE.PlaneGeometry(size, size);
    const fillMat = new THREE.MeshBasicMaterial({
      color: c,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      // Win z-fighting against coplanar entity faces; still occluded when behind.
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.fill = new THREE.Mesh(fillGeom, fillMat);
    this.fill.name = "svg3dx-world-plane-fill";
    this.fill.renderOrder = planeRenderOrder;

    // Same depth / offset policy as border+fill so ticks & labels occlude
    // correctly with scene solids (not always-on-top via depthTest:false).
    const scaleMat = new THREE.LineBasicMaterial({
      color: c,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.scaleTickPos = new THREE.BufferAttribute(new Float32Array(6), 3);
    const tickGeom = new THREE.BufferGeometry();
    tickGeom.setAttribute("position", this.scaleTickPos);
    this.scaleTick = new THREE.Line(tickGeom, scaleMat);
    this.scaleTick.name = "svg3dx-world-plane-scale";
    this.scaleTick.renderOrder = planeRenderOrder;
    this.scaleTick.frustumCulled = false;

    const labelMat = new THREE.MeshBasicMaterial({
      color: c,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.scaleLabel = new THREE.Mesh(new THREE.BufferGeometry(), labelMat);
    this.scaleLabel.name = "svg3dx-world-plane-scale-label";
    this.scaleLabel.renderOrder = planeRenderOrder;
    this.scaleLabel.frustumCulled = false;
    this.scaleLabel.visible = false;

    this.add(this.fill);
    this.add(this.border);
    this.add(this.scaleTick);
    this.add(this.scaleLabel);
    this.renderOrder = planeRenderOrder;

    if (!this.showScaleBar) {
      this.scaleTick.visible = false;
      this.scaleLabel.visible = false;
    } else {
      this.syncScaleBar(size);
    }
  }

  /**
   * Place one inward tick on the bottom border at a nice world length from the
   * left-bottom corner. Left + bottom borders already provide the L reference.
   */
  syncScaleBar(worldPlaneSize: number): void {
    if (!this.showScaleBar) return;
    const edge = Math.max(worldPlaneSize, 1e-6);
    const niceWorld = niceWorldLengthAtMost(edge * 0.22, edge * 0.85);
    // Local length must track `edge`: PlaneHelper.scale = edge/this.size, so
    // world(tick) = localLen * scale = niceWorld. Skipping this when only the
    // label stayed "50" left the tick at a stale localLen (wrong world length).
    const localLen = (niceWorld / edge) * this.size;
    const label = formatScaleWorld(niceWorld);

    const half = this.size / 2;
    const tick = this.size * 0.0175;
    const fontSize = this.size * 0.025;
    // Bottom edge y = −half; measure from left corner (−half, −half) along +X.
    const xTick = -half + localLen;
    const y = -half;
    const labelX = (-half + xTick) * 0.5;
    const labelY = -half + Math.max(tick * 0.15, fontSize * 0.08);

    const pos = this.scaleTickPos.array as Float32Array;
    pos[0] = xTick;
    pos[1] = y;
    pos[2] = 0;
    pos[3] = xTick;
    pos[4] = y + tick;
    pos[5] = 0;
    this.scaleTickPos.needsUpdate = true;
    this.scaleTick.geometry.computeBoundingSphere();

    const key = `${niceWorld}|${label}`;
    if (key !== this.lastScaleKey) {
      this.lastScaleKey = key;
      // Midway between left corner and tick, just inside the bottom edge.
      this.setScaleLabel(label, labelX, labelY, fontSize);
    } else if (this.scaleLabel.visible) {
      this.scaleLabel.position.set(labelX, labelY, 0);
    }
  }

  dispose(): void {
    this.border.geometry.dispose();
    (this.border.material as THREE.Material).dispose();
    this.fill.geometry.dispose();
    (this.fill.material as THREE.Material).dispose();
    this.scaleTick.geometry.dispose();
    (this.scaleTick.material as THREE.Material).dispose();
    this.scaleLabel.geometry.dispose();
    (this.scaleLabel.material as THREE.Material).dispose();
  }

  /** Flat glyph mesh on the XY plane (not a camera-facing billboard). */
  private setScaleLabel(
    text: string,
    x: number,
    baselineY: number,
    fontSize: number
  ): void {
    const shapes = getDefaultSvg2dFont().generateShapes(text, fontSize);
    this.scaleLabel.geometry.dispose();
    if (!shapes.length) {
      this.scaleLabel.geometry = new THREE.BufferGeometry();
      this.scaleLabel.visible = false;
      return;
    }
    const geometry = new THREE.ShapeGeometry(shapes);
    geometry.computeBoundingBox();
    const bb = geometry.boundingBox;
    if (bb) {
      const width = bb.max.x - bb.min.x;
      geometry.translate(-bb.min.x - width / 2, -bb.min.y, 0);
    }
    this.scaleLabel.geometry = geometry;
    this.scaleLabel.position.set(x, baselineY, 0);
    this.scaleLabel.visible = true;
  }
}

/** 1–2–5 series nearest to `target`. */
function niceWorldLength(target: number): number {
  const raw = Math.max(Math.abs(target), 1e-12);
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const frac = raw / base;
  let nice: number;
  if (frac < 1.5) nice = 1;
  else if (frac < 3.5) nice = 2;
  else if (frac < 7.5) nice = 5;
  else nice = 10;
  return nice * base;
}

/** Prefer a 1–2–5 length near `target`, never exceeding `max`. */
function niceWorldLengthAtMost(target: number, max: number): number {
  const cap = Math.max(max, 1e-12);
  let nice = niceWorldLength(Math.min(Math.max(target, 1e-12), cap));
  // Rounding can step above `cap` (e.g. 0.22·edge → next 1–2–5 rung).
  while (nice > cap + 1e-12) {
    const exp = Math.floor(Math.log10(nice));
    const base = 10 ** exp;
    const rung = nice / base;
    if (rung > 5) nice = 5 * base;
    else if (rung > 2) nice = 2 * base;
    else if (rung > 1) nice = 1 * base;
    else nice = 5 * 10 ** (exp - 1);
  }
  return Math.max(nice, 1e-12);
}

function formatScaleWorld(n: number): string {
  const a = Math.abs(n);
  if (a === 0) return "0";
  if (a >= 1e6 || (a < 1e-3 && a > 0)) {
    return n.toExponential(1).replace(/\.0e/, "e");
  }
  if (a >= 100) return String(Math.round(n));
  if (a >= 10) {
    const v = Math.round(n * 10) / 10;
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
  }
  if (Number.isInteger(n)) return String(n);
  return String(parseFloat(n.toPrecision(3)));
}
