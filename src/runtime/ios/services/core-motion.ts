import { WORD_BYTES } from "../abi/scalars";
import { structureMethod, type UIKitHost } from "../uikit/host";

type MotionHost = Pick<UIKitHost, "hostClass" | "method" | "structure" | "write">;
const CLASS = "CMMotionManager";
const SAMPLE_CLASS = "CMDeviceMotion";
/** Three doubles. */
const ROTATION_WORDS = 6;

/** A motion manager for a device without a gyroscope. Tilt comes from UIAccelerometer. */
export function installMotionManager(host: MotionHost): void {
  host.hostClass(CLASS, "NSObject");
  host.method(CLASS, false, "init", (self) => self);
  for (const name of [
    "isGyroAvailable",
    "isGyroActive",
    "gyroData",
    "isDeviceMotionAvailable",
    "isDeviceMotionActive",
    "deviceMotion",
  ])
    host.method(CLASS, false, name, () => 0);
  for (const name of [
    "setGyroUpdateInterval:",
    "startGyroUpdates",
    "stopGyroUpdates",
    "setDeviceMotionUpdateInterval:",
    "startDeviceMotionUpdates",
    "stopDeviceMotionUpdates",
  ])
    host.method(CLASS, false, name, () => undefined);
  host.hostClass(SAMPLE_CLASS, "NSObject");
  host.structure(
    SAMPLE_CLASS,
    false,
    "rotationRate",
    structureMethod((_self, _args, destination) => {
      for (let word = 0; word < ROTATION_WORDS; word++)
        host.write(destination + word * WORD_BYTES, 0);
    }),
  );
}
