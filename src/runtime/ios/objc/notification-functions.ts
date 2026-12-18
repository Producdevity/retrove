import type { ObjcCore } from "./core";
import { DarwinNotifications } from "./darwin-notifications";
import { Argument, type GuestArguments } from "./host";
import type { GuestFunctions } from "./runtime-functions";
import { pointerResult } from "./runtime-types";

const OBSERVER_CLASS = "__CFNotificationObserver";
const DELIVER = "deliver:";
/** CFNotificationCenterAddObserver's object, the first argument passed on the stack. */
const SENDER = 4;
interface FunctionObserver {
  readonly observer: number;
  readonly callback: number;
  readonly name: string | undefined;
  readonly sender: number;
}

type Call = (a: GuestArguments) => unknown;
interface LocalObservers {
  readonly center: () => Promise<number>;
  readonly add: Call;
  readonly remove: Call;
  readonly removeEvery: Call;
}
/** CFNotificationCenter as the same center as NSNotificationCenter, calling C functions. */
function localObservers({
  registry,
  ownership,
  messenger,
  strings,
  guest,
}: ObjcCore): LocalObservers {
  const bridges = new Map<number, FunctionObserver>();
  const bridgeClass = registry.hostClass(OBSERVER_CLASS, "NSObject");
  const center = async () =>
    pointerResult(
      await messenger.send(registry.names.get("NSNotificationCenter") ?? 0, "defaultCenter"),
    );
  registry.method(OBSERVER_CLASS, false, DELIVER, async (self, args) => {
    const bridge = bridges.get(self),
      notification = args(Argument.First);
    if (!bridge) return;
    const part = async (selector: string) =>
      pointerResult(await messenger.send(notification, selector));
    await guest.callGuest(bridge.callback, [
      await center(),
      bridge.observer,
      await part("name"),
      await part("object"),
      await part("userInfo"),
    ]);
  });
  const remove = async (matches: (bridge: FunctionObserver) => boolean) => {
    for (const [pointer, bridge] of bridges)
      if (matches(bridge)) {
        bridges.delete(pointer);
        await messenger.send(await center(), "removeObserver:", [pointer]);
        await ownership.releaseFromHost(pointer);
      }
  };
  return {
    center,
    add: async (a: GuestArguments) => {
      if (!a(Argument.Third)) return;
      const name = a(Argument.Fourth),
        sender = a(SENDER);
      const bridge = ownership.alloc(bridgeClass);
      bridges.set(bridge, {
        observer: a(Argument.Second),
        callback: a(Argument.Third),
        name: name ? strings.text(name) : undefined,
        sender,
      });
      await messenger.send(a(Argument.First), "addObserver:selector:name:object:", [
        bridge,
        registry.selector(DELIVER),
        name,
        sender,
      ]);
    },
    remove: (a: GuestArguments) => {
      const observer = a(Argument.Second),
        name = a(Argument.Third) ? strings.text(a(Argument.Third)) : undefined,
        sender = a(Argument.Fourth);
      return remove(
        (bridge) =>
          bridge.observer === observer &&
          (name === undefined || bridge.name === name) &&
          (!sender || bridge.sender === sender),
      );
    },
    removeEvery: (a: GuestArguments) => {
      const observer = a(Argument.Second);
      return remove((bridge) => bridge.observer === observer);
    },
  };
}

/** The local center bridges to NSNotificationCenter; the Darwin center is a name-only center. */
export function notificationFunctions(core: ObjcCore): GuestFunctions {
  const { messenger } = core;
  const local = localObservers(core);
  const darwin = new DarwinNotifications(core);
  const post = (target: number, name: number, object: number, userInfo: number) =>
    darwin.owns(target)
      ? darwin.post(name)
      : messenger.send(target, "postNotificationName:object:userInfo:", [name, object, userInfo]);
  const choose = (darwinCall: Call, localCall: Call) => (a: GuestArguments) =>
    darwin.owns(a(Argument.First)) ? darwinCall(a) : localCall(a);
  return {
    _CFNotificationCenterGetLocalCenter: () => local.center(),
    _CFNotificationCenterGetDarwinNotifyCenter: () => darwin.center(),
    _CFNotificationCenterPostNotification: (a: GuestArguments) =>
      post(a(Argument.First), a(Argument.Second), a(Argument.Third), a(Argument.Fourth)),
    _CFNotificationCenterPostNotificationWithOptions: (a: GuestArguments) =>
      post(a(Argument.First), a(Argument.Second), a(Argument.Third), a(Argument.Fourth)),
    _CFNotificationCenterAddObserver: choose(
      (a: GuestArguments) => darwin.add(a(Argument.Second), a(Argument.Third), a(Argument.Fourth)),
      local.add,
    ),
    _CFNotificationCenterRemoveObserver: choose(
      (a: GuestArguments) => darwin.remove(a(Argument.Second), a(Argument.Third)),
      local.remove,
    ),
    _CFNotificationCenterRemoveEveryObserver: choose(
      (a: GuestArguments) => darwin.remove(a(Argument.Second), 0),
      local.removeEvery,
    ),
  };
}
