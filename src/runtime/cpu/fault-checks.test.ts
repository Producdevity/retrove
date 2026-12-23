import { expect, test } from "vite-plus/test";
import { write32 } from "../memory/guest-memory";
import { createCPU } from "./cpu";

const CODE = 0x10000;
const DATA = 0x20000;
const PAGE = 0x1000;
const END = 0x11000;
const FIELD = 12;
const READ_EXECUTE = 5;
const LOAD = 0xe591000c; // ldr r0,[r1,#12]
const STORE = 0xe581000c; // str r0,[r1,#12]
const ADD = 0xe2822001; // add r2,r2,#1
const RETURN = 0xe12fff1e; // bx lr

const open = async (faults: boolean, access: number) => {
  const cpu = await createCPU({ cpu: "own", faults });
  cpu.map(CODE, PAGE);
  cpu.map(DATA, PAGE);
  [ADD, access, RETURN].forEach((word, k) => write32(cpu, CODE + 4 * k, word));
  cpu.protect(CODE, PAGE, READ_EXECUTE);
  cpu.setReg(14, END);
  return cpu;
};

test.for([
  [LOAD, "read"],
  [STORE, "write"],
] as const)("fault checks stop the CPU before a null %s", async ([word, access]) => {
  const cpu = await open(true, word);
  try {
    cpu.setReg(1, DATA);
    expect(cpu.run(CODE, { until: END })).toEqual({ reason: "until", pc: END });
    cpu.setReg(0, 7);
    cpu.setReg(1, 0);
    cpu.setReg(2, 1);
    const fault = { reason: "fault", pc: CODE + 4, address: FIELD, access };
    expect(cpu.run(CODE, { until: END })).toEqual(fault);
    expect([0, 1, 2].map((n) => cpu.getReg(n))).toEqual([7, 0, 2]);
    cpu.setReg(1, 0x90000000);
    expect(cpu.run(CODE, { until: END })).toEqual({ ...fault, address: 0x90000000 + FIELD });
  } finally {
    cpu.close();
  }
});

test("without checks a null access reads zeros in translated code", async () => {
  const cpu = await open(false, LOAD);
  try {
    cpu.setReg(0, 7);
    expect(cpu.run(CODE, { until: END }).reason).toBe("until");
    expect(cpu.getReg(0)).toBe(0);
  } finally {
    cpu.close();
  }
});
