import { readString, write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import { GuestProcess } from "../../platform";
import { Errno } from "../bsd-errno";
import type { GuestHeap } from "../guest-imports";
import type { SystemImport } from "./types";

type Memory = Parameters<typeof readString>[0];
const ASSIGNMENT = "=";

const Argument = { Overwrite: 2 } as const;

/** The process environment: the value strings keep their address until the variable changes. */
export class Environment {
  readonly #values = new Map<string, string>(Object.entries(GuestProcess.Environment));
  readonly #pointers = new Map<string, number>();
  /** The word that holds environ, and the memory to keep its list current in. */
  #block: { readonly cpu: GuestMemory; readonly pointer: number } | undefined;
  constructor(private readonly heap: GuestHeap) {}
  get(name: string): number {
    const value = this.#values.get(name);
    if (value === undefined) return 0;
    let pointer = this.#pointers.get(name);
    if (pointer === undefined) {
      pointer = this.heap.string(value);
      this.#pointers.set(name, pointer);
    }
    return pointer;
  }
  /** The address of environ, whose list follows every later change. */
  block(cpu: GuestMemory): number {
    if (!this.#block) {
      this.#block = { cpu, pointer: this.heap.zero(WORD_BYTES) };
      this.#publish();
    }
    return this.#block.pointer;
  }
  #publish(): void {
    if (!this.#block) return;
    const { cpu, pointer } = this.#block,
      list = this.heap.zero((this.#values.size + 1) * WORD_BYTES);
    [...this.#values].forEach(([name, value], index) =>
      write32(cpu, list + index * WORD_BYTES, this.heap.string(name + ASSIGNMENT + value)),
    );
    write32(cpu, pointer, list);
  }
  set(name: string, value: string, overwrite: boolean): void {
    if (!overwrite && this.#values.has(name)) return;
    this.#values.set(name, value);
    this.#release(name);
  }
  unset(name: string): void {
    this.#values.delete(name);
    this.#release(name);
  }
  /** The old value and list stay allocated: a caller may still hold them, as on Darwin. */
  #release(name: string): void {
    this.#pointers.delete(name);
    this.#publish();
  }
}

const validName = (name: string): boolean => name.length > 0 && !name.includes(ASSIGNMENT);

/** getenv, setenv, unsetenv and putenv over one shared environment. */
export function environmentImports(
  cpu: Memory,
  environment: Environment,
  fail: (errno: number) => number,
): Record<string, SystemImport> {
  return {
    _getenv: (a) => (a(0) ? environment.get(readString(cpu, a(0))) : 0),
    _setenv: (a) => {
      const name = a(0) ? readString(cpu, a(0)) : "";
      if (!validName(name) || !a(1)) return fail(Errno.Invalid);
      environment.set(name, readString(cpu, a(1)), a(Argument.Overwrite) !== 0);
      return 0;
    },
    _unsetenv: (a) => {
      const name = a(0) ? readString(cpu, a(0)) : "";
      if (!validName(name)) return fail(Errno.Invalid);
      environment.unset(name);
      return 0;
    },
    _putenv: (a) => {
      if (!a(0)) return fail(Errno.Invalid);
      const text = readString(cpu, a(0)),
        split = text.indexOf(ASSIGNMENT);
      if (split === 0) return fail(Errno.Invalid);
      if (split < 0) environment.unset(text);
      else environment.set(text.slice(0, split), text.slice(split + 1), true);
      return 0;
    },
  };
}
