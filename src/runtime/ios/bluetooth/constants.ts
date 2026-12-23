import { selfNamed } from "../frameworks/framework";

export const BluetoothClass = {
  Identifier: "CBUUID",
  Central: "CBCentral",
  CentralManager: "CBCentralManager",
  Peripheral: "CBPeripheral",
  PeripheralManager: "CBPeripheralManager",
  Request: "CBATTRequest",
  Service: "CBService",
  MutableService: "CBMutableService",
  Characteristic: "CBCharacteristic",
  MutableCharacteristic: "CBMutableCharacteristic",
  Descriptor: "CBDescriptor",
  MutableDescriptor: "CBMutableDescriptor",
} as const;
/** CBCentralManagerStateUnsupported and CBPeripheralManagerStateUnsupported. */
export const STATE_UNSUPPORTED = 2;

/** The assigned numbers of the descriptors that Bluetooth defines. */
const DESCRIPTORS: readonly (readonly [string, string])[] = [
  ["CharacteristicExtendedProperties", "2900"],
  ["CharacteristicUserDescription", "2901"],
  ["ClientCharacteristicConfiguration", "2902"],
  ["ServerCharacteristicConfiguration", "2903"],
  ["CharacteristicFormat", "2904"],
  ["CharacteristicAggregateFormat", "2905"],
  ["CharacteristicValidRange", "2906"],
];
export const BluetoothSymbols: ReadonlyMap<string, string> = new Map([
  ...selfNamed(
    `CBATTErrorDomain CBErrorDomain CBAdvertisementDataIsConnectable
     CBAdvertisementDataLocalNameKey CBAdvertisementDataManufacturerDataKey
     CBAdvertisementDataOverflowServiceUUIDsKey CBAdvertisementDataServiceDataKey
     CBAdvertisementDataServiceUUIDsKey CBAdvertisementDataSolicitedServiceUUIDsKey
     CBAdvertisementDataTxPowerLevelKey CBCentralManagerOptionRestoreIdentifierKey
     CBCentralManagerOptionShowPowerAlertKey CBCentralManagerRestoredStatePeripheralsKey
     CBCentralManagerRestoredStateScanOptionsKey CBCentralManagerRestoredStateScanServicesKey
     CBCentralManagerScanOptionAllowDuplicatesKey CBCentralManagerScanOptionSolicitedServiceUUIDsKey
     CBConnectPeripheralOptionNotifyOnConnectionKey CBConnectPeripheralOptionNotifyOnDisconnectionKey
     CBConnectPeripheralOptionNotifyOnNotificationKey CBPeripheralManagerOptionRestoreIdentifierKey
     CBPeripheralManagerOptionShowPowerAlertKey CBPeripheralManagerRestoredStateAdvertisementDataKey
     CBPeripheralManagerRestoredStateServicesKey`,
  ),
  ...DESCRIPTORS.map(([name, value]) => [`_CBUUID${name}String`, value] as const),
]);
