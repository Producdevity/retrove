import { Argument } from "../objc/host";
import type { ServiceHost } from "./host";

const CALL_CENTER = "CTCallCenter";
const NETWORK_INFO = "CTTelephonyNetworkInfo";
const CARRIER = "CTCarrier";
const CALL = "CTCall";
const SUBSCRIBER = "CTSubscriber";
const SUBSCRIBER_INFO = "CTSubscriberInfo";
/** Exported NSString constants whose value is their own name. */
export const TelephonySymbols: Readonly<Record<string, string>> = Object.fromEntries(
  [
    ...["Dialing", "Incoming", "Connected", "Disconnected"].map((state) => `CTCallState${state}`),
    ...[
      "GPRS",
      "Edge",
      "WCDMA",
      "HSDPA",
      "HSUPA",
      "CDMA1x",
      "CDMAEVDORev0",
      "CDMAEVDORevA",
      "CDMAEVDORevB",
      "eHRPD",
      "LTE",
    ].map((technology) => `CTRadioAccessTechnology${technology}`),
    "CTRadioAccessTechnologyDidChangeNotification",
    "CTSubscriberTokenRefreshed",
  ].map((name) => [`_${name}`, name]),
);

/** Stores one guest block per instance, as a block property does. */
function blockProperty(host: ServiceHost, className: string, getter: string, setter: string) {
  const blocks = new Map<number, number>();
  host.method(className, false, getter, (self) => blocks.get(self) ?? 0);
  host.method(className, false, setter, async (self, args) => {
    const block = args(Argument.First);
    const copy = block ? await host.copyBlock(block) : 0;
    const old = blocks.get(self) ?? 0;
    if (copy) blocks.set(self, copy);
    else blocks.delete(self);
    if (old) await host.releaseBlock(old);
  });
  return async (self: number): Promise<void> => {
    const old = blocks.get(self) ?? 0;
    blocks.delete(self);
    if (old) await host.releaseBlock(old);
  };
}

/**
 * CoreTelephony on a device with no SIM and no phone call: there is no carrier, no radio
 * technology and no call, so handlers are kept and never invoked.
 */
export function installCoreTelephony(host: ServiceHost): void {
  for (const name of [CALL_CENTER, NETWORK_INFO, CARRIER, CALL, SUBSCRIBER, SUBSCRIBER_INFO])
    host.hostClass(name, "NSObject");
  const dropHandler = blockProperty(host, CALL_CENTER, "callEventHandler", "setCallEventHandler:");
  host.method(CALL_CENTER, false, "init", (self) => self);
  host.method(CALL_CENTER, false, "currentCalls", () => 0);
  host.method(CALL_CENTER, false, "dealloc", async (self) => {
    await dropHandler(self);
    host.destroy(self);
  });
  const dropNotifier = blockProperty(
    host,
    NETWORK_INFO,
    "subscriberCellularProviderDidUpdateNotifier",
    "setSubscriberCellularProviderDidUpdateNotifier:",
  );
  host.method(NETWORK_INFO, false, "init", (self) => self);
  for (const name of ["subscriberCellularProvider", "currentRadioAccessTechnology"])
    host.method(NETWORK_INFO, false, name, () => 0);
  host.method(NETWORK_INFO, false, "dealloc", async (self) => {
    await dropNotifier(self);
    host.destroy(self);
  });
  for (const name of ["carrierName", "mobileCountryCode", "mobileNetworkCode", "isoCountryCode"])
    host.method(CARRIER, false, name, () => 0);
  host.method(CARRIER, false, "allowsVOIP", () => 0);
  for (const name of ["callID", "callState"]) host.method(CALL, false, name, () => 0);
  const subscriber = host.classNamed(SUBSCRIBER);
  host.method(SUBSCRIBER_INFO, true, "subscriber", () => host.autorelease(host.alloc(subscriber)));
  host.method(SUBSCRIBER, false, "carrierToken", () => 0);
  host.method(SUBSCRIBER, false, "refreshCarrierToken", () => undefined);
}
