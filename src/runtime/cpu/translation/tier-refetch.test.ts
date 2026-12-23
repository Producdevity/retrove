import { afterEach, expect, it, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu } from "../own/own-cpu";
import { CodeReclaimer } from "./reclaim";
import type * as Executable from "./executable";

vi.mock("./executable", async (original) => ({
  ...(await original<typeof Executable>()),
  discoverExecutable: () => ({
    codeStart: Code,
    codeEnd: Code + 2 * Page,
    ranges: [
      { start: Code, end: Code + 4 },
      { start: Other, end: Other + 4 },
    ],
  }),
}));

const { Code, Page, Other } = vi.hoisted(() => ({ Code: 0x10000, Page: 0x1000, Other: 0x11000 })),
  /** Each check for room moves the clock this far, as if reclaiming took that long. */
  ReclaimMs = 1000;
const RETURN = 0xe12fff1e;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function write(cpu: OwnCpu, address: number, word: number): void {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, word, true);
  cpu.write(address, bytes);
}

it("times a function translated again from after making room, not from before", () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  const check = vi.spyOn(CodeReclaimer.prototype, "check");
  vi.spyOn(performance, "now").mockImplementation(() => ReclaimMs * check.mock.calls.length);
  const cpu = new OwnCpu(ExecutionBudget.Blocks, { codeBudget: 1 });
  try {
    cpu.map(Code, 2 * Page, 5);
    write(cpu, Code, RETURN);
    write(cpu, Other, RETURN);
    for (const pc of [Code, Other, Code]) expect(cpu.tier.translateNow(pc)).toBe(true);
    expect(cpu.translation).toMatchObject({ refetchedFunctions: 1, refetchMs: 0 });
  } finally {
    cpu.close();
  }
});
