import { describe, expect, it } from "vite-plus/test";
import { Random } from "../translation/differential/random";
import { PageBits, PageBytes } from "../translation/layout";
import { callable, Guest, mainThread, SimulatedWorker } from "./testing/test-host";

const Workers = 3,
  Operations = 1500,
  Seeds = 60,
  /** Generous, so a slow machine does not fail it: the work is fixed by the seeds. */
  TimeoutMs = 120_000;

function session(seed: number) {
  const random = new Random(seed),
    main = mainThread(random),
    { code, frames, registry } = main,
    workers = Array.from({ length: Workers }, (_, k) => new SimulatedWorker(main, random, k));
  const somewhere = (): number =>
    random.chance(6)
      ? Guest.Foreign + random.below(Guest.ForeignPages) * PageBytes
      : Guest.Code + 2 * random.below(Guest.Span / 2);
  let reused = 0;
  const enter = (): void => {
    const pc = somewhere(),
      slot = code.entry(pc) - 1,
      run: unknown = slot < 0 ? undefined : main.table.get(slot);
    if (callable(run)) frames.push({ run, code: main.owners.get(slot) ?? -1 });
  };
  const step = (): void => {
    const roll = random.below(100),
      pc = somewhere();
    if (roll < 75) random.pick(workers).step(pc);
    else if (roll < 83) {
      const { length } = main.table;
      main.install(pc);
      if (main.table.length === length) reused++;
    } else if (roll < 87) enter();
    else if (roll < 94) frames.pop();
    else if (roll < 96) code.foreign.remove(Guest.Foreign >>> PageBits);
    else if (roll < 98 && !frames.length && !workers.some((worker) => worker.inside)) main.flush();
    else code.sweep();
    for (const frame of frames) main.check(0, frame.run, 0, frame.code);
  };
  /** Runs every worker until it gave up what it had, and ends the main thread's frames. */
  const settle = (): void => {
    frames.length = 0;
    for (let worker = 0; worker < Workers; worker++) registry.control.retired.stop(worker);
    code.sweep();
  };
  return { ...main, step, settle, reused: () => reused, workers };
}

describe("code retired while workers and the main thread still run it", () => {
  it(
    "is never entered through a slot handed out again, and keeps its labels until everyone left it",
    () => {
      let runs = 0,
        reused = 0,
        superseded = 0;
      for (let seed = 1; seed <= Seeds; seed++) {
        const run = session(seed);
        try {
          for (let k = 0; k < Operations; k++) run.step();
        } catch (error) {
          throw new Error(`Seed ${seed}`, { cause: error });
        }
        run.settle();
        const reachable = new Set([...run.entries()].map((entry) => run.registry.at(entry - 1)));
        expect(run.code.budget.live).toBe(reachable.size);
        for (const worker of run.workers) runs += worker.runs;
        reused += run.reused();
        superseded += run.statistics.supersededModules;
      }
      expect(runs).toBeGreaterThan(Seeds * 50);
      expect(reused).toBeGreaterThan(Seeds * 50);
      expect(superseded).toBeGreaterThan(Seeds * 50);
    },
    TimeoutMs,
  );
});
