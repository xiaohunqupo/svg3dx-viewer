/**
 * Z_DBWeb lightweight model-browser viewport interaction (orbit / pan / wheel dolly).
 * First-person walk (hold RMB) lives in `browseFirstPerson.ts`.
 */
import * as THREE from "three";

/** Same numeric damping as Z_DBWeb orbit + wheel inertia. */
export const BROWSE_DAMPING = 0.28;
export const WHEEL_SETTLE = 0.01;
/**
 * Min camera–target distance while zooming in. Crossing the target flips
 * OrbitControls lookAt / XYZ. Remaining dolly past this pushes both together.
 */
export const WHEEL_PIVOT_FOLLOW = 0.4;
export const WHEEL_STEP_FRAC = 0.14;
export const WHEEL_STEP_MIN = 0.35;
export const WHEEL_STEP_MAX = 60;

const _viewDir = new THREE.Vector3();
const _upZ = new THREE.Vector3(0, 0, 1);

/** Normalize wheel delta to a signed step count (line / page / pixel modes). */
export function browseWheelUnits(event: WheelEvent): number {
  let raw: number;
  if (event.deltaMode === 1) raw = event.deltaY; // DOM_DELTA_LINE
  else if (event.deltaMode === 2) raw = event.deltaY * 16; // DOM_DELTA_PAGE
  else raw = event.deltaY / 100; // DOM_DELTA_PIXEL
  return Math.sign(-raw) * Math.min(Math.abs(raw), 3);
}

/** World-unit dolly / first-person nudge for one wheel tick batch. */
export function browseWheelStepDistance(reach: number, units: number): number {
  return (
    THREE.MathUtils.clamp(reach * WHEEL_STEP_FRAC, WHEEL_STEP_MIN, WHEEL_STEP_MAX) *
    units
  );
}

/** Minimal OrbitControls surface used by browse interaction. */
export type BrowseOrbitControls = {
  enableDamping: boolean;
  dampingFactor: number;
  enableZoom: boolean;
  mouseButtons: {
    LEFT?: THREE.MOUSE | null;
    MIDDLE?: THREE.MOUSE | null;
    RIGHT?: THREE.MOUSE | null;
  };
};

/**
 * Apply Z_DBWeb OrbitControls mapping:
 * LMB rotate, MMB pan, RMB unbound (hosts may use click / dblclick),
 * built-in zoom off (custom wheel dolly instead).
 */
export function configureBrowseOrbitControls(
  controls: BrowseOrbitControls
): void {
  controls.enableDamping = true;
  controls.dampingFactor = BROWSE_DAMPING;
  controls.enableZoom = false;
  controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
  controls.mouseButtons.RIGHT = null;
}

/**
 * On orbit start: keep camera.up = Z and nudge off the pole so OrbitControls
 * does not go singular (Z_DBWeb `onPreviewControlsStart`).
 */
export function onBrowseOrbitStart(
  camera: THREE.PerspectiveCamera,
  controls: { target: THREE.Vector3; update: () => void },
  options: { skip?: boolean } = {}
): void {
  if (options.skip) return;
  if (camera.up.distanceToSquared(_upZ) <= 1e-9) return;
  camera.up.copy(_upZ);
  camera.getWorldDirection(_viewDir);
  if (Math.abs(_viewDir.z) > 0.999) {
    const dist = camera.position.distanceTo(controls.target);
    camera.position.x = controls.target.x;
    camera.position.y =
      controls.target.y + dist * 0.0001 * Math.sign(_viewDir.z || 1);
  }
  camera.lookAt(controls.target);
  controls.update();
}

/** Clip planes from Z_DBWeb `fitCameraToBox`. */
export function browseFitClipPlanes(dist: number): { near: number; far: number } {
  const d = Math.max(dist, 1e-4);
  return {
    near: Math.max(d / 2000, 0.05),
    far: Math.max(d * 80, 20000),
  };
}

/**
 * Inertial view-axis dolly. Call `addWheel` from the canvas wheel listener and
 * `step` once per animation frame while inertia remains.
 */
export class BrowseWheelDolly {
  inertia = 0;
  private readonly viewDir = new THREE.Vector3();

  reset(): void {
    this.inertia = 0;
  }

  addWheel(
    event: WheelEvent,
    camera: THREE.PerspectiveCamera,
    controls: { target: THREE.Vector3 } | null
  ): boolean {
    const units = browseWheelUnits(event);
    if (!units) return false;
    const reach = controls
      ? camera.position.distanceTo(controls.target)
      : 12;
    this.inertia += browseWheelStepDistance(reach, units);
    return true;
  }

  /**
   * @returns true while inertia is still draining (keep the render loop alive).
   */
  step(
    camera: THREE.PerspectiveCamera,
    controls: { target: THREE.Vector3; update: () => void } | null
  ): boolean {
    if (!this.inertia) return false;
    const step = this.inertia * BROWSE_DAMPING;
    this.inertia *= 1 - BROWSE_DAMPING;
    camera.getWorldDirection(this.viewDir);
    if (controls) {
      // Dolly along view: +step approaches target. Large inertia can overshoot
      // past the target in one frame; OrbitControls then lookAt-flips XYZ.
      const dist = camera.position.distanceTo(controls.target);
      if (step > 0 && dist - step < WHEEL_PIVOT_FOLLOW) {
        const approach = Math.max(0, dist - WHEEL_PIVOT_FOLLOW);
        if (approach > 0) camera.position.addScaledVector(this.viewDir, approach);
        const remain = step - approach;
        camera.position.addScaledVector(this.viewDir, remain);
        controls.target.addScaledVector(this.viewDir, remain);
      } else {
        camera.position.addScaledVector(this.viewDir, step);
      }
      controls.update();
    } else {
      camera.position.addScaledVector(this.viewDir, step);
    }
    if (Math.abs(this.inertia) < WHEEL_SETTLE) {
      this.inertia = 0;
      return false;
    }
    return true;
  }
}
