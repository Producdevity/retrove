import { expect, test } from "vite-plus/test";
import { ItBits } from "../translation/guest-it";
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
