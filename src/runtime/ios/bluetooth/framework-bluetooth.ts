import type { FrameworkExports, FrameworkHost } from "../frameworks/framework";
import { installBluetoothAttributes } from "./attributes";
import { installCentral } from "./central";
import { BluetoothSymbols } from "./constants";
import { installPeripheral } from "./peripheral";
import { installIdentifiers } from "./identifiers";

/** CoreBluetooth on a device without Bluetooth Low Energy, whose managers say unsupported. */
export function install(framework: FrameworkHost): FrameworkExports {
  installIdentifiers(framework);
  installBluetoothAttributes(framework.service);
  installCentral(framework);
  installPeripheral(framework);
  return { strings: BluetoothSymbols };
}
