import { expect, it } from "vite-plus/test";
import { CodeBudget } from "./code-budget";
import { CodeEventLog } from "./code-events";
import { LabelAreas } from "./label-areas";
import { arenaRegion, PageBytes } from "./layout";
import { CodeReclaimer } from "./reclaim";
import { parseReclaimTuning } from "./reclaim-tuning";
import { emptyStatistics } from "./tier-statistics";

/** A game's frames, as a reclaimer sees them, in a budget counted in modules. */
interface SimulatedLoad {
  readonly budgetModules: number;
  /** Share of the budget run every frame, and modules entered for the first time each frame. */
  readonly hotShare: number;
  readonly newPerFrame: number;
  readonly frames: number;
  /** Milliseconds per translation, per module armed and per module dropped. */
  readonly translateMs: number;
  readonly armMs: number;
  readonly dropMs: number;
  readonly tuning: string;
}
interface SimulatedResult {
  /** Modules run every frame that were dropped and translated again. */
  readonly hotRetranslated: number;
  /** Modules put back after arming, and the longest single check in milliseconds. */
  readonly restored: number;
  readonly longestCheckMs: number;
}
const FRAME_MS = 16;
const LABEL_BYTES = 64;

/** Exported functions of a module with one function that does nothing. */
const NOTHING = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, 4, 1, 2, 0,
  11,
]);
function nothing(): WebAssembly.ExportValue {
  const exported = new WebAssembly.Instance(new WebAssembly.Module(NOTHING)).exports.f;
  if (!exported) throw new Error("The module exports no function");
  return exported;
}

/** A function table that charges the clock for each slot set. */
class TimedTable extends WebAssembly.Table {
  constructor(private readonly charge: (value: unknown) => void) {
    super({ element: "anyfunc", initial: 0 });
  }
  override set(slot: number, value: unknown): void {
    this.charge(value);
    super.set(slot, value);
  }
}

/**
 * Runs `load` on a real `CodeReclaimer` with a clock that moves only by the modelled costs, so the
 * outcome does not depend on the machine.
 */
function simulateReclaim(load: SimulatedLoad): SimulatedResult {
  const clock = { ms: 0 },
    code = nothing(),
    trap = nothing(),
    budget = new CodeBudget(load.budgetModules),
    labels = new LabelAreas(0, arenaRegion(PageBytes, PageBytes)),
    statistics = emptyStatistics(),
    table = new TimedTable((value) => {
      clock.ms += value === trap ? load.armMs : value === null ? load.dropMs : 0;
    }),
    reclaimer = new CodeReclaimer({
      table,
      budget,
      labels,
      statistics,
      tuning: parseReclaimTuning(load.tuning),
      trap: () => trap,
      events: new CodeEventLog(statistics.codeEvents),
      release: () => {},
      now: () => clock.ms,
    });
  const install = (): number => {
    reclaimer.check();
    clock.ms += load.translateMs;
    const slot = table.grow(1);
    table.set(slot, code);
    budget.add(1);
    reclaimer.add({ slots: [slot], places: [], bytes: 1, labels: 0, labelBytes: LABEL_BYTES });
    return slot;
  };
  const hot = Array.from({ length: Math.round(load.budgetModules * load.hotShare) }, install);
  let hotRetranslated = 0;
  for (let frame = 0; frame < load.frames; frame++) {
    const next = clock.ms + FRAME_MS;
    hot.forEach((slot, k) => {
      if (table.get(slot) === null) {
        hot[k] = install();
        hotRetranslated++;
      } else reclaimer.touch(slot + 1);
    });
    for (let k = 0; k < load.newPerFrame; k++) install();
    clock.ms = Math.max(clock.ms, next);
  }
  return {
    hotRetranslated,
    restored: statistics.rearmedModules,
    longestCheckMs: statistics.longestReclaimMs,
  };
}

/** Costs as measured in Safari: 0.35 ms per translation, 1 us per module armed, 30 us per drop. */
const COSTS = { translateMs: 0.35, armMs: 0.001, dropMs: 0.03 } as const;
const load = (hotShare: number, newPerFrame: number, tuning: string): SimulatedLoad => ({
  budgetModules: 2000,
  hotShare,
  newPerFrame,
  frames: 600,
  ...COSTS,
  tuning,
});

it.each([
  [0.5, 40],
  [0.6, 10],
  [0.7, 10],
])(
  "spread over frames, no module run every frame is dropped with %f of the budget in use and %i new a frame",
  (share, fresh) => {
    expect(simulateReclaim(load(share, fresh, "spread")).hotRetranslated).toBe(0);
  },
);

it("dropping everything at once loses code in use in the same loads", () => {
  expect(simulateReclaim(load(0.7, 10, "once")).hotRetranslated).toBeGreaterThan(0);
});

it.each([0.8, 0.9, 0.95])(
  "past the budget, with %f of it in use, loses less code in use than dropping at once",
  (share) => {
    const spread = simulateReclaim(load(share, 10, "spread")).hotRetranslated,
      once = simulateReclaim(load(share, 10, "once")).hotRetranslated;
    expect(spread).toBeLessThan(once / 2);
  },
);
