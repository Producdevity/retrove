import { afterEach, expect, test, vi } from "vite-plus/test";
import { ItBits, itToCpsr } from "../translation/guest-it";
import { LabelAreas } from "../translation/label-areas";
import { OwnCpu } from "./own-cpu";
import { Code, Header, image, thumbWords } from "./test-host";

const Data = 0x20000;
const Return = 0x8000;
const Status = { User: 0x10, Thumb: 0x20 } as const;
/** ITSTATE of the first half of `ite eq`, in the CPSR. */
const First = 0x0c00;
/** cmp r5, r5; ite eq; ldreq r3, [r0]; movne r5, #9; adds r4, #1; bx lr */
const Block = [0x42ad, 0xbf0c, 0x6803, 0x2509, 0x3401, 0x4770];
const Load = (Code + 4) | 1;

afterEach(() => vi.restoreAllMocks());

function open(): OwnCpu {
  const cpu = new OwnCpu(undefined, { faults: true });
  cpu.map(Header, 0x2000);
  cpu.map(Data, 0x1000);
  cpu.map(Return, 0x1000);
  cpu.write(Header, image(thumbWords(Block)));
  cpu.setReg(5, 1);
  cpu.setReg(14, Return);
  return cpu;
}
/** Runs on from `pc` to the return; r4 and r5 afterwards. */
function finish(cpu: OwnCpu, pc: number): number[] {
  let result = cpu.run(pc, { until: Return });
  while (result.reason === "budget") result = cpu.run(result.pc, { until: Return });
  expect(result.reason).toBe("until");
  expect(cpu.cpsr & ItBits.CpsrMask).toBe(0);
  return [cpu.getReg(4), cpu.getReg(5)];
}

test("a block that a fault stopped keeps its conditions when it goes on", () => {
  const cpu = open();
  for (let turn = 1; turn <= 50; turn++) {
    cpu.setReg(0, 0);
    expect(cpu.run(Code | 1, { until: Return })).toMatchObject({ reason: "fault", address: 0 });
    expect(cpu.cpsr & ItBits.CpsrMask).toBe(First);
    cpu.setReg(0, Data);
    expect(finish(cpu, Load)).toEqual([turn, 1]);
  }
  cpu.close();
});

test("a second fault in the block stops in the same state", () => {
  const cpu = open();
  cpu.setReg(0, 0);
  const fault = cpu.run(Code | 1, { until: Return }),
    status = cpu.cpsr;
  expect(cpu.run(Load, { until: Return })).toEqual(fault);
  expect(cpu.cpsr).toBe(status);
  cpu.close();
});

test("a given state decides what runs in Thumb code, and ARM code drops it", () => {
  const cpu = open();
  cpu.setReg(0, 0);
  // Z is clear: the load is skipped and the move runs.
  cpu.cpsr = Status.User | Status.Thumb | First;
  expect(finish(cpu, Load)).toEqual([1, 9]);
  cpu.cpsr = Status.User | First;
  expect(cpu.run(Code)).toEqual({ reason: "budget", pc: Code });
  expect(cpu.cpsr & ItBits.CpsrMask).toBe(0);
  cpu.close();
});

/** Goes on at the load in `state` with Z clear, and returns r4 and r5. */
function goOn(cpu: OwnCpu, state = First): number[] {
  cpu.setReg(0, Data);
  cpu.setReg(4, 0);
  cpu.cpsr = Status.User | Status.Thumb | state;
  return finish(cpu, Load);
}

test("the code for the rest of a block is kept until the block changes", () => {
  const cpu = open(),
    { statistics } = cpu.tier;
  expect(goOn(cpu)).toEqual([1, 9]);
  const { wasmBytes } = statistics;
  for (let turn = 0; turn < 20; turn++) expect(goOn(cpu)).toEqual([1, 9]);
  expect(statistics.wasmBytes).toBe(wasmBytes);
  // movne r5, #7
  cpu.write(Code + 6, [0x07, 0x25]);
  expect(goOn(cpu)).toEqual([1, 7]);
  cpu.close();
});

test("freed code no longer counts", () => {
  const cpu = open(),
    { statistics } = cpu.tier,
    // Every condition, for one to three instructions, so that the return always runs.
    states = Array.from({ length: 0x70 }, (_, k) => 2 * k).filter((state) => state & 0xf);
  const play = (): number => {
    for (const state of states) goOn(cpu, itToCpsr(state));
    return statistics.wasmBytes;
  };
  const played = play();
  for (let turn = 0; turn < 3; turn++) play();
  expect(statistics.wasmBytes).toBe(played);
  cpu.close();
});

test("a full label area is emptied for the rest of a block", () => {
  const allocate = vi.spyOn(LabelAreas.prototype, "allocate"),
    cpu = open(),
    { statistics } = cpu.tier;
  goOn(cpu);
  const [labels] = allocate.mock.contexts;
  if (!(labels instanceof LabelAreas)) throw new Error("No labels were allocated.");
  for (let bytes = 0x4000_0000; bytes >= 1; bytes /= 2)
    while (labels.allocate(bytes) !== undefined);
  cpu.write(Code + 6, [0x07, 0x25]);
  expect(goOn(cpu)).toEqual([1, 7]);
  expect(statistics.flushes).toBe(1);
  cpu.close();
});

test("a slice that ends before the rest of a block started keeps the block's state", () => {
  const cpu = open(),
    { tier } = cpu,
    { restOfBlock } = tier;
  let ended = 0;
  vi.spyOn(tier, "restOfBlock").mockImplementation((pc, it) => {
    const { run, done } = restOfBlock(pc, it);
    return {
      run: (start: number): unknown => {
        // As `Preemption` does from another thread.
        if (ended++ < 3) tier.pages.view.setInt32(tier.layout.budget, -1, true);
        return typeof run === "function" ? Reflect.apply(run, undefined, [start]) : undefined;
      },
      done,
    };
  });
  expect(goOn(cpu)).toEqual([1, 9]);
  expect(ended).toBe(4);
  cpu.close();
});
