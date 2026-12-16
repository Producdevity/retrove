import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument, type FoundationHost } from "./host";

type ValueHost = Pick<FoundationHost, "method" | "retain" | "release" | "destroy">;
/** The plain properties of a class, by how their values are stored. */
export interface PropertyNames {
  /** Objects the instance retains. */
  readonly objects?: readonly string[];
  /** Weak references and other one-word values, with their defaults. */
  readonly words?: Readonly<Record<string, number>>;
  /** BOOL values whose getter starts with `is`, with their defaults. */
  readonly flags?: Readonly<Record<string, number>>;
  readonly doubles?: Readonly<Record<string, number>>;
}
export interface InstanceValues {
  /** A one-word value or object pointer, or its default. */
  get(self: number, name: string): number;
  double(self: number, name: string): number;
  set(self: number, name: string, value: number): void;
  /** Stores `value` with a reference, dropping the previous one. */
  hold(self: number, name: string, value: number): Promise<void>;
}

const capitalized = (name: string) => `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`;
export const setterName = (name: string) => `set${capitalized(name)}:`;

/**
 * Installs getters and setters that only store their value, and a dealloc that drops them.
 * `finish` is the superclass's dealloc.
 */
export function installInstanceValues(
  host: ValueHost,
  className: string,
  names: PropertyNames,
  finish: (self: number) => void | Promise<void> = (self) => host.destroy(self),
): InstanceValues {
  const instances = new Map<number, Map<string, number>>();
  const held = new Set(names.objects);
  const defaults = new Map(
    [names.words, names.flags, names.doubles].flatMap((group) => Object.entries(group ?? {})),
  );
  const get = (self: number, name: string) =>
    instances.get(self)?.get(name) ?? defaults.get(name) ?? 0;
  const set = (self: number, name: string, value: number) => {
    let values = instances.get(self);
    if (!values) instances.set(self, (values = new Map<string, number>()));
    values.set(name, value);
  };
  const hold = async (self: number, name: string, value: number) => {
    const old = get(self, name);
    held.add(name);
    set(self, name, value ? host.retain(value) : 0);
    if (old) await host.release(old);
  };
  const scalar = (name: string, getter: string) => {
    host.method(className, false, getter, (self) => get(self, name));
    host.method(className, false, setterName(name), (self, args) =>
      set(self, name, args(Argument.First)),
    );
  };
  for (const name of names.objects ?? []) {
    host.method(className, false, name, (self) => get(self, name));
    host.method(className, false, setterName(name), (self, args) =>
      hold(self, name, args(Argument.First)),
    );
  }
  for (const name of Object.keys(names.words ?? {})) scalar(name, name);
  for (const name of Object.keys(names.flags ?? {})) scalar(name, `is${capitalized(name)}`);
  for (const name of Object.keys(names.doubles ?? {})) {
    host.method(className, false, name, (self) => doubleBits(get(self, name)));
    host.method(className, false, setterName(name), (self, args) =>
      set(self, name, doubleFromBits(args(Argument.First), args(Argument.Second))),
    );
  }
  host.method(className, false, "dealloc", async (self) => {
    const values = instances.get(self);
    instances.delete(self);
    for (const [name, value] of values ?? [])
      if (held.has(name) && value) await host.release(value);
    await finish(self);
  });
  return { get, double: get, set, hold };
}
