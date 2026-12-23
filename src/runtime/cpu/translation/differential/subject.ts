import { vi } from "vite-plus/test";
import { i32Global } from "../install";
import { stateLayout, StopState } from "../layout";
import { translate, type FunctionRange } from "../translate";
import {
  CoreRegisters,
  CpsrFlags,
  DataBytes,
  DataStart,
  FpSaturationShift,
  LaneCount,
  type CpuState,
  type Outcome,
} from "./cpu-state";
import { Code } from "../wasm-code";
import { Type } from "../wasm-opcodes";
import { powerOfTwo } from "./encoding";

const WORD_BYTES = 4;
const HALF_BYTES = 2;
const MEMORY_PAGES = 512;
const StateBase = 0x100_0000;
const IndexBase = 0x110_0000;
const LabelBase = 0x120_0000;
const AddressMask = 0xff_ffff;
const RUN_FAST = 0x0300_0000;
const BUDGET = 0x7fff_ffff;
const NO_STOP = 0xffff_fffe;
const Flag = { N: 31, Z: 30, C: 29, V: 28, Q: 27, Ge: 16, GeMask: 0xf } as const;
const FLAG_ORDER = [Flag.N, Flag.Z, Flag.C, Flag.V] as const;
/** No executable index: code leaves for every PC outside its own function. */
const layout = stateLayout(
  StateBase,
  { arena: 0, mask: AddressMask },
  { base: IndexBase, start: 0, end: 0 },
);

type Run = (state: CpuState) => Outcome;
const isEntry = (value: unknown): value is (pc: number) => number => typeof value === "function";

/** Runs `emit` and throws if it emitted WebAssembly SIMD. */
function withoutSimd<T>(emit: () => T): T {
  const operations = vi.spyOn(Code.prototype, "simd"),
    loads = vi.spyOn(Code.prototype, "simdMemory"),
    locals = vi.spyOn(Code.prototype, "local");
  try {
    const result = emit();
    if (operations.mock.calls.length || loads.mock.calls.length)
      throw new Error("SIMD operation in code for engines without it");
    if (locals.mock.calls.some(([type]) => type === Type.V128))
      throw new Error("128-bit local in code for engines without them");
    return result;
  } finally {
    for (const spy of [operations, loads, locals]) spy.mockRestore();
  }
}

/** The translator, running each case as a function of its own in one shared memory. */
export class TranslatedCpu {
  readonly #memory = new WebAssembly.Memory({ initial: MEMORY_PAGES });
  readonly #view = new DataView(this.#memory.buffer);
  constructor(
    readonly codeStart: number,
    readonly code: Uint8Array,
    readonly simd = true,
    readonly faults = false,
  ) {}
  #word(address: number): number | undefined {
    const at = address - this.codeStart;
    if (at < 0 || at + WORD_BYTES > this.code.length) return undefined;
    return new DataView(this.code.buffer, this.code.byteOffset).getUint32(at, true);
  }
  /** Compiles the ranges as one module; ranges with unsupported instructions have no runner. */
  async load(ranges: readonly FunctionRange[]): Promise<ReadonlyMap<number, Run>> {
    new Uint8Array(this.#memory.buffer).set(this.code, this.codeStart);
    let labels = LabelBase;
    const input = {
      readWord: (address: number) => this.#word(address),
      isCode: (address: number) => this.#word(address & ~(WORD_BYTES - 1)) !== undefined,
      entries: [],
      stopPC: NO_STOP,
      simd: this.simd,
      faults: this.faults,
      layout,
      labelAddress: ({ start, end }: FunctionRange) => {
        const address = labels;
        labels += HALF_BYTES * (end - (start & ~1));
        return address;
      },
    };
    const functions = ranges.map(({ start, end }) => ({ start, end }));
    const run = () => translate({ ...input, functions }),
      translation = this.simd ? run() : withoutSimd(run);
    const refused = new Set(translation.statistics.unsupportedExecutable);
    const { instance } = await WebAssembly.instantiate(translation.wasm, {
      env: {
        memory: this.#memory,
        table: new WebAssembly.Table({ element: "anyfunc", initial: 1 }),
        arena: i32Global(0),
        labels: i32Global(0),
        state: i32Global(layout.registers),
        host: () => 0,
      },
    });
    const runs = new Map<number, Run>();
    for (const { start, end, exportName, labelAddress, labels: table } of translation.functions) {
      new Int32Array(this.#memory.buffer).set(table, labelAddress / WORD_BYTES);
      const entry = instance.exports[exportName];
      if (!isEntry(entry)) throw new Error("Missing export " + exportName);
      let supported = true;
      for (let address = start & ~1; address < end; address += HALF_BYTES)
        if (refused.has(address)) supported = false;
      if (supported) runs.set(start, (state) => this.#run(entry, start, state));
    }
    return runs;
  }
  #run(entry: (pc: number) => number, start: number, state: CpuState): Outcome {
    const view = this.#view;
    const put = (address: number, value: number) => view.setUint32(address, value, true),
      take = (address: number) => view.getUint32(address, true);
    state.core.forEach((value, n) => put(layout.registers + WORD_BYTES * n, value));
    state.lanes.forEach((value, n) => put(layout.vfp + WORD_BYTES * n, value));
    FLAG_ORDER.forEach((shift, n) => {
      put(layout.flags + WORD_BYTES * n, (state.cpsr >>> shift) & 1);
      put(layout.fpFlags + WORD_BYTES * n, (state.fpscr >>> shift) & 1);
    });
    put(layout.q, (state.cpsr >>> Flag.Q) & 1);
    put(layout.ge, (state.cpsr >>> Flag.Ge) & Flag.GeMask);
    put(layout.fpscr, (state.fpscr | RUN_FAST) >>> 0);
    put(layout.budget, BUDGET);
    put(layout.depth, 0);
    put(layout.stopped, StopState.Running);
    put(layout.exclusiveAddress, 0);
    new Uint8Array(this.#memory.buffer).set(state.data, DataStart);
    const pc = entry(start) >>> 0;
    const flags = (base: number) =>
      FLAG_ORDER.reduce(
        (all, shift, n) => all + take(base + WORD_BYTES * n) * powerOfTwo(shift),
        0,
      );
    const cpsr =
      flags(layout.flags) +
      take(layout.q) * powerOfTwo(Flag.Q) +
      take(layout.ge) * powerOfTwo(Flag.Ge);
    return {
      core: Uint32Array.from({ length: CoreRegisters }, (_, n) =>
        take(layout.registers + WORD_BYTES * n),
      ),
      lanes: Uint32Array.from({ length: LaneCount }, (_, n) => take(layout.vfp + WORD_BYTES * n)),
      data: new Uint8Array(this.#memory.buffer.slice(DataStart, DataStart + DataBytes)),
      cpsr: (cpsr & CpsrFlags) >>> 0,
      fpscr: flags(layout.fpFlags),
      saturated: ((take(layout.fpscr) >>> FpSaturationShift) & 1) === 1,
      pc,
      fault: take(layout.stopped) === StopState.Fault ? take(layout.faultAddress) : undefined,
    };
  }
}
