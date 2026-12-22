import type { MappableMemory } from "../../memory/guest-memory";
import type { LibraryName } from "./names";
import type { NamedLibrary } from "./select";

const PAGE = 4096;
const READ_EXECUTE = 5;
/** Each library's own handle for __cxa_atexit. */
const DSO_HANDLE = "___dso_handle";
/** Operators that a definition in the app replaces in every library, as dyld's weak binding does. */
const REPLACEABLE = /^__Z(n[wa]m|d[la]Pv)(RKSt9nothrow_t)?$/;

export interface LibraryMemory extends Pick<MappableMemory, "write"> {
  protect(address: number, size: number, permissions: number): void;
}
export interface LibraryLinks {
  /** The app's own definition of a symbol. */
  readonly app: (name: string) => number | null | undefined;
  /** Host data, native code or a gate, which names the symbol when nothing implements it. */
  readonly host: (name: string, library: LibraryName) => number;
}

/** The guest C++ libraries of one run, placed in guest memory and bound to each other. */
export class GuestLibraries {
  readonly exports = new Map<string, number>();
  readonly initializers: number[] = [];
  constructor(
    private readonly cpu: LibraryMemory,
    private readonly heap: { alloc(bytes: number, alignment: number): number },
    private readonly links: LibraryLinks,
  ) {}
  install({ name, module }: NamedLibrary): void {
    const base = this.heap.alloc(module.size, PAGE);
    if (!base) throw new Error(`Guest heap exhausted loading ${name}`);
    const bytes = new Uint8Array(module.size);
    bytes.set(module.bytes);
    const view = new DataView(bytes.buffer);
    const add = (at: number, address: number): void =>
      view.setUint32(at, address + view.getUint32(at, true), true);
    for (const at of module.rebases) add(at, base);
    for (const [symbol, offsets] of module.imports) {
      const address = symbol === DSO_HANDLE ? base : this.#resolve(symbol, name);
      for (const at of offsets) add(at, address);
    }
    this.cpu.write(base, bytes);
    this.cpu.protect(base, module.dataStart, READ_EXECUTE);
    for (const [symbol, offset] of module.exports) this.exports.set(symbol, base + offset);
    this.initializers.push(...module.initializers.map((offset) => base + offset));
  }
  #resolve(symbol: string, library: LibraryName): number {
    const replaced = REPLACEABLE.test(symbol) ? this.links.app(symbol) : undefined;
    return replaced ?? this.exports.get(symbol) ?? this.links.host(symbol, library);
  }
}
