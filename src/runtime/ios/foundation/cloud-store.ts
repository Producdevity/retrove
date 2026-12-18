import { Argument } from "../objc/host";
import { installPreferenceAccessors, type AccessorHost } from "./preference-accessors";
import { UserDefaults, type DefaultsStorage } from "./user-defaults";

const CLASS = "NSUbiquitousKeyValueStore";
const WORD_BITS = 32;
const WIDE_BITS = 64;
export const CLOUD_STORE_CHANGED = "NSUbiquitousKeyValueStoreDidChangeExternallyNotification";

interface CloudStoreHost extends AccessorHost {
  readonly storage: DefaultsStorage;
  singleton(name: string): () => number;
}
/** NSUbiquitousKeyValueStore on a device without iCloud: values stay on this device. */
export function installCloudStore(host: CloudStoreHost): void {
  host.hostClass(CLASS, "NSObject");
  const store = new UserDefaults(host.storage.read());
  const binding = { store, sync: () => Number(host.storage.write(store.stored())) };
  const access = installPreferenceAccessors(host, CLASS, () => binding);
  host.method(CLASS, true, "defaultStore", host.singleton(CLASS));
  for (const setter of [
    "setString:forKey:",
    "setArray:forKey:",
    "setDictionary:forKey:",
    "setData:forKey:",
  ])
    host.method(CLASS, false, setter, (self, args) =>
      access.set(self, args(Argument.Second), host.plist(args(Argument.First))),
    );
  host.method(CLASS, false, "longLongForKey:", (self, args) =>
    BigInt.asUintN(
      WIDE_BITS,
      BigInt(Math.trunc(Number(access.value(self, args(Argument.First))) || 0)),
    ),
  );
  host.method(CLASS, false, "setLongLong:forKey:", (self, args) =>
    access.set(
      self,
      args(Argument.Third),
      Number(
        BigInt.asIntN(
          WIDE_BITS,
          BigInt(args(Argument.First)) | (BigInt(args(Argument.Second)) << BigInt(WORD_BITS)),
        ),
      ),
    ),
  );
}
