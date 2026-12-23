import type { GuestLandingPad } from "../../cxx/landing-pad";
import { ExceptionName } from "../foundation/exceptions";
import type { ObjcCore } from "./core";
import type { HostResult } from "./host";
import { keyValueDelivery } from "./key-value-delivery";
import type { Mutation } from "./key-value-mutations";
import { keyValueNotifications } from "./key-value-notifications";
import { exceptionRaiser, isLandingPad } from "./key-value-raising";
import { ObservingOption, registrationIndex, type Registration } from "./key-value-registrations";
import { keyValueSubclasses } from "./key-value-subclasses";

export { ObservingOption };
export interface KeyValueObserving {
  readonly will: (object: number, key: string, mutation?: Mutation) => Promise<HostResult>;
  readonly did: (object: number, key: string) => Promise<HostResult>;
  readonly add: (
    target: number,
    observer: number,
    keyPath: string,
    options: number,
    context: number,
  ) => Promise<HostResult>;
  readonly remove: (
    target: number,
    observer: number,
    keyPath: string,
    context: number | undefined,
  ) => Promise<HostResult>;
}
/** Registrations, key path chains and change delivery behind NSObject's observing methods. */
export function keyValueObserving(core: ObjcCore): KeyValueObserving {
  const { messenger, ownership, strings } = core;
  const raise = exceptionRaiser(core);
  const index = registrationIndex();
  const delivery = keyValueDelivery(core);
  const subclasses = keyValueSubclasses(core);
  const valueOf = async (object: number, key: string): Promise<number | GuestLandingPad> => {
    const value = await messenger.send(object, "valueForKey:", [strings.string(key)]);
    if (isLandingPad(value)) return value;
    return typeof value === "number" ? value : 0;
  };
  /**
   * Rebuilds the links from position `from` on and makes their objects notify. Each link counts
   * before its value is read, so a change that another thread makes meanwhile rebuilds the rest.
   */
  const link = async (registration: Registration, from: number): Promise<HostResult> => {
    const { chain, path } = registration;
    // A link before may have changed meanwhile, which leaves out those after it.
    if (registration.removed || from > chain.length) return;
    const turn = ++registration.relinks,
      over = () => registration.removed || registration.relinks !== turn;
    index.unindex(registration);
    chain.length = from;
    index.index(registration);
    const previous = chain.at(-1);
    let object = registration.target;
    if (previous) {
      const value = await valueOf(previous.object, previous.key);
      if (typeof value === "object") return value;
      object = value;
    }
    for (let position = from; object && position < path.length; position++) {
      if (over()) return;
      const key = path[position] ?? "";
      await subclasses.observe(object, key);
      if (over()) return;
      chain.push({ object, key });
      index.index(registration);
      if (position + 1 === path.length) break;
      const next = await valueOf(object, key);
      if (typeof next === "object") return next;
      object = next;
    }
  };
  const notify = keyValueNotifications(core, index, delivery, link);
  // Destroying an object cannot wait for the deallocs of these values, but emptying a pool can. Pools
  // hold no Core Graphics objects.
  ownership.onDestroy((object) => {
    for (const registration of index.drop(object))
      for (const { old, added } of registration.pending.splice(0))
        for (const held of [old, added])
          if (ownership.owned.has(held)) ownership.autorelease(held);
          else if (held) void ownership.releaseFromHost(held);
  });
  return {
    ...notify,
    add: async (target, observer, keyPath, options, context) => {
      const registration = index.create(target, observer, keyPath, options, context);
      index.add(registration);
      const linked = await link(registration, 0);
      if (isLandingPad(linked)) {
        index.take(target, observer, keyPath, context);
        return linked;
      }
      if (registration.removed) return;
      if (!(options & ObservingOption.Initial)) return;
      const initial =
        options & ObservingOption.New ? await delivery.valueAt(target, keyPath) : undefined;
      if (typeof initial === "object") return initial;
      return delivery.deliver(registration, { newValue: initial });
    },
    remove: async (target, observer, keyPath, context) => {
      const registration = index.take(target, observer, keyPath, context);
      if (!registration)
        return raise(
          ExceptionName.Range,
          `Cannot remove an observer <${await delivery.describe(observer)}> for the key path "${keyPath}" from <${await delivery.describe(target)}> because it is not registered as an observer.`,
        );
      for (const { old, added } of registration.pending.splice(0))
        for (const held of [old, added]) if (held) await ownership.releaseFromHost(held);
    },
  };
}
