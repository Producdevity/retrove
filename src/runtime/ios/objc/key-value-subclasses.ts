import type { HostMethod } from "./host";
import type { ObjcCore } from "./core";
import { IMPLICIT_ARGUMENTS, parseMethodEncoding, wordLength } from "./invocation/encoding";
import type { MethodValue } from "./implementations";
import { isLandingPad } from "./key-value-raising";

const PREFIX = "NSKVONotifying_";
const WILL_CHANGE = "willChangeValueForKey:";
const DID_CHANGE = "didChangeValueForKey:";
/** Setter arguments to forward when the guest method has no type encoding. */
const DEFAULT_SETTER_WORDS = 1;
const setterName = (key: string): string => `set${key.charAt(0).toUpperCase()}${key.slice(1)}:`;
export interface KeyValueSubclasses {
  /** Makes `object` notify before and after its setter for `key` runs. */
  readonly observe: (object: number, key: string) => Promise<void>;
}
/** The words a guest setter takes after self and _cmd. */
function argumentWords(encoding: string | undefined): number {
  if (!encoding) return DEFAULT_SETTER_WORDS;
  try {
    return parseMethodEncoding(encoding)
      .arguments.slice(IMPLICIT_ARGUMENTS)
      .reduce((total, type) => total + wordLength(type.size), 0);
  } catch {
    return DEFAULT_SETTER_WORDS;
  }
}
/** The isa-swizzling that gives observed objects automatic notifications, as NSKVONotifying_ classes do. */
export function keyValueSubclasses(core: ObjcCore): KeyValueSubclasses {
  const { registry, memory, messenger, strings, guest } = core;
  const originals = new Map<number, number>();
  const wrapped = new Map<number, Set<string>>();
  const subclassOf = (cls: number): number => {
    if (originals.has(cls)) return cls;
    const record = registry.record(cls);
    if (record.isMeta || registry.names.get(record.name) !== cls) return 0;
    const subclass = registry.hostClass(PREFIX + record.name, record.name, record.size);
    if (!originals.has(subclass)) {
      originals.set(subclass, cls);
      registry.method(PREFIX + record.name, false, "class", () => cls);
      registry.method(PREFIX + record.name, true, "initialize", () => {});
    }
    return subclass;
  };
  const notifying =
    (key: string, selector: string, original: HostMethod | number, words: number): HostMethod =>
    async (self, args) => {
      const before = await messenger.send(self, WILL_CHANGE, [strings.string(key)]);
      if (isLandingPad(before)) return before;
      const result =
        typeof original === "number"
          ? await guest.callGuest(original, [
              self,
              registry.selector(selector),
              ...Array.from({ length: words }, (_, index) => args(index)),
            ])
          : await original(self, args);
      const after = await messenger.send(self, DID_CHANGE, [strings.string(key)]);
      if (isLandingPad(after)) return after;
      return result;
    };
  const wrap = async (subclass: number, key: string): Promise<void> => {
    const done = wrapped.get(subclass) ?? new Set<string>();
    wrapped.set(subclass, done);
    if (done.has(key)) return;
    const selector = setterName(key);
    const original: MethodValue | null = registry.lookup(subclass, selector);
    if (!original || (typeof original !== "number" && "stret" in original)) {
      done.add(key);
      return;
    }
    const automatic = await messenger.send(
      registry.record(originals.get(subclass) ?? 0).owner,
      "automaticallyNotifiesObserversForKey:",
      [strings.string(key)],
    );
    // Another thread may have been here while the app answered.
    if (done.has(key)) return;
    done.add(key);
    if (!automatic) return;
    const words =
      typeof original === "number" ? argumentWords(registry.typeEncoding(subclass, selector)) : 0;
    registry.record(subclass).methods.set(selector, notifying(key, selector, original, words));
  };
  return {
    observe: async (object, key) => {
      const subclass = subclassOf(memory.read(object));
      if (!subclass) return;
      if (memory.read(object) !== subclass) memory.write(object, subclass);
      await wrap(subclass, key);
    },
  };
}
