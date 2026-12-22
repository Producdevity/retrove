import { expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { PROFILE_VERSION } from "../translation/translation-profile";
import { OwnCpu, type OwnCpuOptions } from "./own-cpu";
import { Code, Header, image, lostInLoops, thumbWords } from "./test-host";

const Return = 0x10_0000;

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
