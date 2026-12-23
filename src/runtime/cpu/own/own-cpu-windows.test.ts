import { afterEach, expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { PROFILE_VERSION } from "../translation/translation-profile";
import { OwnCpu, type OwnCpuOptions } from "./own-cpu";
import { PATIENCE } from "../translation/code-windows";
import {
  Code,
  Header,
  image,
  large,
  lostInLoops,
  manyWindows,
  shortenedWindow,
  thumbWords,
  wideBranch,
} from "./test-host";

const Return = 0x10_0000;

afterEach(() => {
  vi.unstubAllGlobals();
});
/** Past the code budget, flushes instead of reclaiming, as `retrove.codeReclaim=off` does. */
function flushing(): void {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === "retrove.codeReclaim" ? "off" : null),
  });
}

function machine(halves: readonly number[], options?: OwnCpuOptions): OwnCpu {
  const words = thumbWords(halves),
    cpu = new OwnCpu(ExecutionBudget.Blocks, options);
  cpu.map(Header, Math.ceil((4 * words.length) / 0x1000 + 1) * 0x1000);
  cpu.map(Return, 0x1000);
  cpu.write(Header, image(words));
  return cpu;
}
/** Runs the code at 0x2000 with r3 = `turns`. */
function loop(cpu: OwnCpu, turns: number): void {
  [0, 7, 7, turns].forEach((value, register) => cpu.setReg(register, value));
  cpu.setReg(14, Return);
  expect(cpu.run(Code | 1, { until: Return, count: 0x7fff_ffff }).reason).toBe("until");
}
function run(halves: readonly number[], turns: number) {
  const cpu = machine(halves),
    entered = vi.spyOn(cpu.tier, "enter");
  try {
    loop(cpu, turns);
    return {
      moved: [cpu.getReg(1), cpu.getReg(2)],
      translated: cpu.translation.wasmBytes,
      // A jump between windows nests a call, so deep loops also return from time to time.
      left: entered.mock.calls.length - cpu.translation.stackUnwinds,
    };
  } finally {
    cpu.close();
  }
}

test.each(lostInLoops)("a loop recovers %s once", (_, halves, r1, r2) => {
  const few = run(halves, 3);
  expect(few.moved).toEqual([r1, r2]);
  // Neither translations nor exits from translated code grow with the turns.
  expect(run(halves, 1000)).toEqual(few);
});

test("a loop in a large function that an earlier launch translated whole runs on", async () => {
  const [, halves = []] = lostInLoops[2] ?? [],
    start = Code | 1,
    cpu = machine(halves, {
      profile: { version: PROFILE_VERSION, functions: [start], entries: [] },
    });
  try {
    cpu.tier.note(start);
    while (!cpu.translation.batches) await new Promise((resolve) => setTimeout(resolve, 1));
    loop(cpu, 1000);
    expect(cpu.getReg(1)).toBe(0x1234);
    // The function as a whole translates again in the background; meanwhile only its start and the lost code do here.
    const translated = cpu.translation.wasmBytes;
    loop(cpu, 1000);
    expect(cpu.translation.wasmBytes).toBe(translated);
  } finally {
    cpu.close();
  }
});

const Count = 60;
const Lost = 8;
/** Enters block `block` of `manyWindows` and returns r1, which is 7 unless the moves ran. */
function enter(cpu: OwnCpu, block: number, r0: number): number {
  cpu.setReg(0, r0);
  cpu.setReg(1, 7);
  cpu.setReg(14, Return);
  cpu.run((Code + 8 * block) | 1, { until: Return });
  return cpu.getReg(1);
}
/** Counts the windows a CPU translates, and the most for one request. */
function countWindows({ tier }: OwnCpu) {
  const windows = vi.spyOn(tier.windows, "record"),
    translate = tier.translateNow.bind(tier),
    counts = { most: 0, total: () => windows.mock.calls.length };
  vi.spyOn(tier, "translateNow").mockImplementation((...request) => {
    const before = counts.total(),
      done = translate(...request);
    counts.most = Math.max(counts.most, counts.total() - before);
    return done;
  });
  return counts;
}

test.each([
  ["ascending", (k: number) => k],
  ["descending", (k: number) => Count - 1 - k],
])("many windows that lost the same code recover one at a time (%s)", (_, block) => {
  const cpu = machine(manyWindows(Count, Lost)),
    windows = countWindows(cpu),
    blocks = Array.from({ length: Count }, (_, k) => block(k));
  try {
    for (const k of blocks) expect(enter(cpu, k, 1)).toBe(7);
    expect(windows.total()).toBe(Count);
    for (const k of blocks) expect(enter(cpu, k, 0)).toBe(Lost - 1);
    expect(windows.most).toBe(1);
    expect(windows.total()).toBeLessThanOrEqual(Count + Lost);
    // Windows keep their own entries, so nothing translates again.
    const settled = windows.total();
    for (const r0 of [1, 0]) for (const k of blocks) enter(cpu, k, r0);
    expect(windows.total()).toBe(settled);
  } finally {
    cpu.close();
  }
});

test("a window that keeps leaving where another one goes on translates again once", () => {
  const cpu = machine(manyWindows(2, Lost)),
    windows = countWindows(cpu),
    entered = vi.spyOn(cpu.tier, "enter");
  try {
    // The second window is closer to the shared code, so execution that leaves the first arrives there.
    for (const block of [0, 1]) enter(cpu, block, 1);
    for (const block of [1, 0]) enter(cpu, block, 0);
    const before = windows.total();
    for (let k = 0; k < PATIENCE; k++) enter(cpu, 0, 0);
    expect(windows.total()).toBe(before + 1);
    entered.mockClear();
    expect(enter(cpu, 0, 0)).toBe(Lost - 1);
    expect(entered).toHaveBeenCalledTimes(1);
  } finally {
    cpu.close();
  }
});

test.each([
  ["flushing", true],
  ["reclaiming", false],
])("recovering a window over the code budget drops the older code first, %s", (_, flush) => {
  if (flush) flushing();
  const cpu = machine(manyWindows(1, Lost), { codeBudget: 1 }),
    windows = countWindows(cpu);
  try {
    expect(enter(cpu, 0, 1)).toBe(7);
    expect(enter(cpu, 0, 0)).toBe(Lost - 1);
    expect(windows.total()).toBeGreaterThan(1);
    const { flushes, reclaimedModules } = cpu.translation;
    expect(flush ? flushes : reclaimedModules).toBe(windows.total() - 1);
    expect(flush ? reclaimedModules : flushes).toBe(0);
  } finally {
    cpu.close();
  }
});

test("an instruction that overlaps others known to run does not stop the code", () => {
  // Entered with r0 = 1, the second half of the b.w at 0x2008 is not the IT instruction it is with r0 = 0.
  const halves = large(
    [0x2801, 0xd000, 0xe001, 0xbf08, 0xf000, 0xbf08, 0x3101, 0x2901, 0xd0fc, 0x4770],
    true,
  );
  halves[(0x2e1c - Code) / 2] = 0x4770;
  const cpu = machine(halves),
    translate = vi.spyOn(cpu.tier, "translateNow"),
    { windows } = cpu.tier,
    runs = windows.runs.bind(windows);
  // Fails instead of hanging when no turn of the CPU's loop makes progress.
  vi.spyOn(windows, "runs").mockImplementation((pc) => {
    if (translate.mock.calls.length > 100) throw new Error("No progress");
    return runs(pc);
  });
  try {
    for (const r0 of [0, 1, 0]) expect(enter(cpu, 0, r0)).toBe(7);
  } finally {
    cpu.close();
  }
});

test.each([
  ["a flush drops", true],
  ["reclaiming drops", false],
])("%s all of a window that translated again up to code of its own", (_, flush) => {
  if (flush) flushing();
  const { halves, calls } = shortenedWindow();
  /** Runs `calls` and returns the bytes translated by the time the window is shortened. */
  const run = (codeBudget?: number) => {
    const cpu = machine(halves, { codeBudget });
    try {
      const translated = calls.map(({ pc, r0, r1 }) => {
        cpu.setReg(0, r0);
        cpu.setReg(1, 7);
        cpu.setReg(14, Return);
        expect(cpu.run(pc, { until: Return }).reason).toBe("until");
        expect(cpu.getReg(1)).toBe(r1);
        return cpu.translation.wasmBytes;
      });
      const { flushes, reclaimedModules } = cpu.translation;
      return {
        bytes: translated[2] ?? 0,
        dropped: flush ? flushes : Math.min(1, reclaimedModules),
      };
    } finally {
      cpu.close();
    }
  };
  const { bytes, dropped } = run();
  expect(dropped).toBe(0);
  expect(run(bytes - 1).dropped).toBe(1);
});

test("a loop that returns behind a shortened window does not leave on every turn", () => {
  const halves = large([], true),
    slot = (address: number) => (address - Code) / 2,
    put = (address: number, code: readonly number[]) =>
      halves.splice(slot(address), code.length, ...code);
  // Returns with r0 = 2. With r0 = 0 it loops through 0x6100 and 0x4a00, and data branches into the move to r1.
  put(Code, [0x2801, 0xd009, 0x2802, 0xd100, 0x4770, 0xf240, 0x1134, 0x3b01, 0xd100, 0x4770]);
  put(Code + 20, wideBranch(10, slot(0x6100)));
  put(Code + 24, [0xf0ff, 0xf816, 0xd0f6, ...wideBranch(15, slot(0x4a00))]);
  put(0x3000, [0xff1e, 0xe12f]);
  put(0x4a00, wideBranch(slot(0x4a00), 0));
  put(0x6100, wideBranch(slot(0x6100), slot(0x4a00)));
  const cpu = machine(halves),
    entered = vi.spyOn(cpu.tier, "enter");
  try {
    for (const [pc, r0, r1] of [
      [Code | 1, 2, 7],
      [0x3000, 0, 7],
      [Code | 1, 0, 0x134],
    ] as const) {
      [r0, 7, 7, 1000].forEach((value, register) => cpu.setReg(register, value));
      cpu.setReg(14, Return);
      expect(cpu.run(pc, { until: Return, count: 0x7fff_ffff }).reason).toBe("until");
      expect(cpu.getReg(1)).toBe(r1);
    }
    expect(entered.mock.calls.length - cpu.translation.stackUnwinds).toBeLessThan(20);
  } finally {
    cpu.close();
  }
});
