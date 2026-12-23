import type { GuestLandingPad } from "../../cxx/landing-pad";
import type { ObjcCore } from "./core";
import type { HostResult } from "./host";
import { isLandingPad } from "./key-value-raising";
import { keptAlive } from "./kept-alive";
import { ChangeKind } from "./key-value-mutations";
import type { Change, Registration } from "./key-value-registrations";

const ChangeKey = {
  Kind: "kind",
  New: "new",
  Old: "old",
  Indexes: "indexes",
  Prior: "notificationIsPrior",
} as const;
/** The NSKeyValueChange*Key strings guests read change dictionaries with. */
export const KeyValueSymbols: Record<string, string> = {
  _NSKeyValueChangeKindKey: ChangeKey.Kind,
  _NSKeyValueChangeNewKey: ChangeKey.New,
  _NSKeyValueChangeOldKey: ChangeKey.Old,
  _NSKeyValueChangeIndexesKey: ChangeKey.Indexes,
  _NSKeyValueChangeNotificationIsPriorKey: ChangeKey.Prior,
};
const OBSERVE = "observeValueForKeyPath:ofObject:change:context:";
const HEX = 16;
export type Outcome = number | GuestLandingPad;
export interface Delivery {
  readonly valueAt: (object: number, path: string) => Promise<Outcome>;
  readonly describe: (object: number) => Promise<string>;
  readonly deliver: (registration: Registration, change: Change) => Promise<HostResult>;
}
/** Reads observed values and sends change dictionaries to observers. */
export function keyValueDelivery(core: ObjcCore): Delivery {
  const { registry, messenger, ownership, strings, late } = core;
  const { send } = messenger;
  const string = strings.string;
  const nullObject = async (): Promise<number> => {
    const value = await send(registry.names.get("NSNull") ?? 0, "null");
    return typeof value === "number" ? value : 0;
  };
  const entry = async (value: number): Promise<number> => value || (await nullObject());
  return {
    valueAt: async (object, path) => {
      const value = await send(object, "valueForKeyPath:", [string(path)]);
      return isLandingPad(value) ? value : typeof value === "number" ? value : 0;
    },
    describe: async (object) => {
      const value = await send(object, "description");
      return typeof value === "number" && value ? strings.text(value) : `0x${object.toString(HEX)}`;
    },
    deliver: async (registration, change) => {
      const { number, dictionary } = late.foundation();
      const pairs: [number, number][] = [
        [string(ChangeKey.Kind), number(change.kind ?? ChangeKind.Setting)],
      ];
      if (change.indexes) pairs.push([string(ChangeKey.Indexes), change.indexes]);
      if (change.newValue !== undefined)
        pairs.push([string(ChangeKey.New), await entry(change.newValue)]);
      if (change.oldValue !== undefined)
        pairs.push([string(ChangeKey.Old), await entry(change.oldValue)]);
      if (change.prior) pairs.push([string(ChangeKey.Prior), number(1)]);
      const changes = ownership.autorelease(
        dictionary(registry.names.get("NSDictionary") ?? 0, pairs),
      );
      const { observer, keyPath, target, context } = registration;
      if (registration.removed) return undefined;
      return keptAlive(
        { owned: ownership.owned, retain: ownership.retain, release: ownership.releaseFromHost },
        observer,
        () => send(observer, OBSERVE, [string(keyPath), target, changes, context]),
      );
    },
  };
}
