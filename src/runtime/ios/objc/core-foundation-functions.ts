import { replacePercentEscapes } from "../foundation/string-encodings";
import type { ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { Argument, type GuestArguments } from "./host";
import type { GuestFunctions } from "./runtime-functions";
import { pointerResult } from "./runtime-types";
import { DataField } from "../foundation/data";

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

/** CFNotificationCenter as the same center as NSNotificationCenter, calling C functions. */
function notificationFunctions({
  registry,
  ownership,
  messenger,
  strings,
  guest,
}: ObjcCore): GuestFunctions {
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
    _CFNotificationCenterGetLocalCenter: center,
    _CFNotificationCenterAddObserver: async (a: GuestArguments) => {
      const name = a(Argument.Fourth),
        sender = a(SENDER);
      if (!a(Argument.Third)) return;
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
    _CFNotificationCenterRemoveObserver: (a: GuestArguments) => {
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
    _CFNotificationCenterRemoveEveryObserver: (a: GuestArguments) => {
      const observer = a(Argument.Second);
      return remove((bridge) => bridge.observer === observer);
    },
  };
}

/** CoreFoundation functions that Foundation objects carry out. */
export function coreFoundationFunctions(
  core: ObjcCore,
  { foundation, input }: FoundationFrameworks,
): GuestFunctions {
  const { memory, messenger, ownership, strings } = core;
  const { text, makeString, string } = strings;
  return {
    ...notificationFunctions(core),
    _CFStringCreateWithFormat: (a: GuestArguments) =>
      makeString(foundation.formatted(a(Argument.Third), (index) => a(Argument.Fourth + index))),
    _CFStringAppendFormat: (a: GuestArguments) => {
      const value = foundation.formatted(a(Argument.Third), (index) => a(Argument.Fourth + index));
      makeString(text(a(Argument.First)) + value, a(Argument.First));
    },
    _CFStringCreateArrayBySeparatingStrings: (a: GuestArguments) =>
      input.array(
        text(a(Argument.Second))
          .split(text(a(Argument.Third)))
          .map(string),
      ),
    _CFBundleGetIdentifier: (a: GuestArguments) =>
      messenger.send(a(Argument.First), "bundleIdentifier"),
    _CFBundleGetInfoDictionary: (a: GuestArguments) =>
      messenger.send(a(Argument.First), "infoDictionary"),
    _CFDataGetBytes: (a: GuestArguments) => {
      const source = memory.read(a(Argument.First) + DataField.Bytes);
      memory.writeBytes(
        a(Argument.Fourth),
        memory.bytes(source + a(Argument.Second), a(Argument.Third)),
      );
    },
    _CFURLCopyQueryString: async (a: GuestArguments) => {
      const query = pointerResult(await messenger.send(a(Argument.First), "query"));
      if (!query) return 0;
      const leave = a(Argument.Second) ? text(a(Argument.Second)) : undefined;
      const value = replacePercentEscapes(text(query), leave);
      return value === undefined ? 0 : ownership.retain(string(value));
    },
  };
}
