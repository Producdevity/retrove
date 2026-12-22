import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { ImportMetrics } from "../../diagnostics/import-metrics";
import { Heap } from "../../memory/guest-memory";
import { complexImports } from "../libc/complex-imports";
import { doubleFromBits, doubleWords } from "../abi/scalars";
import { threadImports } from "../threads/threads";
import { GuestReport } from "./guest-report";
import { HostCalls } from "./host-calls";
import { HostGates, RETURN } from "./host-gates";
import { RunState } from "./run-state";

const LINK_REGISTER = 14;
const CALLER = 0x4000;

test("a complex double result fills r0 to r3 and returns to the caller", async () => {
  const cpu = await createCPU(),
    gates = new HostGates(new ImportMetrics()),
    report = new GuestReport(
      new RunState(),
      () => {},
      () => {},
    ),
    threads = threadImports(cpu, new Heap(cpu), RETURN),
    calls = new HostCalls(cpu, threads, gates.stubs, report);
  const gate = gates.hostGate({ name: "_csqrt" }, complexImports()["_csqrt"]);
  [...doubleWords(-4), ...doubleWords(0)].forEach((word, register) => cpu.setReg(register, word));
  cpu.setReg(LINK_REGISTER, CALLER);
  expect(calls.hostInPlace(gate)).toBeUndefined();
  calls.pending = gate;
  expect(await calls.finishPending()).toEqual({ pc: CALLER });
  expect(doubleFromBits(cpu.getReg(0), cpu.getReg(1))).toBe(0);
  expect(doubleFromBits(cpu.getReg(2), cpu.getReg(3))).toBe(2);
});
