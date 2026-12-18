import { browserSensors, type SensorSource } from "../../uikit/motion/sensors";
import { installManager, type ManagerHost } from "./manager";
import { installSamples } from "./samples";
import { installMotionActivity } from "./activity";

export const MotionSymbols: Readonly<Record<string, string>> = { _CMErrorDomain: "CMErrorDomain" };

/** CMMotionManager and its sample classes, fed by the browser's device motion events. */
export function installMotionManager(
  host: ManagerHost,
  sensors: SensorSource = browserSensors(),
): void {
  const samples = installSamples(host);
  installManager(host, sensors, samples);
  installMotionActivity(host);
}
