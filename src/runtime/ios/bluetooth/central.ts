import type { FrameworkHost } from "../frameworks/framework";
import { emptyGetters, idleMethods } from "../frameworks/helpers";
import { delegateAccessors } from "../services/host";
import { BluetoothClass as Class } from "./constants";
import { installManager } from "./managers";

const MANAGER = Class.CentralManager;

/** The central role: scans and connections do nothing unless the state is powered on. */
export function installCentral(framework: FrameworkHost): void {
  const { service: host } = framework;
  installManager(framework, MANAGER, "centralManagerDidUpdateState:");
  idleMethods(
    host,
    MANAGER,
    `cancelPeripheralConnection: connectPeripheral:options: stopScan
     scanForPeripheralsWithServices:options: retrievePeripherals: retrieveConnectedPeripherals`,
  );
  for (const selector of [
    "retrieveConnectedPeripheralsWithServices:",
    "retrievePeripheralsWithIdentifiers:",
  ])
    host.method(MANAGER, false, selector, () => host.array([]));
  host.hostClass(Class.Peripheral, "NSObject");
  delegateAccessors(host, Class.Peripheral, new Map());
  emptyGetters(host, Class.Peripheral, "RSSI UUID identifier isConnected name services state");
}
