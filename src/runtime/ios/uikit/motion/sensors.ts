import { announceMotionAccess, motionPermissionSupported } from "./access";
import { accelerationScale, browserConvention, type MotionConvention } from "./source";

const MILLISECONDS_PER_SECOND = 1000;
const DEGREES_PER_HALF_TURN = 180;
const RADIANS_PER_DEGREE = Math.PI / DEGREES_PER_HALF_TURN;
const MOTION_EVENT = "devicemotion";
const ORIENTATION_EVENT = "deviceorientation";

export interface Vector {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
/** W3C Euler angles in degrees. */
export interface Orientation {
  readonly alpha: number;
  readonly beta: number;
  readonly gamma: number;
}
/** The newest value of each reading, in CoreMotion's units and signs. */
export interface MotionSnapshot {
  /** Seconds on the event clock. */
  readonly timestamp: number;
  /** Acceleration including gravity, in g. */
  readonly total?: Vector;
  /** Acceleration the user gives the device, in g. */
  readonly user?: Vector;
  /** Radians per second about the device axes. */
  readonly rotationRate?: Vector;
  readonly orientation?: Orientation;
}
export interface SensorSource {
  readonly accelerometerAvailable: boolean;
  readonly gyroAvailable: boolean;
  readonly magnetometerAvailable: boolean;
  readonly deviceMotionAvailable: boolean;
  latest(): MotionSnapshot | undefined;
  /** Calls `listener` for every device motion event; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Asks the browser for motion access when it needs a user gesture. */
  requestAccess(): void;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" ? Reflect.get(value, key) : undefined;
}
function vectorOf(value: unknown, scale: number): Vector | undefined {
  const [x, y, z] = ["x", "y", "z"].map((key) => field(value, key));
  return finite(x) && finite(y) && finite(z)
    ? { x: x * scale, y: y * scale, z: z * scale }
    : undefined;
}
/** W3C rotation rates are degrees per second about z (alpha), x (beta) and y (gamma). */
function rotationOf(value: unknown): Vector | undefined {
  const [alpha, beta, gamma] = ["alpha", "beta", "gamma"].map((key) => field(value, key));
  return finite(alpha) && finite(beta) && finite(gamma)
    ? { x: beta * RADIANS_PER_DEGREE, y: gamma * RADIANS_PER_DEGREE, z: alpha * RADIANS_PER_DEGREE }
    : undefined;
}
function orientationOf(event: Event): Orientation | undefined {
  const [alpha, beta, gamma] = ["alpha", "beta", "gamma"].map((key) => field(event, key));
  return finite(alpha) && finite(beta) && finite(gamma) ? { alpha, beta, gamma } : undefined;
}

/**
 * Browser sensors behind CoreMotion. Availability means data has arrived, or, where the browser
 * gates motion behind a permission prompt (iOS), that the hardware is assumed. No sample is
 * ever invented.
 */
export class BrowserSensors implements SensorSource {
  readonly #listeners = new Set<() => void>();
  readonly #scale: number;
  readonly #presumed: boolean;
  #snapshot: MotionSnapshot | undefined;
  #sawAccelerometer = false;
  #sawGyro = false;
  #sawOrientation = false;

  constructor(
    private readonly target: EventTarget | undefined,
    convention: MotionConvention,
    presumed = motionPermissionSupported(),
  ) {
    this.#scale = accelerationScale(convention);
    this.#presumed = presumed;
    target?.addEventListener(MOTION_EVENT, this.#motion);
    target?.addEventListener(ORIENTATION_EVENT, this.#orientation);
  }

  get accelerometerAvailable(): boolean {
    return this.#presumed || this.#sawAccelerometer;
  }
  get gyroAvailable(): boolean {
    return this.#presumed || this.#sawGyro;
  }
  /** Browsers expose no raw magnetic field. */
  get magnetometerAvailable(): boolean {
    return false;
  }
  get deviceMotionAvailable(): boolean {
    return this.gyroAvailable && (this.#presumed || this.#sawOrientation);
  }

  readonly #motion = (event: Event): void => {
    const total = vectorOf(field(event, "accelerationIncludingGravity"), this.#scale),
      user = vectorOf(field(event, "acceleration"), this.#scale),
      rotationRate = rotationOf(field(event, "rotationRate")),
      stamp = field(event, "timeStamp");
    if (!finite(stamp) || (!total && !user && !rotationRate)) return;
    this.#sawAccelerometer ||= Boolean(total);
    this.#sawGyro ||= Boolean(rotationRate);
    this.#snapshot = {
      ...this.#snapshot,
      timestamp: stamp / MILLISECONDS_PER_SECOND,
      ...(total ? { total } : {}),
      ...(user ? { user } : {}),
      ...(rotationRate ? { rotationRate } : {}),
    };
    for (const listener of [...this.#listeners]) listener();
  };

  readonly #orientation = (event: Event): void => {
    const orientation = orientationOf(event);
    if (!orientation) return;
    this.#sawOrientation = true;
    this.#snapshot = { timestamp: 0, ...this.#snapshot, orientation };
  };

  latest(): MotionSnapshot | undefined {
    return this.#snapshot;
  }
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  requestAccess(): void {
    if (this.target) announceMotionAccess(this.target);
  }
}

export function browserSensors(): SensorSource {
  return new BrowserSensors(
    typeof window === "undefined" ? undefined : window,
    browserConvention(),
  );
}
