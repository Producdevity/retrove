import { afterEach, expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu, type OwnCpuOptions } from "./own-cpu";
import { Code, Header, image, manyWindows, thumbWords } from "./test-host";

const Return = 0x10_0000,
  Lost = 8,
  /** Large enough that nothing is dropped; with `ArmEveryInstall` a round of arming follows each install. */
  RoomyBudget = 1 << 24,
  ArmEveryInstall = "frameMs=0,skipRounds=0,watch=0.000001";

afterEach(() => {
  vi.unstubAllGlobals();
});
function settings(values: Record<string, string>): void {
  vi.stubGlobal("localStorage", { getItem: (key: string) => values[key] ?? null });
}
function machine(halves: readonly number[], options?: OwnCpuOptions): OwnCpu {
  const words = thumbWords(halves),
    cpu = new OwnCpu(ExecutionBudget.Blocks, options);
  cpu.map(Header, Math.ceil((4 * words.length) / 0x1000 + 1) * 0x1000);
  cpu.map(Return, 0x1000);
  cpu.write(Header, image(words));
  return cpu;
}
/** Enters block `block` of `manyWindows` and returns r1, which is 7 unless the moves ran. */
function enter(cpu: OwnCpu, block: number, r0: number): number {
  cpu.setReg(0, r0);
  cpu.setReg(1, 7);
  cpu.setReg(14, Return);
  cpu.run((Code + 8 * block) | 1, { until: Return });
  return cpu.getReg(1);
}
/** The starts of the windows a CPU records, in order. */
function windowStarts({ tier }: OwnCpu): () => number[] {
  const record = vi.spyOn(tier.windows, "record");
  return () => record.mock.calls.map(([range]) => range.start);
}

test("an armed window still counts as live, and runs again once put back", () => {
  settings({ "retrove.codeReclaimTuning": ArmEveryInstall });
  const cpu = machine(manyWindows(2, Lost), { codeBudget: RoomyBudget }),
    starts = windowStarts(cpu);
  try {
    expect(enter(cpu, 0, 1)).toBe(7);
    expect(enter(cpu, 1, 1)).toBe(7);
    const [first = 0] = starts(),
      { windows } = cpu.tier;
    expect(cpu.tier.table.get(cpu.tier.entry(first) - 1)).not.toBe(
      cpu.tier.table.get(cpu.tier.entry(starts()[1] ?? 0) - 1),
    );
    expect(windows.has(first)).toBe(true);
    expect(windows.runs(first)).toBe(true);
    const recorded = starts().length;
    expect(enter(cpu, 0, 1)).toBe(7);
    expect(cpu.translation.rearmedModules).toBeGreaterThan(0);
    expect(starts()).toHaveLength(recorded);
  } finally {
    cpu.close();
  }
});

test("a dropped window no longer counts, and translates again when entered", () => {
  const cpu = machine(manyWindows(2, Lost), { codeBudget: 1 }),
    starts = windowStarts(cpu);
  try {
    expect(enter(cpu, 0, 1)).toBe(7);
    expect(enter(cpu, 1, 1)).toBe(7);
    const [first = 0] = starts(),
      { windows } = cpu.tier;
    expect(cpu.tier.entry(first)).toBe(0);
    expect(windows.has(first)).toBe(false);
    expect(windows.runs(first)).toBe(false);
    expect(enter(cpu, 0, 0)).toBe(Lost - 1);
    expect(starts().filter((start) => start === first).length).toBeGreaterThan(1);
    expect(cpu.translation.flushes).toBe(0);
  } finally {
    cpu.close();
  }
});

test.each([
  ["flushing", { "retrove.codeReclaim": "off" }],
  ["reclaiming", {}],
])(
  "recovering a window past the budget drops nothing while translated frames are on the stack, %s",
  (_, values: Record<string, string>) => {
    settings(values);
    const cpu = machine(manyWindows(1, Lost), { codeBudget: 1 });
    try {
      cpu.tier.codeOnStack = () => true;
      expect(enter(cpu, 0, 1)).toBe(7);
      expect(enter(cpu, 0, 0)).toBe(Lost - 1);
      expect(cpu.translation).toMatchObject({ flushes: 0, reclaimedModules: 0 });
    } finally {
      cpu.close();
    }
  },
);
