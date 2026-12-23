import { afterEach, expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu } from "../own/own-cpu";
import { LabelAreas } from "./label-areas";
import { arenaRegion } from "./layout";

const Code = 0x100000,
  Page = 0x1000,
  Return = 0x40000,
  Stack = 0x50000,
  ColdPages = 40,
  Hot = Code,
  Callee = Code + Page;
const Register = { Result: 0, Sp: 13, Lr: 14 } as const;
const PUSH_LR = 0xe92d4000,
  BL_NEXT_PAGE = 0xeb0003fd, // bl from Hot + 4 to Callee
  ADD_1 = 0xe2800001,
  ADD_2 = 0xe2800002,
  ADD_10 = 0xe280000a,
  POP_PC = 0xe8bd8000,
  RETURN = 0xe12fff1e;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function write(cpu: OwnCpu, address: number, words: readonly number[]): void {
  const bytes = new Uint8Array(4 * words.length),
    view = new DataView(bytes.buffer);
  words.forEach((word, k) => view.setUint32(4 * k, word, true));
  cpu.write(address, bytes);
}
/** Hot calls Callee on the next page (r0 + 11); each cold page adds 2, one more is never played. */
function machine(codeBudget: number): OwnCpu {
  const cpu = new OwnCpu(ExecutionBudget.Blocks, { codeBudget });
  cpu.map(Code, (ColdPages + 3) * Page, 5);
  cpu.map(Return, Page, 5);
  cpu.map(Stack, Page, 3);
  write(cpu, Hot, [PUSH_LR, BL_NEXT_PAGE, ADD_1, POP_PC]);
  write(cpu, Callee, [ADD_10, RETURN]);
  for (let page = 0; page <= ColdPages; page++) write(cpu, cold(page), [ADD_2, RETURN]);
  return cpu;
}
const cold = (page: number): number => Code + (page + 2) * Page;
function call(cpu: OwnCpu, pc: number): number {
  cpu.setReg(Register.Result, 0);
  cpu.setReg(Register.Sp, Stack + Page);
  cpu.setReg(Register.Lr, Return);
  expect(cpu.run(pc, { until: Return }).reason).toBe("until");
  return cpu.getReg(Register.Result);
}
/** The bytes of one page's module, so the budget holds a handful of them. */
function moduleBytes(): number {
  const cpu = machine(Number.MAX_SAFE_INTEGER);
  try {
    call(cpu, cold(0));
    return cpu.tier.statistics.wasmBytes;
  } finally {
    cpu.close();
  }
}
const MODULES_IN_BUDGET = 8;
/** Runs the hot code and then one new page, again and again, past the budget. */
function play(cpu: OwnCpu): void {
  for (let page = 0; page < ColdPages; page++) {
    expect(call(cpu, Hot)).toBe(11);
    expect(call(cpu, cold(page))).toBe(2);
  }
}

test("past the budget, code that keeps running stays and code that ran once is dropped", () => {
  vi.spyOn(performance, "now").mockReturnValue(0);
  const cpu = machine(MODULES_IN_BUDGET * moduleBytes());
  try {
    play(cpu);
    const { statistics } = cpu.tier;
    expect(statistics.flushes).toBe(0);
    expect(statistics.reclaims).toBeGreaterThan(0);
    expect(statistics.reclaimedModules).toBeGreaterThan(ColdPages - MODULES_IN_BUDGET);
    // Every page was translated once: the hot pair was never dropped.
    expect(statistics.foreignPages).toBe(ColdPages + 2);
    expect(statistics.rearmedModules).toBeGreaterThan(0);
  } finally {
    cpu.close();
  }
});

test("with retrove.codeReclaim=off every module is dropped and the hot code translated again", () => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === "retrove.codeReclaim" ? "off" : null),
  });
  const cpu = machine(MODULES_IN_BUDGET * moduleBytes());
  try {
    play(cpu);
    const { statistics } = cpu.tier;
    expect(statistics.reclaims).toBe(0);
    expect(statistics.flushes).toBeGreaterThan(0);
    expect(statistics.foreignPages).toBeGreaterThan(ColdPages + 2);
  } finally {
    cpu.close();
  }
});

test("no code is dropped while translated frames are on the stack", () => {
  const cpu = machine(MODULES_IN_BUDGET * moduleBytes());
  try {
    cpu.tier.codeOnStack = () => true;
    play(cpu);
    expect(cpu.tier.statistics).toMatchObject({ flushes: 0, reclaims: 0, reclaimedModules: 0 });
    cpu.tier.codeOnStack = () => false;
    expect(call(cpu, cold(ColdPages))).toBe(2);
    expect(cpu.tier.statistics.reclaims).toBe(1);
  } finally {
    cpu.close();
  }
});

test("a label block of a dropped module is handed out again for the same size", () => {
  const region = arenaRegion(Page, Page),
    labels = new LabelAreas(0, region);
  const first = labels.allocate(100),
    second = labels.allocate(300);
  if (first === undefined || second === undefined) throw new Error("No label block");
  labels.free(first, 100);
  expect(labels.allocate(120)).toBe(first);
  expect(labels.allocate(100)).not.toBe(first);
  labels.free(second, 300);
  labels.reset();
  expect(labels.allocate(300)).toBe(region.labels);
});
