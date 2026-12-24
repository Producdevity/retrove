import { CodeBudget } from "./code-budget";
import { CodeEventLog } from "./code-events";
import { CodeReclaimer } from "./reclaim";
import { parseReclaimTuning } from "./reclaim-tuning";
import { emptyStatistics } from "./tier-statistics";

export const ModuleBytes = 10,
  Limit = 1000,
  /** Milliseconds the fake clock moves on each reading, as if work took that long. */
  Tick = 0.5,
  FrameWindowMs = 16;
const LabelBytes = 64;
/** A Wasm module exporting `f`, which does nothing. */
const NOTHING = Uint8Array.from(atob("AGFzbQEAAAABBAFgAAADAgEABwUBAWYAAAoEAQIACw=="), (byte) =>
  byte.charCodeAt(0),
);
function nothing(): WebAssembly.ExportValue {
  const exported = new WebAssembly.Instance(new WebAssembly.Module(NOTHING)).exports.f;
  if (!exported) throw new Error("The module exports no function");
  return exported;
}
const code = nothing(),
  trap = nothing();

/** A reclaimer over `count` modules, on a clock that moves `tick` ms each time it is read. */
export function reclaimer(tuningText: string, count: number, tick = Tick) {
  const table = new WebAssembly.Table({ element: "anyfunc", initial: 0 }),
    budget = new CodeBudget(Limit),
    statistics = emptyStatistics(),
    clock = { ms: 0 },
    reclaim = new CodeReclaimer({
      table,
      budget,
      statistics,
      tuning: parseReclaimTuning(tuningText),
      trap: () => trap,
      events: new CodeEventLog(statistics.codeEvents),
      drop: (dropped) => {
        for (const slot of dropped.slots) table.set(slot, null);
        budget.remove(dropped.bytes);
        reclaim.forget(dropped);
        return true;
      },
      now: () => (clock.ms += tick),
    });
  const slots: number[] = [];
  const install = (more: number): void => {
    for (let k = 0; k < more; k++) {
      const slot = table.grow(1);
      table.set(slot, code);
      budget.add(ModuleBytes);
      reclaim.add({
        slots: [slot],
        places: [],
        bytes: ModuleBytes,
        labels: 0,
        labelBytes: LabelBytes,
      });
      slots.push(slot);
    }
  };
  install(count);
  const armed = (): number[] => slots.filter((slot) => table.get(slot) === trap);
  const live = (): number[] => slots.filter((slot) => table.get(slot) !== null);
  const nextFrame = (): void => {
    clock.ms += FrameWindowMs;
  };
  return { reclaim, statistics, budget, clock, slots, install, armed, live, nextFrame };
}
