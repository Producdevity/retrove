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
export interface PreferenceStore {
  get(key: string): Value;
  set(key: string, value: unknown): void;
  representation(): PreferenceDictionary;
}
/** The values an instance reads and writes, how they are saved, and what a change triggers. */
export interface PreferenceBinding {
  readonly store: PreferenceStore;
  readonly sync: () => number;
  readonly changed?: (self: number) => void | Promise<void>;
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
  readonly value: (self: number, key: number) => Value;
  readonly set: (self: number, key: number, item: unknown) => Promise<void>;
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
  binding: (self: number) => PreferenceBinding,
): PreferenceAccess {
  const value = (self: number, key: number) => binding(self).store.get(host.text(key));
  const commit = async (self: number) => {
    const { sync, changed } = binding(self);
    sync();
    await changed?.(self);
  };
  const store = (self: number, key: number, item: unknown) => {
    binding(self).store.set(host.text(key), item);
  };
  const set = async (self: number, key: number, item: unknown) => {
    store(self, key, item);
    await commit(self);
  };
  installGetters(host, className, binding);
  installSetters(host, className, { set, store, commit });
  host.method(className, false, "dictionaryRepresentation", (self) =>
    host.property(binding(self).store.representation()),
  );
  host.method(className, false, "synchronize", (self) => binding(self).sync());
  return { value, set };
}

function installGetters(
  host: AccessorHost,
  className: string,
  binding: (self: number) => PreferenceBinding,
) {
  const value = (self: number, key: number) => binding(self).store.get(host.text(key));
  const caches = new WeakMap<PreferenceStore, ValueObjects>();
  const object = (self: number, key: number, item: Value) => {
    const { store } = binding(self);
    let objects = caches.get(store);
    if (!objects) caches.set(store, (objects = new ValueObjects(host)));
    return objects.get(host.text(key), item);
  };
  host.method(className, false, "objectForKey:", (self, args) =>
    object(self, args(Argument.First), value(self, args(Argument.First))),
  );
  for (const [selector, matches] of COLLECTION_GETTERS)
    host.method(className, false, selector, (self, args) => {
      const item = value(self, args(Argument.First));
      return matches(item) ? object(self, args(Argument.First), item) : 0;
    });
  host.method(className, false, "stringForKey:", (self, args) => {
    const item = value(self, args(Argument.First));
    if (typeof item === "string") return object(self, args(Argument.First), item);
    if (typeof item === "number") return host.string(String(item));
    return typeof item === "boolean" ? host.string(String(Number(item))) : 0;
  });
  host.method(className, false, "boolForKey:", (self, args) => {
    const item = value(self, args(Argument.First));
    return Number(typeof item === "string" ? /^(?:y|t|[1-9])/i.test(item) : Boolean(item));
  });
  host.method(className, false, "doubleForKey:", (self, args) =>
    doubleBits(Number(value(self, args(Argument.First))) || 0),
  );
}

interface Writers {
  readonly set: (self: number, key: number, item: unknown) => Promise<void>;
  readonly store: (self: number, key: number, item: unknown) => void;
  readonly commit: (self: number) => Promise<void>;
}
function installSetters(host: AccessorHost, className: string, { set, store, commit }: Writers) {
  host.method(className, false, "setObject:forKey:", async (self, args) => {
    const object = args(Argument.First);
    try {
      store(self, args(Argument.Second), host.plist(object));
    } catch {
      // iOS 4-6 log and skip non-property-list values instead of raising.
      host.warn("Attempt to insert non-property value", {
        key: host.text(args(Argument.Second)),
        class: host.className(object),
      });
      return;
    }
    await commit(self);
  });
  host.method(className, false, "setBool:forKey:", (self, args) =>
    set(self, args(Argument.Second), Boolean(args(Argument.First))),
  );
  host.method(className, false, "setDouble:forKey:", (self, args) =>
    set(self, args(Argument.Third), doubleFromBits(args(Argument.First), args(Argument.Second))),
  );
  host.method(className, false, "removeObjectForKey:", (self, args) =>
    set(self, args(Argument.First), undefined),
  );
}
