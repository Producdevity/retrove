import { expect, test } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { GuestCodeError } from "./faults";
import { OwnCpu } from "./own-cpu";

const Code = 0x100000,
  Return = 0x40000,
  Page = 0x1000,
  Pages = 4;
const BRANCH_NEXT_PAGE = 0xea0003fe, // b . + 0x1000
  RETURN = 0xe12fff1e, // bx lr
  UNDEFINED = 0xe7f000f0; // udf #0

function machine(words: readonly number[]): OwnCpu {
  const cpu = new OwnCpu(ExecutionBudget.Blocks);
  cpu.map(Code, Pages * Page, 5);
  cpu.map(Return, Page, 5);
  const word = new Uint8Array(4),
    view = new DataView(word.buffer);
  words.forEach((value, page) => {
    view.setUint32(0, value, true);
    cpu.write(Code + page * Page, word);
  });
  cpu.setReg(14, Return);
  return cpu;
}
const chain = [...Array<number>(Pages - 1).fill(BRANCH_NEXT_PAGE), RETURN];

test("with translatingMs, a run ends after each translation of new code; code already translated runs on", () => {
  const cpu = machine(chain);
  try {
    const stops: number[] = [];
    let result = cpu.run(Code, { until: Return, translatingMs: 0 });
    while (result.reason === "budget") {
      stops.push(result.pc);
      result = cpu.run(result.pc, { until: Return, translatingMs: 0 });
    }
    expect(result.reason).toBe("until");
    expect(stops).toEqual(chain.map((_, page) => Code + page * Page));
    expect(cpu.run(Code, { until: Return, translatingMs: 0 }).reason).toBe("until");
  } finally {
    cpu.close();
  }
});

test("without translatingMs, one run translates and runs everything", () => {
  const cpu = machine(chain);
  try {
    expect(cpu.run(Code, { until: Return }).reason).toBe("until");
  } finally {
    cpu.close();
  }
});

test("a retry is not ended early: code that cannot run still fails instead of looping", () => {
  const cpu = machine([UNDEFINED]);
  try {
    let runs = 0;
    const loop = (): void => {
      for (let pc = Code; runs < 10; runs++) {
        const result = cpu.run(pc, { until: Return, translatingMs: 0 });
        if (result.reason !== "budget") return;
        pc = result.pc;
      }
    };
    expect(loop).toThrow(GuestCodeError);
    expect(runs).toBeLessThan(10);
  } finally {
    cpu.close();
  }
});
