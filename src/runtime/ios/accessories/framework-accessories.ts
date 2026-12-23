import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { emptyGetters, idleMethods } from "../frameworks/helpers";
import { Argument } from "../objc/host";
import { delegateAccessors, replyLater } from "../services/host";

const ACCESSORY = "EAAccessory";
const MANAGER = "EAAccessoryManager";
const SESSION = "EASession";
const PICKER_ERROR_DOMAIN = "EABluetoothAccessoryPickerErrorDomain";
/** EABluetoothAccessoryPickerResultNotFound. */
const NOT_FOUND = 1;

/** ExternalAccessory on a device with nothing attached: the list is empty and stays so. */
export function install({ service: host }: FrameworkHost): FrameworkExports {
  for (const name of [ACCESSORY, MANAGER, SESSION]) host.hostClass(name, "NSObject");
  emptyGetters(
    host,
    ACCESSORY,
    `connectionID firmwareRevision hardwareRevision isConnected manufacturer modelNumber name
     protocolStrings serialNumber`,
  );
  delegateAccessors(host, ACCESSORY, new Map());
  let shared = 0;
  host.method(
    MANAGER,
    true,
    "sharedAccessoryManager",
    () => (shared ||= host.alloc(host.classNamed(MANAGER))),
  );
  host.method(MANAGER, false, "connectedAccessories", () => host.array([]));
  idleMethods(host, MANAGER, "registerForLocalNotifications unregisterForLocalNotifications");
  host.method(
    MANAGER,
    false,
    "showBluetoothAccessoryPickerWithNameFilter:completion:",
    (_self, args) =>
      replyLater(host, args(Argument.Second), () => [host.error(NOT_FOUND, PICKER_ERROR_DOMAIN)]),
  );
  // Without a connected accessory there is no session to open.
  host.method(SESSION, false, "initWithAccessory:forProtocol:", async (self) => {
    await host.release(self);
    return 0;
  });
  emptyGetters(host, SESSION, "accessory inputStream outputStream protocolString");
  return {
    strings: new Map(
      selfNamed(
        `EAAccessoryDidConnectNotification EAAccessoryDidDisconnectNotification EAAccessoryKey
         EAAccessorySelectedKey ${PICKER_ERROR_DOMAIN}`,
      ),
    ),
  };
}
