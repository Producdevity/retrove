import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument, type FoundationHost } from "../objc/host";
import type { PreferenceDictionary, PreferenceValue } from "./preference-codec";

type Value = PreferenceValue | undefined;
export interface AccessorHost extends Pick<
  FoundationHost,
  "hostClass" | "method" | "text" | "string"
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
  installGetters(host, className, value);
  installSetters(host, className, set);
  host.method(className, false, "dictionaryRepresentation", () =>
    host.property(store.representation()),
  );
  host.method(className, false, "synchronize", sync);
  return { value, set };
}

function installGetters(host: AccessorHost, className: string, value: (key: number) => Value) {
  host.method(className, false, "objectForKey:", (_, args) =>
    host.property(value(args(Argument.First))),
  );
  for (const [selector, matches] of COLLECTION_GETTERS)
    host.method(className, false, selector, (_, args) => {
      const item = value(args(Argument.First));
      return matches(item) ? host.property(item) : 0;
    });
  host.method(className, false, "stringForKey:", (_, args) => {
    const item = value(args(Argument.First));
    if (typeof item === "string" || typeof item === "number") return host.string(String(item));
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
