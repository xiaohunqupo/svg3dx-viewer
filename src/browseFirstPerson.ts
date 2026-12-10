/**
 * Z_DBWeb model-browser first-person walk (hold RMB → WASD).
 * Z-up CAD space; no UI chrome / status hints.
 */
import * as THREE from "three";

/** Baseline walk speed in Z_DBWeb meter scenes; scaled for svg3dx units. */
const MOVE_SPEED = 12;
const LOOK_SENS = 0.0022;
const EYE_HEIGHT = 1.7;
const GRAVITY = 28;
const JUMP_SPEED = 8.5;
const FALL_RESET_Z = -999999;
const PITCH_LIMIT = 1.45;

const SPEED_MUL: Record<string, number> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
  Numpad1: 1,
  Numpad2: 2,
  Numpad3: 3,
  Numpad4: 4,
};

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return !!el.closest("input, textarea, select, [contenteditable='true']");
}

export type BrowseFirstPersonState = {
  /** True = fly mode; false = gravity / walk mode. */
  fly: boolean;
  /** Active 1–4 speed multiplier. */
  speedMul: number;
};

export type BrowseFirstPerson = {
  readonly active: boolean;
  readonly state: BrowseFirstPersonState;
  enter: () => void;
  exit: () => void;
  look: (dx: number, dy: number) => void;
  nudge: (distance: number) => void;
  update: (dt: number) => boolean;
  onKeyDown: (event: KeyboardEvent) => void;
  onKeyUp: (event: KeyboardEvent) => void;
  dispose: () => void;
};

export function createBrowseFirstPerson(options: {
  getCamera: () => THREE.PerspectiveCamera | null;
  /** Optional floor / reset height in world Z (defaults to EYE_HEIGHT). */
  getEyeFloorZ?: () => number;
  /**
   * World-unit walk speed for multiplier 1. Hosts should scale this to the
   * current model / orbit size — fixed `12` feels frozen on large svg3dx docs.
   */
  getMoveScale?: () => number;
  onInvalidate?: () => void;
  /** Fired when fly / speed mul changes (and once on enter). */
  onStateChange?: (state: BrowseFirstPersonState) => void;
}): BrowseFirstPerson {
  const keys = new Set<string>();
  let active = false;
  let fly = true;
  let speedMul = 1;
  let yaw = 0;
  let pitch = 0;
  let vz = 0;
  let onGround = false;
  const lookDir = new THREE.Vector3();
  const move = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();

  function floorZ(): number {
    const z = options.getEyeFloorZ?.();
    return Number.isFinite(z) ? (z as number) : EYE_HEIGHT;
  }

  /** Unit walk speed (mul=1); never below the meter-scene baseline. */
  function unitSpeed(): number {
    const s = options.getMoveScale?.();
    if (Number.isFinite(s) && (s as number) > 0) {
      return Math.max(s as number, MOVE_SPEED * 0.25);
    }
    return MOVE_SPEED;
  }

  function syncLookFromCamera(): void {
    const camera = options.getCamera();
    if (!camera) return;
    camera.getWorldDirection(lookDir);
    yaw = Math.atan2(lookDir.x, lookDir.y);
    pitch = Math.asin(THREE.MathUtils.clamp(lookDir.z, -1, 1));
  }

  function applyLook(): void {
    const camera = options.getCamera();
    if (!camera) return;
    lookDir.set(
      Math.sin(yaw) * Math.cos(pitch),
      Math.cos(yaw) * Math.cos(pitch),
      Math.sin(pitch)
    );
    camera.up.set(0, 0, 1);
    camera.lookAt(
      camera.position.x + lookDir.x,
      camera.position.y + lookDir.y,
      camera.position.z + lookDir.z
    );
  }

  function resetAboveFloor(): void {
    const camera = options.getCamera();
    if (!camera) return;
    camera.position.z = Math.max(camera.position.z, floorZ() + 8);
    vz = 0;
    onGround = false;
    applyLook();
  }

  function emitState(): void {
    options.onStateChange?.({ fly, speedMul });
  }

  function enter(): void {
    if (active) return;
    active = true;
    vz = 0;
    syncLookFromCamera();
    applyLook();
    emitState();
    options.onInvalidate?.();
  }

  function exit(): void {
    if (!active) return;
    active = false;
    keys.clear();
    vz = 0;
    options.onInvalidate?.();
  }

  function look(dx: number, dy: number): void {
    if (!active) return;
    yaw += dx * LOOK_SENS;
    pitch = THREE.MathUtils.clamp(
      pitch - dy * LOOK_SENS,
      -PITCH_LIMIT,
      PITCH_LIMIT
    );
    applyLook();
    options.onInvalidate?.();
  }

  function nudge(distance: number): void {
    if (!active) return;
    const camera = options.getCamera();
    if (!camera || !Number.isFinite(distance) || distance === 0) return;
    lookDir.set(
      Math.sin(yaw) * Math.cos(pitch),
      Math.cos(yaw) * Math.cos(pitch),
      Math.sin(pitch)
    );
    // `distance` is already a world dolly step; only apply the 1–4 multiplier.
    camera.position.addScaledVector(lookDir, distance * speedMul);
    const eye = floorZ();
    if (!fly && camera.position.z < eye) {
      camera.position.z = eye;
      vz = 0;
      onGround = true;
    }
    applyLook();
    options.onInvalidate?.();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!active || isTypingTarget(event.target)) return;
    const code = event.code;
    if (code === "KeyQ") {
      if (event.repeat) return;
      event.preventDefault();
      fly = !fly;
      vz = 0;
      emitState();
      options.onInvalidate?.();
      return;
    }
    if (SPEED_MUL[code]) {
      if (event.repeat) return;
      event.preventDefault();
      speedMul = SPEED_MUL[code]!;
      emitState();
      options.onInvalidate?.();
      return;
    }
    if (
      code === "KeyA" ||
      code === "KeyS" ||
      code === "KeyD" ||
      code === "KeyW" ||
      code === "KeyC" ||
      code === "KeyV" ||
      code === "Space"
    ) {
      event.preventDefault();
      keys.add(code);
      options.onInvalidate?.();
    }
  }

  function onKeyUp(event: KeyboardEvent): void {
    keys.delete(event.code);
  }

  function update(dt: number): boolean {
    if (!active) return false;
    const camera = options.getCamera();
    if (!camera) return false;
    const t = Math.min(dt, 0.05);
    const eye = floorZ();
    if (fly) {
      fwd.set(
        Math.sin(yaw) * Math.cos(pitch),
        Math.cos(yaw) * Math.cos(pitch),
        Math.sin(pitch)
      );
    } else {
      fwd.set(Math.sin(yaw), Math.cos(yaw), 0);
    }
    right.set(Math.cos(yaw), -Math.sin(yaw), 0);
    move.set(0, 0, 0);
    if (keys.has("KeyW")) move.add(fwd);
    if (keys.has("KeyS")) move.sub(fwd);
    if (keys.has("KeyD")) move.add(right);
    if (keys.has("KeyA")) move.sub(right);
    const unit = unitSpeed();
    const moveSpeed = unit * speedMul;
    // Keep jump / gravity ratios from the meter-scene tuning.
    const jump = unit * (JUMP_SPEED / MOVE_SPEED);
    const grav = unit * (GRAVITY / MOVE_SPEED);
    if (move.lengthSq() > 0) move.normalize().multiplyScalar(moveSpeed * t);
    camera.position.x += move.x;
    camera.position.y += move.y;
    if (fly) camera.position.z += move.z;

    if (keys.has("KeyV")) camera.position.z += moveSpeed * t;
    if (keys.has("KeyC")) camera.position.z -= moveSpeed * t;

    if (fly) {
      if (keys.has("Space")) vz = jump;
      vz = Math.max(0, vz - grav * 0.35 * t);
      camera.position.z += vz * t;
      onGround = false;
    } else {
      if (keys.has("Space") && onGround) {
        vz = jump;
        onGround = false;
      }
      vz -= grav * t;
      camera.position.z += vz * t;
      if (camera.position.z <= eye) {
        camera.position.z = eye;
        vz = 0;
        onGround = true;
      } else {
        onGround = false;
      }
    }

    if (camera.position.z < FALL_RESET_Z) resetAboveFloor();
    applyLook();
    return true;
  }

  return {
    get active() {
      return active;
    },
    get state() {
      return { fly, speedMul };
    },
    enter,
    exit,
    look,
    nudge,
    update,
    onKeyDown,
    onKeyUp,
    dispose() {
      exit();
    },
  };
}
