import type { FrameworkHost } from "../frameworks/framework";
import { emptyGetters, idleMethods } from "../frameworks/helpers";
import { installInstanceValues } from "../objc/instance-values";
import { BluetoothClass as Class } from "./constants";
import { installManager } from "./managers";

const MANAGER = Class.PeripheralManager;

/** The peripheral role: nothing is advertised or published unless the state is powered on. */
export function installPeripheral(framework: FrameworkHost): void {
  const { service: host } = framework;
  installManager(framework, MANAGER, "peripheralManagerDidUpdateState:");
  /** CBPeripheralManagerAuthorizationStatusNotDetermined. */
  host.method(MANAGER, true, "authorizationStatus", () => 0);
  idleMethods(
    host,
    MANAGER,
    `addService: removeAllServices removeService: respondToRequest:withResult:
     setDesiredConnectionLatency:forCentral: startAdvertising: stopAdvertising`,
  );
  host.method(MANAGER, false, "isAdvertising", () => 0);
  host.method(MANAGER, false, "updateValue:forCharacteristic:onSubscribedCentrals:", () => 0);
  host.hostClass(Class.Central, "NSObject");
  emptyGetters(host, Class.Central, "UUID identifier maximumUpdateValueLength");
  host.hostClass(Class.Request, "NSObject");
  const requests = installInstanceValues(host, Class.Request, { objects: ["value"] });
  for (const name of ["central", "characteristic", "offset"])
    host.method(Class.Request, false, name, (self) => requests.get(self, name));
}
