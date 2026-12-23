import { describe, expect, it } from "vite-plus/test";
import { CodeBudget } from "./code-budget";
import { CodeReclaimer } from "./reclaim";
import { CodeEventLog } from "./code-events";
import { describeReclaimTuning, parseReclaimTuning } from "./reclaim-tuning";
import { emptyStatistics } from "./tier-statistics";

const ModuleBytes = 10,
  Limit = 1000,
  LabelBytes = 64,
  /** Milliseconds the fake clock moves on each reading, as if work took that long. */
  Tick = 0.5,
  FrameWindowMs = 16;
/** A Wasm module exporting `f`, which does nothing. */
const NOTHING = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, 4, 1, 2, 0,
  11,
]);
function nothing(): WebAssembly.ExportValue {
  const exported = new WebAssembly.Instance(new WebAssembly.Module(NOTHING)).exports.f;
  if (!exported) throw new Error("The module exports no function");
  return exported;
}
const code = nothing(),
  trap = nothing();

/** A reclaimer over `count` modules, on a clock that moves `tick` ms each time it is read. */
function reclaimer(tuningText: string, count: number, tick = Tick) {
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
const AT_ONCE = "once";
const quarter = Limit / ModuleBytes / 4;

describe("reclaim steps", () => {
  it("arms a few modules per frame, and all at once with frameMs=0", () => {
    const spread = reclaimer("frameMs=2", quarter);
    spread.reclaim.check();
    const first = spread.armed().length;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(quarter);
    spread.reclaim.check();
    expect(spread.armed()).toHaveLength(first);
    for (let frame = 0; spread.armed().length < quarter && frame < quarter; frame++) {
      spread.nextFrame();
      spread.reclaim.check();
    }
    expect(spread.armed()).toHaveLength(quarter);
    const once = reclaimer(AT_ONCE, quarter);
    once.reclaim.check();
    expect(once.armed()).toHaveLength(quarter);
  });

  it("starts dropping near the budget, a few modules per frame, and drops past the budget at once", () => {
    const near = reclaimer("frameMs=2,watch=1,dropAt=0.875,keep=0.75,idleMs=0", 90, Tick / 2);
    near.reclaim.check();
    const afterFirst = near.live().length;
    expect(afterFirst).toBeLessThan(90);
    expect(afterFirst).toBeGreaterThan(75);
    for (let frame = 0; frame < 90; frame++) {
      near.nextFrame();
      near.reclaim.check();
    }
    expect(near.live()).toHaveLength(75);
    expect(near.statistics.reclaims).toBe(1);
    const past = reclaimer("frameMs=2,dropAt=0.875,keep=0.75,idleMs=0", 120, FrameWindowMs);
    past.reclaim.check();
    expect(past.budget.exceeded).toBe(false);
  });

  it("drops the modules used least recently first, across steps", () => {
    const steps = reclaimer("frameMs=2,skipRounds=0,dropAt=0.875,keep=0.75", quarter);
    steps.reclaim.check();
    for (let frame = 0; steps.armed().length < quarter && frame < quarter; frame++) {
      steps.nextFrame();
      steps.reclaim.check();
    }
    const [used] = steps.slots;
    if (used === undefined) throw new Error("No module");
    steps.reclaim.touch(used + 1);
    steps.install(90 - quarter);
    for (let frame = 0; frame < 90; frame++) {
      steps.nextFrame();
      steps.reclaim.check();
    }
    expect(steps.live()).toHaveLength(75);
    expect(steps.live()).toContain(used);
    expect(steps.live()).not.toContain(steps.slots[1]);
  });

  it("leaves out of the next rounds a module put back in the last two", () => {
    const rounds = (text: string): number[] => {
      const { reclaim, slots, install, armed } = reclaimer(text, quarter),
        [used] = slots,
        armedIn: number[] = [];
      if (used === undefined) throw new Error("No module");
      reclaim.check();
      reclaim.touch(used + 1);
      for (let round = 2; round <= 4; round++) {
        install(quarter);
        reclaim.check();
        if (armed().includes(used)) armedIn.push(round);
        reclaim.touch(used + 1);
      }
      return armedIn;
    };
    expect(rounds("frameMs=0,skipRounds=2")).toEqual([4]);
    expect(rounds("frameMs=0,skipRounds=0")).toEqual([2, 3, 4]);
  });

  it("below the budget drops only modules left armed for idleMs, and waits that long after a scan that found too few", () => {
    const { reclaim, slots, clock, live } = reclaimer(
        "frameMs=0,skipRounds=0,dropAt=0.875,keep=0.75,idleMs=1000",
        90,
      ),
      used = slots.slice(0, 30);
    reclaim.check();
    expect(live()).toHaveLength(90);
    for (const slot of used) reclaim.touch(slot + 1);
    clock.ms += 500;
    reclaim.check();
    expect(live()).toHaveLength(90);
    clock.ms += 1000;
    reclaim.check();
    expect(live()).toHaveLength(75);
    expect(live()).toEqual(expect.arrayContaining(used));
  });

  it("ends a round of arming that a flush cut short, so later restores are not credited to it", () => {
    const { reclaim, statistics, slots, install, armed, clock, nextFrame } = reclaimer(
      "frameMs=2",
      quarter,
    );
    reclaim.check();
    expect(armed().length).toBeLessThan(quarter);
    reclaim.clear();
    install(quarter);
    const fresh = slots.slice(quarter);
    for (let frame = 0; !fresh.some((slot) => armed().includes(slot)) && frame < quarter; frame++) {
      nextFrame();
      reclaim.check();
    }
    const [restored] = fresh.filter((slot) => armed().includes(slot));
    if (restored === undefined) throw new Error("Nothing was armed again");
    clock.ms += 1000;
    reclaim.touch(restored + 1);
    expect(statistics.codeEvents.map((event) => [event.kind, event.restored])).toEqual([
      ["arm", 0],
      ["arm", 1],
    ]);
  });

  it("past the budget drops code never put back before code put back lately, armed or not", () => {
    const { reclaim, slots, install, live } = reclaimer(
        "frameMs=0,skipRounds=0,watch=0.1,dropAt=0.95,keep=0.75,idleMs=1000",
        Limit / ModuleBytes / 10,
      ),
      used = [...slots];
    reclaim.check();
    for (const slot of used) reclaim.touch(slot + 1);
    install(Limit / ModuleBytes - used.length - 1);
    reclaim.check();
    install(2);
    reclaim.check();
    expect(live()).toEqual(expect.arrayContaining(used));
    expect(live().length).toBeLessThanOrEqual((Limit * 0.95) / ModuleBytes);
  });

  it("past the budget, does not scan every module for idle ones again before idleMs", () => {
    const all = Limit / ModuleBytes,
      { reclaim, install, armed, clock, nextFrame } = reclaimer(
        "frameMs=2,skipRounds=0,watch=0.1,dropAt=0.95,keep=0.75,idleMs=60000",
        all,
      );
    for (let frame = 0; armed().length < all && frame < all; frame++) {
      reclaim.check();
      nextFrame();
    }
    expect(armed()).toHaveLength(all);
    install(1);
    const started = clock.ms;
    reclaim.check();
    expect(clock.ms - started).toBeLessThan(FrameWindowMs);
  });

  it("logs drops past the budget in checks one after another as one event", () => {
    const { reclaim, install, statistics, nextFrame } = reclaimer(
      "once,idleMs=60000",
      Limit / ModuleBytes,
    );
    const drops = () => statistics.codeEvents.filter(({ kind }) => kind === "drop");
    const pastChecks = (count: number): void => {
      for (let check = 0; check < count; check++) {
        install(1);
        reclaim.check();
        nextFrame();
      }
    };
    // The first check also scans for idle modules, as an event of its own.
    pastChecks(2);
    const events = drops().length,
      { reclaims } = statistics;
    pastChecks(3);
    expect(drops()).toHaveLength(events);
    expect(drops().at(-1)?.steps).toBe(4);
    expect(statistics.reclaims).toBe(reclaims);
    reclaim.check();
    pastChecks(1);
    expect(drops()).toHaveLength(events + 1);
  });

  it("credits nothing put back long after a drop past the budget to it, though no check came since", () => {
    const { reclaim, install, statistics, clock, slots } = reclaimer("once,idleMs=60000", 100, 0);
    // The first check past the budget also scans for idle modules, as an event of its own.
    for (let check = 0; check < 2; check++) {
      install(1);
      reclaim.check();
    }
    const restored = () =>
      statistics.codeEvents.filter(({ kind }) => kind === "drop").map((event) => event.restored);
    const [first = 0, second = 0] = slots.slice(-2);
    reclaim.touch(first);
    clock.ms += 400;
    expect(restored()).toEqual([1, 1]);
    clock.ms += 10_000;
    reclaim.touch(second);
    expect(statistics.rearmedModules).toBe(2);
    expect(restored()).toEqual([1, 1]);
  });
  it("logs a round of arming spread over frames as one event of several steps", () => {
    const { reclaim, statistics, armed, nextFrame } = reclaimer("frameMs=2", quarter);
    for (let frame = 0; armed().length < quarter && frame < quarter; frame++) {
      reclaim.check();
      nextFrame();
    }
    expect(statistics.codeEvents).toHaveLength(1);
    expect(statistics.codeEvents[0]).toMatchObject({ kind: "arm", slots: quarter });
    expect(statistics.codeEvents[0]?.steps).toBeGreaterThan(1);
    expect(statistics.reclaimTuning).toBe(describeReclaimTuning(parseReclaimTuning("frameMs=2")));
  });
});

describe("reclaim tuning", () => {
  it("spreads by default, does each step at once with `once`, and reports what it ignored", () => {
    expect(parseReclaimTuning(null)).toMatchObject({
      frameMs: 2,
      skipRounds: 2,
      dropAt: 0.95,
      keep: 0.75,
      idleMs: 1000,
      ignored: [],
    });
    expect(parseReclaimTuning("once")).toMatchObject({
      frameMs: 0,
      skipRounds: 0,
      dropAt: 1,
      idleMs: 0,
    });
    const tuning = parseReclaimTuning(
      "once, frameMs=4, skipRounds=1.5, speed=3, keep=, frameMs=2=3",
    );
    expect(tuning).toMatchObject({ frameMs: 4, skipRounds: 0, dropAt: 1 });
    expect(tuning.ignored).toEqual(["skipRounds=1.5", "speed=3", "keep=", "frameMs=2=3"]);
    expect(parseReclaimTuning("dropAt=0.5")).toMatchObject({
      dropAt: 0.5,
      ignored: ["keep=0.75"],
    });
    expect(describeReclaimTuning(parseReclaimTuning("once,watch=0.5"))).toBe(
      "frameMs=0,skipRounds=0,watch=0.5,dropAt=1,keep=0.75,idleMs=0",
    );
  });
});
