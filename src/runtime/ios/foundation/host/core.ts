import type { FoundationBase, Helpers } from "./types";

type CoreHelpers = Pick<
  Helpers,
  "classPointer" | "singleton" | "associated" | "get" | "dictionary" | "entries"
>;

const NUMBER_KEY_PREFIX = "\u0000number:";

export function createCore(base: FoundationBase): CoreHelpers {
  const { names, alloc, state, isKind, text, retain, release } = base;
  const classPointer = (name: string): number => {
    const value = names.get(name);
    if (value === undefined) throw new Error(`Unknown Foundation class ${name}.`);
    return value;
  };
  const singletons = new Map<string, () => number>();
  const singleton = (name: string): (() => number) => {
    const existing = singletons.get(name);
    if (existing) return existing;
    let value = 0;
    const created = () => (value ||= alloc(classPointer(name)));
    singletons.set(name, created);
    return created;
  };
  const keyOf = (key: number): string | number => {
    if (isKind(key, "NSString")) return text(key);
    const value = state.numbers.get(key);
    return value === undefined
      ? key
      : NUMBER_KEY_PREFIX + String(typeof value === "bigint" ? value : Number(value));
  };
  const associated: Helpers["associated"] = (self, key, value) => {
    let dict = state.dicts.get(self);
    if (!dict) {
      dict = new Map();
      state.dicts.set(self, dict);
    }
    const name = keyOf(key);
    const previous = dict.get(name);
    if (value || previous) state.enumeration.changed(self);
    if (value) dict.set(name, [retain(key), retain(value)]);
    else dict.delete(name);
    if (!previous) return undefined;
    return (async () => {
      await release(previous[0]);
      await release(previous[1]);
    })();
  };
  const get: Helpers["get"] = (self, key) => state.dicts.get(self)?.get(keyOf(key))?.[1] ?? 0;
  const dictionary: Helpers["dictionary"] = (cls, pairs) => {
    const pointer = alloc(cls);
    for (const [key, value] of pairs) if (key && value) void associated(pointer, key, value);
    return pointer;
  };
  const entries = (pointer: number): [number, number][] =>
    Array.from(state.dicts.get(pointer)?.values() ?? []);
  return { classPointer, singleton, associated, get, dictionary, entries };
}
