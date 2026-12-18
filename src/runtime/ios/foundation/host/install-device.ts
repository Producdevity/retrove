import { floatBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { installPlatformVersions } from "../../platform";
import { installDeviceIdentity } from "../../uikit/device-identity";
import { DeviceOrientation, OrientationName } from "./constants";
import { vendorIdentifierKey } from "./identity";
import type { FoundationContext } from "./types";

const DEVICE = "UIDevice";
const BOOL_MASK = 0xff;
const UNKNOWN_BATTERY_LEVEL = -1;
const BatteryState = { Unknown: 0 } as const;

export function installDevice(ctx: FoundationContext): void {
  const { method, h, string } = ctx;
  ctx.hostClass(DEVICE, "NSObject");
  const vendorKey = vendorIdentifierKey(ctx.ipa);
  installDeviceIdentity({
    method,
    string,
    uuid: h.newUUID,
    uuidString: h.uuidString,
    read: () => globalThis.localStorage?.getItem(vendorKey) ?? null,
    save: (value) => {
      globalThis.localStorage?.setItem(vendorKey, value);
    },
  });
  method(DEVICE, true, "currentDevice", h.singleton(DEVICE));
  installPlatformVersions({ method, string });
  method(DEVICE, false, "model", () => string("iPhone"));
  method(DEVICE, false, "localizedModel", () => string("iPhone"));
  // A page has no battery reading it can rely on, so the level stays unknown even when monitored.
  let batteryMonitoring = false;
  method(DEVICE, false, "setBatteryMonitoringEnabled:", (_, args) => {
    batteryMonitoring = (args(Argument.First) & BOOL_MASK) !== 0;
  });
  method(DEVICE, false, "isBatteryMonitoringEnabled", () => Number(batteryMonitoring));
  method(DEVICE, false, "batteryLevel", () => floatBits(UNKNOWN_BATTERY_LEVEL));
  method(DEVICE, false, "batteryState", () => BatteryState.Unknown);
  method(DEVICE, false, "playInputClick", () => undefined);
  method(DEVICE, false, "userInterfaceIdiom", () => 0);
  method(DEVICE, false, "isMultitaskingSupported", () => 1);
  // Without a proximity sensor the setting stays off, as on an iPod touch.
  method(DEVICE, false, "setProximityMonitoringEnabled:", () => undefined);
  method(DEVICE, false, "isProximityMonitoringEnabled", () => 0);
  method(DEVICE, false, "proximityState", () => 0);
  let orientationRequests = 0;
  method(DEVICE, false, "beginGeneratingDeviceOrientationNotifications", () => {
    orientationRequests++;
  });
  method(DEVICE, false, "endGeneratingDeviceOrientationNotifications", () => {
    orientationRequests = Math.max(0, orientationRequests - 1);
  });
  method(DEVICE, false, "isGeneratingDeviceOrientationNotifications", () =>
    Number(orientationRequests > 0),
  );
  method(DEVICE, false, "orientation", () => {
    if (!orientationRequests) return DeviceOrientation.Unknown;
    const type = globalThis.screen?.orientation?.type;
    return (type === undefined ? undefined : OrientationName[type]) ?? DeviceOrientation.Unknown;
  });
}
