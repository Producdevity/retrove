import { describe, expect, it } from "vite-plus/test";
import { CodeSpace } from "./code-space";
import { DEMAND_WINDOW_BYTES } from "./code-range";
import { CodeWindows } from "./code-windows";
import { LabelAreas } from "./label-areas";
import { arenaRegion, PageBytes } from "./layout";
import { parseReclaimTuning } from "./reclaim-tuning";
import { layout } from "./test-machine";
import { emptyStatistics } from "./tier-statistics";
import type { FunctionRange } from "./translation-types";

const Code = 0x10000,
  CodeSpan = 0x4000,
  IndexBytes = 2 * CodeSpan,
  Unit = 100,
  LabelBytes = 64,
  MaxRangeBytes = 0x800,
  /** A Thumb function longer than a page, translated in windows, with ARM code inside. */
  Large = { start: Code | 1, end: Code + PageBytes + PageBytes / 2 },
  WORD_BYTES = 4,
  Operations = 400,
  CheckEvery = 8,
  Seeds = 40,
  /** Generous, so a slow machine does not fail it: the work is fixed by the seeds. */
  TimeoutMs = 120_000;
const TUNINGS = ["once", "spread", "spread,idleMs=0", "frameMs=0.5,watch=0.1,dropAt=0.6,keep=0.3"];
const BUDGET_UNITS = [2, 3, 5, 12],
  WORKER_BUDGET_UNITS = 3;

/** A Wasm module exporting `f`, which does nothing: a callable table entry. */
const NOTHING = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, 4, 1, 2, 0,
  11,
]);
const compiled = new WebAssembly.Module(NOTHING);
/** A function no other table entry holds. */
function nothing(): WebAssembly.ExportValue {
  const exported = new WebAssembly.Instance(compiled).exports.f;
  if (!exported) throw new Error("The module exports no function");
  return exported;
}
const trap = nothing(),
  functions = Array.from({ length: Operations }, nothing);

/** Numbers from a seed, so a failure can be run again. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (n: number): number => Math.floor(next() * n);
  return { below, pick: <T>(items: readonly T[]): T | undefined => items[below(items.length)] };
}

/** A code space under a random mix of installs, entries, flushes, writes and time passing. */
function session(seed: number, tuning: string, budgetUnits: number, workers: boolean) {
  const time = { ms: 0 },
    /** A worker that takes notice of retired slots now and then, and has no room for more at times. */
    worker = { room: true, retired: 0, seen: 0 },
    /** Slots the worker may still run, each with its ticket. */
    leaving = new Map<number, number>(),
    /** Table slots of translated frames on the stack, whose code must stay as it is. */
    frames: { readonly slot: number; readonly held: unknown }[] = [],
    table = new WebAssembly.Table({ element: "anyfunc", initial: 0 }),
    view = new DataView(new ArrayBuffer(IndexBytes + PageBytes * 2)),
    labels = new LabelAreas(0, arenaRegion(PageBytes, PageBytes)),
    code = new CodeSpace({
      table,
      view: () => view,
      layout: () => ({ ...layout, index: { base: 0, start: Code, end: Code + CodeSpan } }),
      foreign: IndexBytes,
      labels,
      statistics: emptyStatistics(),
      codeBudget: budgetUnits * Unit,
      reclaim: { trap: () => trap, tuning: parseReclaimTuning(tuning) },
      codeOnStack: () => frames.length > 0,
      modules: workers
        ? {
            mayRetire: () => worker.room,
            retire: (slots) => {
              worker.retired += slots.length;
              for (const slot of slots) leaving.set(slot, worker.retired);
              return worker.retired;
            },
            released: (ticket) => worker.seen >= ticket,
          }
        : undefined,
      dropped: (slots) => windows.dropped(slots),
      now: () => time.ms,
    }),
    /** What was installed in each slot last. */
    owners = new Map<number, unknown>(),
    ranges = new Map<number, FunctionRange>(),
    windows = new CodeWindows((pc) => code.entry(pc)),
    { below, pick } = random(seed);
  let installs = 0;
  /** Installs `range`, as a window when `window`: then only up to the next live window. */
  const install = (whole: FunctionRange, window = false): void => {
    const [slot = -1] = code.slots.take(1),
      own = functions[installs++],
      block = labels.allocate(LabelBytes) ?? 0,
      range = window ? windows.record(whole, [whole.start], slot + 1, undefined) : whole;
    if ((leaving.get(slot) ?? 0) > worker.seen) throw new Error(`Slot ${slot} is still in use`);
    table.set(slot, own);
    owners.set(slot, own);
    const bytes = Unit / 2 + below(Unit);
    ranges.set(slot, range);
    code.budget.add(bytes);
    code.placeFunction(range, slot);
    code.track(
      {
        translation: { functions: [] },
        slots: [slot],
        bytes,
        labels: block,
        labelBytes: LabelBytes,
      },
      [{ slot, range }],
    );
  };
  const someRange = (): FunctionRange => {
    const start = Code + 2 * below(CodeSpan / 2 - 1),
      end = Math.min(Code + CodeSpan, start + 2 + 2 * below(MaxRangeBytes / 2));
    return { start: start | below(2), end };
  };
  /** A new length for a range already installed, as translating a function again can give. */
  const sameStart = (): FunctionRange => {
    const old = pick([...ranges.values()]) ?? someRange(),
      end = Math.min(Code + CodeSpan, (old.start & ~1) + 2 + 2 * below(MaxRangeBytes / 2));
    return { start: old.start, end };
  };
  /** A window into `Large` from `start`, or from where one already starts, to translate it again. */
  const windowAt = (
    start = Large.start + 2 * below((Large.end - Large.start) / 2),
  ): FunctionRange => ({
    start: start | 1,
    end: Math.min(Large.end, (start & ~1) + DEMAND_WINDOW_BYTES / 4 + 2 * below(MaxRangeBytes)),
  });
  const windowStarts = (): number[] =>
    [...ranges.values()]
      .map(({ start }) => start)
      .filter((start) => start & 1 && start >= Large.start && start < Large.end);
  const armInLarge = (): FunctionRange => {
    const start = (Large.start & ~1) + WORD_BYTES * below((Large.end - Large.start) / WORD_BYTES);
    return { start, end: Math.min(Large.end, start + WORD_BYTES * (1 + below(MaxRangeBytes / 4))) };
  };
  const enter = (): void => {
    const entry = code.entry(Code + 2 * below(CodeSpan / 2));
    if (entry) code.touch(entry);
    if (entry && below(4) === 0) frames.push({ slot: entry - 1, held: table.get(entry - 1) });
  };
  const step = (): void => {
    const roll = below(100);
    if (below(5) === 0) frames.pop();
    if (workers && below(20) === 0) worker.room = !worker.room;
    if (worker.room && below(10) === 0) worker.seen = worker.retired;
    if (roll < 20) install(someRange());
    else if (roll < 30) install(sameStart());
    // The same range object again, as `functionAt` gives a listed function each time.
    else if (roll < 35) install(pick([...ranges.values()]) ?? someRange());
    else if (roll < 43) install(windowAt(), true);
    else if (roll < 48) install(windowAt(pick(windowStarts())), true);
    else if (roll < 52) install(armInLarge());
    else if (roll < 80) enter();
    else if (roll < 92) time.ms += below(400);
    else if (roll < 94) {
      if (frames.length) return;
      code.clear();
      leaving.clear();
      windows.dropped();
    } else {
      const range = pick([...ranges.values()]);
      if (range && code.translated.delete(range.start)) code.index.set(range, 0);
      if (range) windows.forget(range.start & ~1, range.end);
    }
    if (frames.length) code.sweep();
    else code.reclaim();
  };
  /** Entries that lead to an emptied slot, or to a module whose range does not hold them. */
  const wrong = (): string[] => {
    const found: string[] = [];
    for (let pc = Code; pc < Code + CodeSpan; pc += 2) {
      const entry = code.entry(pc),
        range = entry ? ranges.get(entry - 1) : undefined;
      if (!entry) continue;
      const held: unknown = table.get(entry - 1);
      if (held === null) found.push(`${pc.toString(16)} -> emptied ${entry - 1}`);
      else if (held !== trap && held !== owners.get(entry - 1))
        found.push(`${pc.toString(16)} -> replaced ${entry - 1}`);
      else if (!range || pc < (range.start & ~1) || pc >= range.end)
        found.push(`${pc.toString(16)} -> ${entry - 1} outside its range`);
    }
    for (const { slot, held } of frames)
      if (table.get(slot) !== held) found.push(`the running code in ${slot} was dropped`);
    return found;
  };
  /** Modules in the table that no entry leads to, once no frame is left. */
  const leaked = (): number => {
    frames.length = 0;
    worker.room = true;
    code.sweep();
    const reached = new Set<number>();
    for (let pc = Code; pc < Code + CodeSpan; pc += 2) reached.add(code.entry(pc) - 1);
    return Array.from({ length: table.length }, (_, slot) => slot).filter(
      (slot) => table.get(slot) !== null && !reached.has(slot),
    ).length;
  };
  return { step, wrong, leaked, reused: () => installs - table.length };
}

describe("a code space under random use", () => {
  for (const tuning of TUNINGS)
    for (const [budgetUnits, workers] of [
      ...BUDGET_UNITS.map((units) => [units, false] as const),
      [WORKER_BUDGET_UNITS, true] as const,
    ])
      it(
        `leaves no entry to an emptied slot or a foreign range: ${tuning}, ${budgetUnits} units${workers ? ", with a slow worker" : ""}`,
        () => {
          for (let seed = 1; seed <= Seeds; seed++) {
            const { step, wrong, leaked, reused } = session(seed, tuning, budgetUnits, workers);
            for (let k = 1; k <= Operations; k++) {
              step();
              if (k % CheckEvery) continue;
              const found = wrong();
              if (found.length) expect({ seed, operation: k, found: found.slice(0, 4) }).toBeNull();
            }
            expect(leaked()).toBe(0);
            expect(reused()).toBeGreaterThan(Operations / 10);
          }
        },
        TimeoutMs,
      );
});
