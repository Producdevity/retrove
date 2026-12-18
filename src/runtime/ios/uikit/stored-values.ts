import { doubleBits, doubleFromBits, floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { setterName } from "../objc/instance-values";
import { structureMethod, type UIKitHost } from "./host";
import type { TouchBase } from "./touch/context";

type StoredHost = Pick<UIKitHost, "method" | "structure" | "retain" | "release" | "write" | "send">;
interface Names {
  readonly name: string;
  /** The getter, when it is not the property's name. */
  readonly getter?: string;
  /** The setters, when they are not `set<Name>:`. */
  readonly setters?: readonly string[];
}
/** A retained object; `copy` stores `copy` of the value, as a `copy` property does. */
interface ObjectRow extends Names {
  readonly kind: "object";
  readonly copy?: boolean;
}
/** A one-word value: BOOL, integer, enumeration, CGFloat bits or a weak pointer. */
interface WordRow extends Names {
  readonly kind: "word";
  readonly fallback?: number;
}
interface DoubleRow extends Names {
  readonly kind: "double";
  readonly fallback?: number;
}
/** A structure of CGFloats, such as CGSize or UIEdgeInsets. */
interface FloatsRow extends Names {
  readonly kind: "floats";
  readonly fallback: readonly number[];
}
export type StoredRow = ObjectRow | WordRow | DoubleRow | FloatsRow;
type Slot = number | readonly number[];

/**
 * Properties that only remember what the app set, for objects whose class has its own dealloc.
 * The owner calls `dispose` from that dealloc.
 */
export class StoredValues {
  readonly #values = new Map<number, Map<string, Slot>>();
  readonly #held = new Set<string>();
  constructor(private readonly host: StoredHost) {}

  #slots(self: number): Map<string, Slot> {
    let slots = this.#values.get(self);
    if (!slots) this.#values.set(self, (slots = new Map<string, Slot>()));
    return slots;
  }
  get(self: number, name: string, fallback = 0): number {
    const value = this.#values.get(self)?.get(name);
    return typeof value === "number" ? value : fallback;
  }
  floats(self: number, name: string, fallback: readonly number[]): readonly number[] {
    const value = this.#values.get(self)?.get(name);
    return typeof value === "object" ? value : fallback;
  }
  set(self: number, name: string, value: Slot): void {
    this.#slots(self).set(name, value);
  }
  async hold(self: number, name: string, value: number): Promise<void> {
    const previous = this.get(self, name);
    this.#held.add(name);
    this.set(self, name, value ? this.host.retain(value) : 0);
    if (previous) await this.host.release(previous);
  }
  async dispose(self: number): Promise<void> {
    const slots = this.#values.get(self);
    this.#values.delete(self);
    for (const [name, value] of slots ?? [])
      if (this.#held.has(name) && typeof value === "number" && value)
        await this.host.release(value);
  }
  install(className: string, rows: readonly StoredRow[]): void {
    for (const row of rows) {
      const getter = row.getter ?? row.name;
      const setters = row.setters ?? [setterName(row.name)];
      switch (row.kind) {
        case "object":
          this.#held.add(row.name);
          this.host.method(className, false, getter, (self) => this.get(self, row.name));
          for (const setter of setters)
            this.host.method(className, false, setter, async (self, args) => {
              const value = args(Argument.First);
              if (row.copy && value) {
                const copied = await this.host.send(value, "copy");
                await this.hold(self, row.name, typeof copied === "number" ? copied : 0);
                if (typeof copied === "number" && copied) await this.host.release(copied);
              } else await this.hold(self, row.name, value);
            });
          break;
        case "word":
          this.host.method(className, false, getter, (self) =>
            this.get(self, row.name, row.fallback),
          );
          for (const setter of setters)
            this.host.method(className, false, setter, (self, args) => {
              this.set(self, row.name, args(Argument.First));
            });
          break;
        case "double":
          this.host.method(className, false, getter, (self) =>
            doubleBits(this.get(self, row.name, row.fallback)),
          );
          for (const setter of setters)
            this.host.method(className, false, setter, (self, args) => {
              this.set(self, row.name, doubleFromBits(args(Argument.First), args(Argument.Second)));
            });
          break;
        case "floats":
          this.host.structure(
            className,
            false,
            getter,
            structureMethod((self, _args, out) => {
              this.floats(self, row.name, row.fallback).forEach((value, index) =>
                this.host.write(out + index * WORD_BYTES, floatBits(value)),
              );
            }),
          );
          for (const setter of setters)
            this.host.method(className, false, setter, (self, args) => {
              this.set(
                self,
                row.name,
                row.fallback.map((_, index) => floatFromBits(args(index))),
              );
            });
          break;
      }
    }
  }
}

/** Stored values for classes of the touch layer. */
export function touchStoredValues(
  ctx: Pick<TouchBase, "method" | "retain" | "releaseFromHost" | "write" | "send">,
): StoredValues {
  return new StoredValues({
    method: ctx.method,
    structure: ctx.method,
    retain: ctx.retain,
    release: ctx.releaseFromHost,
    write: ctx.write,
    send: ctx.send,
  });
}
