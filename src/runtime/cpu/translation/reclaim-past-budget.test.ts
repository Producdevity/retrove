import { describe, expect, it, vi } from "vite-plus/test";
import { Limit, ModuleBytes, reclaimer } from "./test-reclaimer";

const All = Limit / ModuleBytes,
  Tenth = All / 10;

const iterates = (value: unknown): value is Iterator<unknown> =>
  typeof value === "object" && value !== null && "next" in value;

/** Counts what every Set hands out while `work` runs. */
function visitsOfSets(work: () => void): number {
  const iterator: unknown = Object.getPrototypeOf(new Set().values());
  if (!iterates(iterator)) throw new Error("Sets have no iterator");
  const next = vi.spyOn(iterator, "next");
  try {
    work();
    return next.mock.calls.length;
  } finally {
    next.mockRestore();
  }
}

describe("reclaim past the budget", () => {
  it("visits as many modules as it drops, though nearly all were put back lately", () => {
    const checks = 20,
      { reclaim, slots, install, armed, live } = reclaimer("once,skipRounds=2,idleMs=60000", All),
      used = [...slots];
    reclaim.check();
    expect(armed()).toHaveLength(All);
    for (const slot of used) reclaim.touch(slot + 1);
    const pastCheck = (): void => {
      install(1);
      reclaim.check();
    };
    // The first check of a round finds which modules were not put back.
    pastCheck();
    const visits = visitsOfSets(() => {
      for (let check = 0; check < checks; check++) pastCheck();
    });
    expect(visits).toBeGreaterThanOrEqual(checks);
    expect(visits).toBeLessThan(checks * 10);
    expect(live()).toEqual(used);
  });

  it("drops a module put back long ago in its turn, no longer after all others", () => {
    const { reclaim, slots, install, live } = reclaimer(
        "once,skipRounds=2,watch=0.1,idleMs=60000",
        Tenth,
      ),
      [used = -1] = slots;
    /** Starts a round of arming, and drops as much as it installs once the budget is full. */
    const round = (modules: number): void => {
      install(modules);
      reclaim.check();
    };
    reclaim.check();
    reclaim.touch(used + 1);
    round(All - Tenth);
    // The last round to leave `used` out counts it as used after what is installed by then.
    round(Tenth);
    const before = slots.slice(Tenth + 1);
    expect(live()).toEqual([used, ...before]);
    for (let left = before.length; left > Tenth; left -= Tenth) round(Tenth);
    expect(live()).toEqual([used, ...before.slice(1 - Tenth), ...slots.slice(-All + Tenth)]);
    round(Tenth);
    expect(live()).toEqual(slots.slice(-All));
  });
});
