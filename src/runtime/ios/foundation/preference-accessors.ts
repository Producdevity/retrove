import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument, type FoundationHost } from "../objc/host";
import type { PreferenceDictionary, PreferenceValue } from "./preference-codec";

type Value = PreferenceValue | undefined;
export interface AccessorHost extends Pick<
  FoundationHost,
  "hostClass" | "method" | "text" | "string" | "retain" | "autorelease"
> {
  property(value: unknown): number;
  /** The guest property list as JS values, with NSData as bytes and NSDate as Date. */
  plist(pointer: number): unknown;
  className(pointer: number): string;
  warn(message: string, details: Record<string, unknown>): void;
}
interface PreferenceStore {
  get(key: string): Value;
  set(key: string, value: unknown): void;
  representation(): PreferenceDictionary;
}
/** Keeps each value's object until its key changes, since apps hold on to them without retaining. */
class ValueObjects {
  private readonly objects = new Map<string, { item: Value; pointer: number }>();
  constructor(private readonly host: AccessorHost) {}
  get(key: string, item: Value): number {
    const held = this.objects.get(key);
    if (held && held.item === item) return held.pointer;
    this.drop(key);
    const pointer = this.host.property(item);
    if (pointer) this.objects.set(key, { item, pointer: this.host.retain(pointer) });
    return pointer;
  }
  private drop(key: string): void {
    const held = this.objects.get(key);
    if (held) this.host.autorelease(held.pointer);
    this.objects.delete(key);
  }
}
export interface PreferenceAccess {
  value(key: number): Value;
  set(key: number, item: unknown): void;
}

const COLLECTION_GETTERS: readonly (readonly [string, (item: Value) => boolean])[] = [
  ["arrayForKey:", (item) => Array.isArray(item)],
  [
    "dictionaryForKey:",
    (item) =>
      typeof item === "object" &&
      !Array.isArray(item) &&
      !(item instanceof Uint8Array) &&
      !(item instanceof Date),
  ],
  ["dataForKey:", (item) => item instanceof Uint8Array],
  [
    "stringArrayForKey:",
    (item) => Array.isArray(item) && item.every((value: unknown) => typeof value === "string"),
  ],
];

/** The getters and setters NSUserDefaults and NSUbiquitousKeyValueStore share. */
export function installPreferenceAccessors(
  host: AccessorHost,
  className: string,
  store: PreferenceStore,
  sync: () => number,
): PreferenceAccess {
  const value = (key: number) => store.get(host.text(key));
  const set = (key: number, item: unknown) => {
    store.set(host.text(key), item);
    sync();
  };
  installGetters(host, className, store);
  installSetters(host, className, set);
  host.method(className, false, "dictionaryRepresentation", () =>
    host.property(store.representation()),
  );
  host.method(className, false, "synchronize", sync);
  return { value, set };
}

function installGetters(host: AccessorHost, className: string, store: PreferenceStore) {
  const value = (key: number) => store.get(host.text(key));
  const objects = new ValueObjects(host);
  const object = (key: number, item: Value) => objects.get(host.text(key), item);
  host.method(className, false, "objectForKey:", (_, args) =>
    object(args(Argument.First), value(args(Argument.First))),
  );
  for (const [selector, matches] of COLLECTION_GETTERS)
    host.method(className, false, selector, (_, args) => {
      const item = value(args(Argument.First));
      return matches(item) ? object(args(Argument.First), item) : 0;
    });
  host.method(className, false, "stringForKey:", (_, args) => {
    const item = value(args(Argument.First));
    if (typeof item === "string") return object(args(Argument.First), item);
    if (typeof item === "number") return host.string(String(item));
    return typeof item === "boolean" ? host.string(String(Number(item))) : 0;
  });
  host.method(className, false, "boolForKey:", (_, args) => {
    const item = value(args(Argument.First));
    return Number(typeof item === "string" ? /^(?:y|t|[1-9])/i.test(item) : Boolean(item));
  });
  host.method(className, false, "doubleForKey:", (_, args) =>
    doubleBits(Number(value(args(Argument.First))) || 0),
  );
}

function installSetters(
  host: AccessorHost,
  className: string,
  set: (key: number, item: unknown) => void,
) {
  host.method(className, false, "setObject:forKey:", (_, args) => {
    const object = args(Argument.First);
    try {
      set(args(Argument.Second), host.plist(object));
    } catch {
      // iOS 4-6 log and skip non-property-list values instead of raising.
      host.warn("Attempt to insert non-property value", {
        key: host.text(args(Argument.Second)),
        class: host.className(object),
      });
    }
  });
  host.method(className, false, "setBool:forKey:", (_, args) =>
    set(args(Argument.Second), Boolean(args(Argument.First))),
  );
  host.method(className, false, "setDouble:forKey:", (_, args) =>
    set(args(Argument.Third), doubleFromBits(args(Argument.First), args(Argument.Second))),
  );
  host.method(className, false, "removeObjectForKey:", (_, args) =>
    set(args(Argument.First), undefined),
  );
}
