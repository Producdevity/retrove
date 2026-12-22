import { expect, test } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu } from "./own-cpu";

const Code = 0x100000,
  Return = 0x40000,
  Page = 0x1000,
  Pages = 64;
const BRANCH_NEXT_PAGE = 0xea0003fe, // b . + 0x1000
  RETURN = 0xe12fff1e; // bx lr

test("a run with a translating limit that keeps meeting new code ends early; one without runs on", () => {
  const cpu = new OwnCpu(ExecutionBudget.Blocks);
  try {
    cpu.map(Code, Pages * Page, 5);
    cpu.map(Return, Page, 5);
    const word = new Uint8Array(4),
      view = new DataView(word.buffer);
    for (let page = 0; page < Pages; page++) {
      view.setUint32(0, page + 1 < Pages ? BRANCH_NEXT_PAGE : RETURN, true);
      cpu.write(Code + page * Page, word);
    }
    cpu.setReg(14, Return);
    let result = cpu.run(Code, { until: Return, count: 1_000_000, translatingMs: 8 }),
      slices = 1;
    expect(result.reason).toBe("budget");
    while (result.reason === "budget") {
      result = cpu.run(result.pc, { until: Return, count: 1_000_000, translatingMs: 8 });
      slices++;
    }
    expect(result.reason).toBe("until");
    expect(slices).toBeGreaterThan(1);
    expect(cpu.run(Code, { until: Return }).reason).toBe("until");
  } finally {
    cpu.close();
  }
});
