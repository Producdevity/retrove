import { doubleBits, writeDouble } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import { structureMethod, type UIKitHost } from "../../uikit/host";
import type { MotionSnapshot, Vector } from "../../uikit/motion/sensors";
import { attitudeMatrix, euler, gravity, quaternion, relativeTo, type Matrix } from "./attitude";

export type SampleHost = Pick<
  UIKitHost,
  "hostClass" | "method" | "structure" | "write" | "alloc" | "destroy" | "release"
>;
const Class = {
  LogItem: "CMLogItem",
  Accelerometer: "CMAccelerometerData",
  Gyro: "CMGyroData",
  Magnetometer: "CMMagnetometerData",
  DeviceMotion: "CMDeviceMotion",
  Attitude: "CMAttitude",
} as const;
/** kCMMagneticFieldCalibrationAccuracyUncalibrated. */
const UNCALIBRATED = -1;
const DOUBLE_BYTES = Float64Array.BYTES_PER_ELEMENT;
const NO_VECTOR: Vector = { x: 0, y: 0, z: 0 };

type Reading =
  | { readonly kind: "vector"; readonly timestamp: number; readonly vector: Vector }
  | {
      readonly kind: "motion";
      readonly timestamp: number;
      readonly attitude: number;
      readonly rotationRate: Vector;
      readonly gravity: Vector;
      readonly user: Vector;
    };

function writeDoubles(
  host: Pick<SampleHost, "write">,
  at: number,
  values: readonly number[],
): void {
  values.forEach((value, index) => writeDouble(host.write, at + index * DOUBLE_BYTES, value));
}
function vectorValues({ x, y, z }: Vector): number[] {
  return [x, y, z];
}

type MotionReading = Extract<Reading, { kind: "motion" }>;

function structureReturning(
  host: SampleHost,
  className: string,
  selector: string,
  values: (self: number) => readonly number[],
): void {
  host.structure(
    className,
    false,
    selector,
    structureMethod((self, _args, at) => writeDoubles(host, at, values(self))),
  );
}

function installAttitudeClass(host: SampleHost, attitudes: Map<number, Matrix>): void {
  const attitudeOf = (self: number): Matrix =>
    attitudes.get(self) ?? attitudeMatrix({ alpha: 0, beta: 0, gamma: 0 });
  host.method(Class.Attitude, false, "pitch", (self) => doubleBits(euler(attitudeOf(self)).pitch));
  host.method(Class.Attitude, false, "roll", (self) => doubleBits(euler(attitudeOf(self)).roll));
  host.method(Class.Attitude, false, "yaw", (self) => doubleBits(euler(attitudeOf(self)).yaw));
  structureReturning(host, Class.Attitude, "quaternion", (self) => {
    const { x, y, z, w } = quaternion(attitudeOf(self));
    return [x, y, z, w];
  });
  structureReturning(host, Class.Attitude, "rotationMatrix", (self) => {
    const m = attitudeOf(self);
    return [m.m11, m.m12, m.m13, m.m21, m.m22, m.m23, m.m31, m.m32, m.m33];
  });
  host.method(Class.Attitude, false, "multiplyByInverseOfAttitude:", (self, args) => {
    const other = attitudes.get(args(Argument.First));
    if (!other)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "-[CMAttitude multiplyByInverseOfAttitude:]: the argument is not a CMAttitude.",
      );
    attitudes.set(self, relativeTo(attitudeOf(self), other));
  });
  host.method(Class.Attitude, false, "dealloc", (self) => {
    attitudes.delete(self);
    host.destroy(self);
  });
}

function installReadingClasses(host: SampleHost, readings: Map<number, Reading>): void {
  const vectorOf = (self: number): Vector => {
    const value = readings.get(self);
    return value?.kind === "vector" ? value.vector : NO_VECTOR;
  };
  const motionOf = (self: number, pick: (value: MotionReading) => Vector): Vector => {
    const value = readings.get(self);
    return value?.kind === "motion" ? pick(value) : NO_VECTOR;
  };
  host.method(Class.LogItem, false, "timestamp", (self) =>
    doubleBits(readings.get(self)?.timestamp ?? 0),
  );
  host.method(Class.LogItem, false, "dealloc", async (self) => {
    const value = readings.get(self);
    readings.delete(self);
    if (value?.kind === "motion") await host.release(value.attitude);
    host.destroy(self);
  });
  for (const [className, selector] of [
    [Class.Accelerometer, "acceleration"],
    [Class.Gyro, "rotationRate"],
    [Class.Magnetometer, "magneticField"],
  ] as const)
    structureReturning(host, className, selector, (self) => vectorValues(vectorOf(self)));
  const motionVectors = {
    rotationRate: (value: MotionReading) => value.rotationRate,
    gravity: (value: MotionReading) => value.gravity,
    userAcceleration: (value: MotionReading) => value.user,
  } as const;
  for (const [selector, pick] of Object.entries(motionVectors))
    structureReturning(host, Class.DeviceMotion, selector, (self) =>
      vectorValues(motionOf(self, pick)),
    );
  host.structure(
    Class.DeviceMotion,
    false,
    "magneticField",
    structureMethod((_self, _args, at) => {
      writeDoubles(host, at, vectorValues(NO_VECTOR));
      host.write(at + vectorValues(NO_VECTOR).length * DOUBLE_BYTES, UNCALIBRATED);
    }),
  );
  host.method(Class.DeviceMotion, false, "attitude", (self) => {
    const value = readings.get(self);
    return value?.kind === "motion" ? value.attitude : 0;
  });
}

/** The user acceleration: reported directly, or the total less the gravity the attitude implies. */
function userAcceleration(frame: MotionSnapshot, down: Vector): Vector | undefined {
  const total = frame.total;
  return frame.user ?? (total && { x: total.x - down.x, y: total.y - down.y, z: total.z - down.z });
}

/** The CoreMotion sample classes. Every object a factory returns is owned by the caller. */
export function installSamples(host: SampleHost) {
  const readings = new Map<number, Reading>();
  const attitudes = new Map<number, Matrix>();
  const classes = {
    accelerometer: host.hostClass(Class.Accelerometer, Class.LogItem),
    gyro: host.hostClass(Class.Gyro, Class.LogItem),
    motion: host.hostClass(Class.DeviceMotion, Class.LogItem),
    attitude: host.hostClass(Class.Attitude, "NSObject"),
  };
  host.hostClass(Class.LogItem, "NSObject");
  host.hostClass(Class.Magnetometer, Class.LogItem);
  installReadingClasses(host, readings);
  installAttitudeClass(host, attitudes);
  const vectorSample = (classPointer: number, timestamp: number, vector: Vector): number => {
    const pointer = host.alloc(classPointer);
    readings.set(pointer, { kind: "vector", timestamp, vector });
    return pointer;
  };
  return {
    accelerometer: (frame: MotionSnapshot): number | undefined =>
      frame.total && vectorSample(classes.accelerometer, frame.timestamp, frame.total),
    gyro: (frame: MotionSnapshot): number | undefined =>
      frame.rotationRate && vectorSample(classes.gyro, frame.timestamp, frame.rotationRate),
    motion: (frame: MotionSnapshot): number | undefined => {
      if (!frame.rotationRate || !frame.orientation) return undefined;
      const matrix = attitudeMatrix(frame.orientation),
        down = gravity(matrix),
        user = userAcceleration(frame, down);
      if (!user) return undefined;
      const attitude = host.alloc(classes.attitude),
        pointer = host.alloc(classes.motion);
      attitudes.set(attitude, matrix);
      readings.set(pointer, {
        kind: "motion",
        timestamp: frame.timestamp,
        attitude,
        rotationRate: frame.rotationRate,
        gravity: down,
        user,
      });
      return pointer;
    },
  };
}
