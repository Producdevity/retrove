import { SqliteCode, type SqliteEngine } from "./engine";

const ascii = (text: string): number[] => [...new TextEncoder().encode(text)];
const Wasm = {
  Header: [...ascii("\0asm"), 1, 0, 0, 0],
  TypeSection: 1,
  ImportSection: 2,
  ExportSection: 7,
  FunctionType: 0x60,
  I32: 0x7f,
  I64: 0x7e,
  FunctionKind: 0,
} as const;
const NAME = ascii("f");
const IMPORT_MODULE = ascii("env");
const SIGNATURE_SPLIT = ">";

type Argument = number | bigint;
export type Implementation = (...args: Argument[]) => number | undefined;

function section(id: number, body: number[]): number[] {
  return [id, body.length, ...body];
}

/** A module that imports one JS function with `signature` and exports it for table slots. */
function moduleBytes(signature: string): Uint8Array<ArrayBuffer> {
  const [parameters = "", results = ""] = signature.split(SIGNATURE_SPLIT);
  const kind = (letter: string) => (letter === "l" ? Wasm.I64 : Wasm.I32);
  const type = [
    1,
    Wasm.FunctionType,
    parameters.length,
    ...parameters.split("").map(kind),
    results.length,
    ...results.split("").map(kind),
  ];
  const imported = [
    1,
    IMPORT_MODULE.length,
    ...IMPORT_MODULE,
    NAME.length,
    ...NAME,
    Wasm.FunctionKind,
    0,
  ];
  const exported = [1, NAME.length, ...NAME, Wasm.FunctionKind, 0];
  return new Uint8Array([
    ...Wasm.Header,
    ...section(Wasm.TypeSection, type),
    ...section(Wasm.ImportSection, imported),
    ...section(Wasm.ExportSection, exported),
  ]);
}

/**
 * Function pointers SQLite can call that run JS. A signature lists parameters (`i` = 32-bit,
 * `l` = 64-bit) then `>` and `i` when it returns an int.
 */
export class Trampolines {
  readonly #modules = new Map<string, WebAssembly.Module>();
  readonly #free: number[] = [];
  readonly #held = new Map<string, number[]>();
  constructor(private readonly engine: SqliteEngine) {}
  /** `leave` marks a callback of the guest, and answers for it when the guest does not return. */
  install(signature: string, implementation: Implementation, leave?: Implementation): number {
    let compiled = this.#modules.get(signature);
    if (!compiled) {
      compiled = new WebAssembly.Module(moduleBytes(signature));
      this.#modules.set(signature, compiled);
    }
    const failed: Implementation = () => SqliteCode.InputOutput,
      { departures } = this.engine,
      run = departures.callback(implementation, leave ?? failed, leave !== undefined);
    const { f } = new WebAssembly.Instance(compiled, { env: { f: run } }).exports;
    if (typeof f !== "function") throw new Error("SQLite trampoline did not export its function.");
    const { table } = this.engine;
    const slot = this.#free.pop() ?? table.grow(1);
    table.set(slot, f);
    return slot;
  }
  /** Keeps `slots` for `key` and releases the ones a previous registration of `key` left. */
  replace(key: string, slots: readonly number[]): void {
    for (const slot of this.#held.get(key) ?? []) this.release(slot);
    if (slots.length) this.#held.set(key, [...slots]);
    else this.#held.delete(key);
  }
  release(slot: number): void {
    if (!slot) return;
    this.engine.table.set(slot, null);
    this.#free.push(slot);
  }
}
