import type { ObjcCore } from "./core";
import type { HostResult } from "./host";
import type { Delivery } from "./key-value-delivery";
import { isLandingPad } from "./key-value-raising";
import {
  ObservingOption,
  type Registration,
  type RegistrationIndex,
} from "./key-value-registrations";

export interface Notifications {
  readonly will: (object: number, key: string) => Promise<HostResult>;
  readonly did: (object: number, key: string) => Promise<HostResult>;
}
const positionsOf = (registration: Registration, object: number, key: string): number[] =>
  registration.chain.flatMap((entry, position) =>
    entry.object === object && entry.key === key ? [position] : [],
  );
const tail = (registration: Registration, position: number): string =>
  registration.path.slice(position).join(".");
/** Before and after a key changes: capture old values, deliver prior and final notifications. */
export function keyValueNotifications(
  core: ObjcCore,
  index: RegistrationIndex,
  delivery: Delivery,
  relink: (registration: Registration, from: number) => Promise<HostResult>,
): Notifications {
  const { ownership } = core;
  const will: Notifications["will"] = async (object, key) => {
    for (const registration of index.forObject(object))
      for (const position of positionsOf(registration, object, key)) {
        let old = 0;
        if (registration.options & (ObservingOption.Old | ObservingOption.Prior)) {
          const value = await delivery.valueAt(object, tail(registration, position));
          if (isLandingPad(value)) return value;
          old = value && ownership.retain(value);
        }
        registration.pending.push({ link: position, old });
        if (!(registration.options & ObservingOption.Prior)) continue;
        const prior = await delivery.deliver(registration, {
          prior: true,
          oldValue: registration.options & ObservingOption.Old ? old : undefined,
        });
        if (isLandingPad(prior)) return prior;
      }
    return undefined;
  };
  const did: Notifications["did"] = async (object, key) => {
    for (const registration of index.forObject(object))
      for (const position of positionsOf(registration, object, key)) {
        const at = registration.pending.findLastIndex((entry) => entry.link === position);
        const [pending] = registration.pending.splice(at, 1);
        if (!pending) continue;
        if (position + 1 < registration.path.length) {
          const relinked = await relink(registration, position + 1);
          if (isLandingPad(relinked)) return relinked;
        }
        const current =
          registration.options & ObservingOption.New
            ? await delivery.valueAt(object, tail(registration, position))
            : undefined;
        if (typeof current === "object") return current;
        const result = await delivery.deliver(registration, {
          newValue: current,
          oldValue: registration.options & ObservingOption.Old ? pending.old : undefined,
        });
        if (pending.old) await ownership.releaseFromHost(pending.old);
        if (isLandingPad(result)) return result;
      }
    return undefined;
  };
  return { will, did };
}
