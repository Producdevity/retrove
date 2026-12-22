import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { CodeSpace } from "./code-space";
import { demandAt, DEMAND_WINDOW_BYTES } from "./code-range";
import { PageEntries } from "./foreign-pages";
import { LabelAreas } from "./label-areas";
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

function space() {
  const table = new WebAssembly.Table({ element: "anyfunc", initial: 0 }),
    view = new DataView(new ArrayBuffer(IndexBytes + PageBytes * 2)),
    labels = new LabelAreas(0, arenaRegion(PageBytes, PageBytes)),
    index = { base: 0, start: Code, end: Code + CodeSpan },
    code = new CodeSpace({
      table,
      view: () => view,
      layout: () => ({ ...layout, index }),
      foreign: IndexBytes,
      labels,
      statistics: emptyStatistics(),
      codeBudget: Budget,
      trap: () => callable,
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
  return { code, install, dangling };
}

/** Ranges as demand translation makes them, for a function too large to translate at once and for code with no listed function. */
const shapes = {
  window: (pc: number) => rangeAt(pc, [{ start: Code, end: Code + CodeSpan }]),
  unlisted: (pc: number) => rangeAt(pc, [{ start: Filler, end: Code + CodeSpan }]),
};
function rangeAt(pc: number, ranges: FunctionRange[]): FunctionRange {
  const executable = { codeStart: Code, codeEnd: Code + CodeSpan, ranges },
    demand = demandAt(pc, executable, new ProfileRecorder(undefined), new PageEntries(() => []));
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
