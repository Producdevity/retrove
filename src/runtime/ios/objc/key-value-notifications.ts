import type { GuestLandingPad } from "../../cxx/landing-pad";
import type { ObjcCore } from "./core";
import type { HostResult } from "./host";
import type { Delivery } from "./key-value-delivery";
import { mutationValues, type Captured, type Mutation } from "./key-value-mutations";
import { isLandingPad } from "./key-value-raising";
import {
  ObservingOption,
  type Registration,
  type RegistrationIndex,
} from "./key-value-registrations";

export interface Notifications {
  readonly will: (object: number, key: string, mutation?: Mutation) => Promise<HostResult>;
  readonly did: (object: number, key: string) => Promise<HostResult>;
}
const positionsOf = (registration: Registration, object: number, key: string): number[] =>
  registration.chain.flatMap((entry, position) =>
    entry.object === object && entry.key === key ? [position] : [],
  );
/** To-many changes leave out a side that has no objects rather than sending NSNull. */
const present = (value: number, mutation: Mutation | undefined): number | undefined =>
  mutation && !value ? undefined : value;
const tail = (registration: Registration, position: number): string =>
  registration.path.slice(position).join(".");
async function drop({ ownership }: ObjcCore, { old, added }: Captured): Promise<void> {
  for (const held of [old, added]) if (held) await ownership.releaseFromHost(held);
}
/** Before and after a key changes: capture old values, deliver prior and final notifications. */
export function keyValueNotifications(
  core: ObjcCore,
  index: RegistrationIndex,
  delivery: Delivery,
  relink: (registration: Registration, from: number) => Promise<HostResult>,
): Notifications {
  const { ownership } = core;
  const mutations = mutationValues(core);
  const capture = async (
    registration: Registration,
    object: number,
    position: number,
    mutation: Mutation | undefined,
  ): Promise<Captured | GuestLandingPad> => {
    const wanted = registration.options & (ObservingOption.Old | ObservingOption.Prior);
    const value =
      wanted || mutation ? await delivery.valueAt(object, tail(registration, position)) : 0;
    if (isLandingPad(value)) return value;
    if (mutation) return mutations.before(value, mutation);
    return { old: wanted && value ? ownership.retain(value) : 0, added: 0 };
  };
  const will: Notifications["will"] = async (object, key, mutation) => {
    for (const registration of index.forObject(object))
      for (const position of positionsOf(registration, object, key)) {
        const shaped = position + 1 === registration.path.length ? mutation : undefined;
        const captured = await capture(registration, object, position, shaped);
        if (isLandingPad(captured)) return captured;
        if (registration.removed) {
          await drop(core, captured);
          break;
        }
        const thread = ownership.threadId();
        registration.pending.push({ link: position, thread, ...captured, mutation: shaped });
        if (!(registration.options & ObservingOption.Prior)) continue;
        const prior = await delivery.deliver(registration, {
          prior: true,
          oldValue:
            registration.options & ObservingOption.Old ? present(captured.old, shaped) : undefined,
          kind: shaped?.kind,
          indexes: shaped?.indexes,
        });
        if (isLandingPad(prior)) return prior;
      }
    return undefined;
  };
  const did: Notifications["did"] = async (object, key) => {
    for (const registration of index.forObject(object))
      for (const position of positionsOf(registration, object, key)) {
        const thread = ownership.threadId();
        const at = registration.pending.findLastIndex(
          (entry) => entry.link === position && entry.thread === thread,
        );
        const [pending] = at < 0 ? [] : registration.pending.splice(at, 1);
        // The change may have begun before this link was made, and its value been read in between.
        if (position + 1 < registration.path.length) {
          const relinked = await relink(registration, position + 1);
          if (isLandingPad(relinked)) return relinked;
        }
        if (!pending) continue;
        let current =
          registration.options & ObservingOption.New
            ? await delivery.valueAt(object, tail(registration, position))
            : undefined;
        if (typeof current === "object") return current;
        const { mutation } = pending;
        if (mutation && current !== undefined)
          current = present(await mutations.after(current, mutation, pending), mutation);
        const result = await delivery.deliver(registration, {
          newValue: current,
          oldValue:
            registration.options & ObservingOption.Old ? present(pending.old, mutation) : undefined,
          kind: mutation?.kind,
          indexes: mutation?.indexes,
        });
        await drop(core, pending);
        if (isLandingPad(result)) return result;
      }
    return undefined;
  };
  return { will, did };
}
