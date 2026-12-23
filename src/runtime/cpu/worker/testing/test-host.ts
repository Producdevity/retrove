import { expect } from "vite-plus/test";
import { CodeSpace } from "../../translation/code-space";
import type { Random } from "../../translation/differential/random";
import { i32Global } from "../../translation/install";
import { LabelAreas } from "../../translation/label-areas";
import { PageBits, PageBytes, StateBytes, stateLayout } from "../../translation/layout";
import type { CompiledModule } from "../../translation/tier-options";
import { emptyStatistics } from "../../translation/tier-statistics";
import { Code } from "../../translation/wasm-code";
import { module } from "../../translation/wasm-module";
import { Op, Type } from "../../translation/wasm-opcodes";
import { ModuleRegistry } from "../module-registry";
import { WorkerCode } from "../worker-code";

export const Guest = {
  Code: 0x10000,
  Span: 0x400,
  Foreign: 0x20000,
  ForeignPages: 6,
} as const;
const Host = {
    Index: 0x1000,
    Foreign: 0x3000,
    State: 0x8000,
    Labels: 0x10000,
    End: 0x20000,
  } as const,
  WasmPages = 2,
  LabelBytes = 64,
  Headroom = 256,
  REAL = 0x8000_0000,
  FUNCTIONS = 4;

export type Call = (pc: number) => number;
export const callable = (value: unknown): value is Call => typeof value === "function";
/** `id * FUNCTIONS + k` of the function in a slot, and the id its label block holds when it runs. */
interface Ran {
  readonly code: number;
  readonly labels: number;
}

/** A module of `count` functions that return their code and store the id their label block holds at `scratch`. */
function compile(id: number, count: number, scratch: number): WebAssembly.Module {
  const functions = Array.from({ length: count }, (_, k) => {
    const c = new Code(1);
    c.state().labels().memory(Op.I32Load, 0).memory(Op.I32Store, scratch);
    c.i32(REAL | (id * FUNCTIONS + k));
    return { type: 0, code: c, exportName: `f${k}` };
  });
  return new WebAssembly.Module(
    module({ types: [{ params: [Type.I32], results: [Type.I32] }], functions, shared: true }),
  );
}

/** The main thread's side: installs overlapping code, replaces it, flushes, and has frames of its own. */
export function mainThread(random: Random) {
  const memory = new WebAssembly.Memory({ initial: WasmPages, maximum: WasmPages, shared: true }),
    view = new DataView(memory.buffer),
    registry = new ModuleRegistry(),
    table = new WebAssembly.Table({ element: "anyfunc", initial: 0 }),
    index = { base: Host.Index, start: Guest.Code, end: Guest.Code + Guest.Span },
    shared = { arena: 0, mask: 0xffff },
    layoutOf = (thread: number) => ({
      ...stateLayout(Host.State + StateBytes * thread, shared, index),
      foreign: { base: Host.Foreign, slots: 1024 },
    }),
    main = layoutOf(0),
    region = { state: Host.State, foreign: Host.Foreign, index: Host.Index },
    labels = new LabelAreas(0, { ...region, labels: Host.Labels, bytes: Host.End }),
    statistics = emptyStatistics(),
    frames: { readonly run: Call; readonly code: number }[] = [],
    /** The code last installed in each slot. */
    owners = new Map<number, number>(),
    code = new CodeSpace({
      ...{ table, labels, statistics },
      view: () => view,
      layout: () => main,
      foreign: Host.Foreign,
      codeBudget: undefined,
      reclaim: undefined,
      modules: registry,
      codeOnStack: () => frames.length > 0,
    }),
    scratch = main.scratch - main.registers;
  let ids = 0;
  const range = (pc: number) => {
    const start = Math.max(Guest.Code, pc - 2 * random.below(40));
    return { start, end: Math.min(index.end, pc + 2 + 2 * random.below(60)) };
  };
  /** Installs a new module with code at `pc`, perhaps with functions elsewhere too. */
  const install = (pc: number): void => {
    const page = pc >= Guest.Foreign ? pc >>> PageBits : undefined,
      others = page === undefined ? random.below(FUNCTIONS) : 0,
      somewhere = () => Guest.Code + 2 * random.below(Guest.Span / 2),
      functions = Array.from({ length: others + 1 }, (_, k) =>
        range(k < others ? somewhere() : pc),
      ),
      id = ++ids,
      count = functions.length,
      block = labels.allocate(LabelBytes);
    if (block === undefined) throw new Error("Label blocks leaked");
    const compiled = compile(id, count, scratch),
      { exports } = new WebAssembly.Instance(compiled, { env: env(main.registers, block) }),
      slots = code.slots.take(count),
      names = functions.map((_, k) => `f${k}`);
    view.setUint32(block, id, true);
    slots.forEach((slot, k) => {
      table.set(slot, exports[`f${k}`]);
      owners.set(slot, id * FUNCTIONS + k);
    });
    registry.record({ module: compiled, labels: block, slots, exports: names });
    code.budget.add(1);
    const installed = { slots, bytes: 1, labels: block, labelBytes: LabelBytes };
    if (page === undefined)
      code.placeBatch(
        { ...installed, translation: { functions: functions.map(translated) } },
        // As when newer code of a function arrived while a batch compiled.
        (start) => start === functions.at(-1)?.start || !random.chance(4),
      );
    else code.placePage(page, { ...installed, translation: { functions: [] } });
  };
  const env = (state: number, block: number): WebAssembly.ModuleImports => ({
    ...{ memory, table, arena: i32Global(0) },
    labels: i32Global(block),
    state: i32Global(state),
  });
  const flush = (): void => {
    code.clear();
    registry.flush();
    for (let slot = 0; slot < table.length; slot++) table.set(slot, null);
    labels.reset();
  };
  /** Runs `run` on `thread`, which must hold `expected` and still have its label block. */
  const check = (thread: number, run: Call, pc: number, expected: number): boolean => {
    const at = layoutOf(thread).scratch;
    view.setUint32(at, 0, true);
    const result = run(pc) >>> 0;
    if (result === pc) return false;
    const ran: Ran = { code: result - REAL, labels: view.getUint32(at, true) };
    expect(ran).toEqual({ code: expected, labels: Math.floor(expected / FUNCTIONS) });
    return true;
  };
  return {
    ...{ memory, registry, code, table, labels, owners, layoutOf, install, flush, check },
    ...{ frames, statistics },
    /** Entries of the index and the foreign pages. */
    entries: () => {
      const found = new Set<number>();
      for (let pc: number = Guest.Code; pc < index.end; pc += 2) found.add(code.entry(pc));
      for (let page = 0; page < Guest.ForeignPages; page++)
        found.add(code.entry(Guest.Foreign + page * PageBytes));
      found.delete(0);
      return found;
    },
  };
}
const translated = ({ start, end }: { start: number; end: number }) => ({
  ...{ start, end, exportName: "", labelAddress: 0, labels: new Int32Array(0), exits: [] },
});
type MainThread = ReturnType<typeof mainThread>;
interface Answer {
  readonly generation: number;
  readonly compiled: CompiledModule;
}

/** An execution worker's thread, one step of its run loop at a time. */
export class SimulatedWorker {
  /** Where the thread is; "asked" and "answered" are one request for code and its message under way. */
  #at: "none" | "starting" | "between" | "asked" | "answered" | "inside" = "none";
  #code: WorkerCode | undefined;
  #seen = 0;
  #wanted = 0;
  #answer: Answer | undefined;
  /** What the index gave translated code, before it calls it; and a function it is running. */
  #next: { readonly pc: number; readonly slot: number; readonly code: number } | undefined;
  #running: { readonly run: Call; readonly code: number } | undefined;
  runs = 0;
  constructor(
    private readonly main: MainThread,
    private readonly random: Random,
    private readonly worker: number,
  ) {}
  get inside(): boolean {
    return this.#at === "inside";
  }
  step(somewhere: number): void {
    const { main, random, worker } = this,
      // Mostly goes on with the code it asked for.
      pc = this.#wanted && !random.chance(3) ? this.#wanted : somewhere,
      { control } = main.registry;
    switch (this.#at) {
      case "none":
        this.#seen = control.retired.start(worker);
        this.#at = "starting";
        return;
      case "starting": {
        const layout = main.layoutOf(worker + 1),
          retired = { slots: control.retired, worker, seen: this.#seen };
        this.#code = new WorkerCode(main.memory, () => layout, control.generation, retired);
        this.#at = "between";
        return;
      }
      case "asked":
        this.#serve();
        return;
      case "answered":
        if (this.#answer?.generation === control.generation) this.#code?.receive(this.#answer);
        this.#at = "between";
        return;
      case "between":
        this.#loop(pc);
        return;
      default:
        if (random.chance(5)) {
          this.#next = this.#running = undefined;
          control.leave(worker);
          this.#at = "between";
        } else this.#run(pc);
    }
  }
  /** One turn of the run loop: gives up code, then asks for the code at `pc` or enters it. */
  #loop(pc: number): void {
    const { main, random, worker } = this,
      { control } = main.registry,
      code = this.#code;
    if (!code) throw new Error("No thread");
    if (random.chance(40)) {
      control.retired.stop(worker);
      this.#code = undefined;
      this.#at = "none";
      return;
    }
    // A thread blocked in a host call gives up code too, without a turn of its loop.
    if (random.chance(3)) return code.giveUp();
    code.renew(control.generation);
    code.giveUp();
    const entry = code.entry(pc);
    if (!entry || !code.has(entry - 1)) {
      this.#wanted = pc;
      this.#at = "asked";
      return;
    }
    code.reserve(control.slots + Headroom);
    if (control.enter(worker, code.generation)) this.#at = "inside";
  }
  /** The main thread's answer; the message arrives later. */
  #serve(): void {
    const { main } = this,
      { registry, code } = main;
    if (!code.entry(this.#wanted)) main.install(this.#wanted);
    const compiled = registry.at(code.entry(this.#wanted) - 1);
    if (!compiled) throw new Error("The index leads to a slot without a module");
    this.#answer = { generation: registry.control.generation, compiled };
    this.#at = "answered";
  }
  /** Translated code: reads the index, later calls what it gave, and runs on in that. */
  #run(pc: number): void {
    const { main, worker } = this,
      code = this.#code;
    if (this.#running) main.check(worker + 1, this.#running.run, pc, this.#running.code);
    if (!this.#next) {
      const slot = (code?.entry(pc) ?? 0) - 1;
      if (slot >= 0) this.#next = { pc, slot, code: main.owners.get(slot) ?? -1 };
      return;
    }
    const { pc: target, slot, code: expected } = this.#next,
      run: unknown = code?.table.get(slot);
    this.#next = undefined;
    if (!callable(run)) throw new Error("The slot holds no function");
    if (!main.check(worker + 1, run, target, expected)) return;
    this.runs++;
    this.#running = { run, code: expected };
  }
}
