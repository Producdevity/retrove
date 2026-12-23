import { FunctionIndex } from "../translation/function-index";
import { ForeignPages } from "../translation/foreign-pages";
import { i32Global, type TranslationImports } from "../translation/install";
import { PageBits, type StateLayout } from "../translation/layout";
import type { CompiledModule } from "../translation/tier-options";
import { missingFunction } from "../translation/missing-function";
import type { CodeMessage } from "./protocol";
import type { RetiredSlots } from "./retired-slots";

const WORD_ALIGNMENT = 3;
/** Where a worker reads the slots it must give up, and the count from before its thread started. */
interface RetiredFor {
  readonly slots: RetiredSlots;
  readonly worker: number;
  readonly seen: number;
}
/**
 * A worker's own function table. Its slots mirror the main thread's slot numbers, because
 * translated code reaches other functions through the shared address index, which holds main
 * table slots. Slots are filled on demand by instantiating the main thread's compiled modules
 * over this worker's state block.
 */
export class WorkerCode {
  readonly table = new WebAssembly.Table({ element: "anyfunc", initial: 0 });
  readonly #imports: TranslationImports;
  readonly #missing: WebAssembly.ExportValue;
  readonly #filled = new Set<number>();
  readonly #index: FunctionIndex;
  readonly #foreign: ForeignPages | undefined;
  #generation: number;
  #seen: number;
  constructor(
    memory: WebAssembly.Memory,
    private readonly layout: () => StateLayout,
    generation: number,
    private readonly retired: RetiredFor,
    /** In-place import handler (`HostCalls.call`); 0 sends the call to the main thread. */
    host: (pc: number) => number = () => 0,
  ) {
    const L = layout(),
      view = new DataView(memory.buffer);
    this.#imports = {
      memory,
      table: this.table,
      arena: i32Global(L.arena),
      labels: i32Global(0),
      state: i32Global(L.registers),
      host,
    };
    this.#missing = missingFunction(this.#imports, L);
    this.#index = new FunctionIndex(
      () => view,
      () => this.layout().index,
    );
    this.#foreign = L.foreign && new ForeignPages(L.foreign.base, () => view);
    this.#generation = generation;
    this.#seen = retired.seen;
  }
  get generation(): number {
    return this.#generation;
  }
  /** Main table slot + 1 for a guest PC, 0 when the main thread has nothing translated there. */
  entry(pc: number): number {
    const inside = this.#index.get(pc);
    if (inside !== undefined) return inside;
    if (pc & WORD_ALIGNMENT) return 0;
    return this.#foreign?.entry(pc >>> PageBits) ?? 0;
  }
  has(slot: number): boolean {
    return this.#filled.has(slot);
  }
  /** Grows the table with missing-slot functions, so every slot translated code can reach exists. */
  reserve(slots: number): void {
    if (slots > this.table.length) this.table.grow(slots - this.table.length, this.#missing);
  }
  /**
   * Installs the module of a code message. Its slots may have been retired since it was sent, but
   * not handed out again while this worker had not given them up, so giving up comes after.
   */
  receive({ generation, compiled }: Pick<CodeMessage, "generation" | "compiled">): void {
    this.renew(generation);
    if (compiled) this.#install(compiled);
    this.giveUp();
  }
  #install(compiled: CompiledModule): void {
    // Code messages for functions of one module arrive repeatedly; an instance per message holds
    // engine code that is not freed until the worker collects garbage.
    if (compiled.slots.every((slot) => this.#filled.has(slot))) return;
    const exports = new WebAssembly.Instance(compiled.module, {
      env: { ...this.#imports, labels: i32Global(compiled.labels) },
    }).exports;
    this.reserve(Math.max(...compiled.slots) + 1);
    compiled.slots.forEach((slot, offset) => {
      const exported = exports[compiled.exports[offset] ?? ""];
      if (typeof exported !== "function") throw new Error("Missing translated export.");
      this.table.set(slot, exported);
      this.#filled.add(slot);
    });
  }
  /** Drops the instances in slots the main thread retired; only outside translated code. */
  giveUp(): void {
    const { slots, worker } = this.retired;
    this.#seen = slots.giveUp(worker, this.#seen, (slot) => {
      if (this.#filled.delete(slot)) this.table.set(slot, this.#missing);
    });
  }
  /** Drops every instance when the main thread reused label blocks for a new generation. */
  renew(generation: number): void {
    if (generation === this.#generation) return;
    for (const slot of this.#filled) this.table.set(slot, this.#missing);
    this.#filled.clear();
    this.#generation = generation;
  }
}
