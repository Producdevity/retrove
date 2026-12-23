import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { CodeSpace } from "./code-space";
import type { CodeStoreParts } from "./code-store";
import { CodeWindows } from "./code-windows";
import { demandAt, DEMAND_WINDOW_BYTES } from "./code-range";
import { PageEntries } from "./foreign-pages";
import { LabelAreas } from "./label-areas";
import { ONCE_RECLAIM_TUNING } from "./reclaim-tuning";
import { arenaRegion, PageBytes } from "./layout";
import { emptyStatistics } from "./tier-statistics";
import { layout } from "./test-machine";
import { ProfileRecorder } from "./translation-profile";
import type { FunctionRange } from "./translation-types";

const Code = 0x10000,
  CodeSpan = 0x8000,
  IndexBytes = 2 * CodeSpan,
  Unit = 100,
  LabelBytes = 64,
  /** Bytes of the module dropped first: dropping it alone brings the code under three quarters. */
  FirstBytes = 2 * Unit,
  Budget = 4 * Unit,
  Filler = Code + CodeSpan - PageBytes,
  FillerBytes = 0x100;
/** A Wasm module exporting `f`, which does nothing: a callable table entry. */
const NOTHING = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, 4, 1, 2, 0,
  11,
]);
function nothing(): WebAssembly.ExportValue {
  const exported = new WebAssembly.Instance(new WebAssembly.Module(NOTHING)).exports.f;
  if (!exported) throw new Error("The module exports no function");
  return exported;
}
const callable = nothing();

/** A clock that moves `tick` ms each time it is read, as if each step took that long. */
function clock(tick = 0) {
  const time = { ms: 0 };
  return { time, now: () => (time.ms += tick) };
}
function space(now = clock().now, modules?: CodeStoreParts["modules"]) {
  const table = new WebAssembly.Table({ element: "anyfunc", initial: 0 }),
    view = new DataView(new ArrayBuffer(IndexBytes + PageBytes * 2)),
    labels = new LabelAreas(0, arenaRegion(PageBytes, PageBytes)),
    statistics = emptyStatistics(),
    index = { base: 0, start: Code, end: Code + CodeSpan },
    code = new CodeSpace({
      table,
      view: () => view,
      layout: () => ({ ...layout, index }),
      foreign: IndexBytes,
      labels,
      statistics,
      codeBudget: Budget,
      reclaim: { trap: () => callable, tuning: ONCE_RECLAIM_TUNING },
      now,
      modules,
    });
  /** Installs one function, as a module of `bytes`, at `range`. */
  const install = (range: FunctionRange, bytes = Unit): void => {
    const slot = table.grow(1),
      block = labels.allocate(LabelBytes) ?? 0;
    table.set(slot, callable);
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
    code.reclaim();
  };
  /** Halfwords that lead to an emptied table slot. */
  const dangling = (): number[] => {
    const found: number[] = [];
    for (let pc = Code; pc < Code + CodeSpan; pc += 2) {
      const entry = code.entry(pc);
      if (entry && table.get(entry - 1) === null) found.push(pc);
    }
    return found;
  };
  return { code, table, statistics, install, dangling };
}

/** Ranges as demand translation makes them, for a function too large to translate at once and for code with no listed function. */
const shapes = {
  window: (pc: number) => rangeAt(pc, [{ start: Code, end: Code + CodeSpan }]),
  unlisted: (pc: number) => rangeAt(pc, [{ start: Filler, end: Code + CodeSpan }]),
};
function rangeAt(pc: number, ranges: FunctionRange[]): FunctionRange {
  const executable = { codeStart: Code, codeEnd: Code + CodeSpan, ranges },
    profile = new ProfileRecorder(undefined),
    demand = demandAt(pc, executable, profile, new PageEntries(() => []), new CodeWindows(() => 0));
  if (!demand?.range) throw new Error(`No range at ${pc}`);
  return demand.range;
}
/** Code apart from the ranges under test, installed to pass the budget. */
const filler = (k: number): FunctionRange => ({
  start: Filler + k * FillerBytes,
  end: Filler + (k + 1) * FillerBytes,
});
const Step = { window: DEMAND_WINDOW_BYTES / 4, unlisted: PageBytes / 4 } as const;

describe("dropping overlapping code", () => {
  for (const shape of ["window", "unlisted"] as const) {
    const at = shapes[shape],
      step = Step[shape];
    it(`${shape}: a range installed below the start of a dropped one leaves no entry to an empty slot`, () => {
      const { install, dangling } = space(),
        dropped = at(Code + 2 * step);
      install(dropped, FirstBytes);
      install(at(Code + step));
      expect(at(Code + step).end).toBeGreaterThan(dropped.start);
      install(filler(0));
      install(filler(1));
      expect(dangling()).toEqual([]);
    });
    it(`${shape}: a range starting inside a dropped one leaves no entry to an empty slot`, () => {
      const { install, dangling } = space();
      install(at(Code + step), FirstBytes);
      install(at(Code + 2 * step));
      install(filler(0));
      install(filler(1));
      expect(dangling()).toEqual([]);
      install(filler(2), FirstBytes);
      expect(dangling()).toEqual([]);
    });
  }
  it("a flush clears the rest of a range that a shorter one with the same start replaced", () => {
    const { code, install, dangling } = space(),
      long = filler(0);
    install(long);
    install({ start: long.start, end: long.start + FillerBytes / 2 });
    code.clear();
    expect(dangling()).toEqual([]);
  });
});

describe("a worker too far behind to be told of dropped code", () => {
  it("keeps every module as it was until the worker caught up", () => {
    const worker = { room: false, retired: 0 },
      { code, table, statistics, install, dangling } = space(undefined, {
        mayRetire: () => worker.room,
        retire: ({ length }) => (worker.retired += length),
        released: () => false,
      }),
      ranges = [0, 1, 2, 3, 4, 5].map(filler),
      held = () => ranges.filter(({ start }) => code.entry(start));
    for (const range of ranges) install(range);
    expect(held()).toEqual(ranges);
    expect(code.budget.live).toBe(ranges.length * Unit);
    expect(statistics).toMatchObject({ reclaimedModules: 0, supersededModules: 0 });
    const drops = statistics.codeEvents.filter(({ kind }) => kind === "drop");
    expect(drops.filter(({ slots }) => slots)).toEqual([]);
    // Replaced code no entry leads to stays as well: the worker may still run it.
    install(filler(0));
    for (let slot = 0; slot < table.length; slot++) expect(table.get(slot)).not.toBeNull();
    worker.room = true;
    code.reclaim();
    expect(worker.retired).toBeGreaterThan(1);
    expect(statistics.reclaimedModules + statistics.supersededModules).toBe(worker.retired);
    expect(code.budget.live).toBeLessThanOrEqual(Budget);
    expect(held().length).toBe(code.budget.live / Unit);
    expect(dangling()).toEqual([]);
  });
});

describe("tracking code", () => {
  it("keeps no reference to a module's translation", async () => {
    setFlagsFromString("--expose-gc");
    const collect: unknown = runInNewContext("gc");
    if (typeof collect !== "function") throw new Error("gc is not exposed");
    const { code } = space(),
      held = trackOnce(code);
    await new Promise((resolve) => setTimeout(resolve, 0));
    Reflect.apply(collect, undefined, []);
    expect(held.deref()).toBeUndefined();
  });
});
/** Tracks a module whose translation only the module refers to. */
function trackOnce(code: CodeSpace): WeakRef<object> {
  const translation = { functions: [], wasm: new Uint8Array(PageBytes) };
  code.track({ translation, slots: [], bytes: Unit, labels: 0, labelBytes: LabelBytes }, []);
  return new WeakRef(translation);
}

describe("code events", () => {
  it("logs arming, dropping and flushing, with what was put back and translated again after each", () => {
    const { time, now } = clock(1),
      { code, table, statistics, install } = space(now),
      used = filler(0);
    install(used);
    code.touch(code.entry(used.start));
    for (let k = 1; k <= 4; k++) install(filler(k));
    time.ms = 10_000;
    code.clear();
    code.placeFunction(used, table.grow(1), 7);
    time.ms += 1000;
    code.placeFunction(filler(1), table.grow(1), 5);
    const events = statistics.codeEvents;
    expect(events.map((event) => event.kind)).toEqual([
      "arm",
      "arm",
      "arm",
      "arm",
      "arm",
      "drop",
      "flush",
    ]);
    expect(events[0]).toMatchObject({ steps: 1, slots: 1, restored: 1 });
    expect(events[0]?.restoreMs).toBeGreaterThan(0);
    expect(events[5]).toMatchObject({ slots: 2, restored: 0 });
    expect(events[6]).toMatchObject({ slots: 3, refetched: 1, refetchMs: 7 });
    expect(events[6]?.atMs).toBeGreaterThan(10_000);
    expect(events[6]?.atMs).toBeLessThan(10_000 + 1000);
  });
});
