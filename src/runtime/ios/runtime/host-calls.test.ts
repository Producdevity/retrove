import { afterEach, expect, test, vi } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { ImportMetrics } from "../../diagnostics/import-metrics";
import { Gauge, gauges } from "../../diagnostics/gauges";
import { Heap } from "../../memory/guest-memory";
import { complexImports } from "../libc/complex-imports";
import { doubleFromBits, doubleWords } from "../abi/scalars";
import { threadImports } from "../threads/threads";
import { GuestReport } from "./guest-report";
import { HostCalls, THREAD_TIMING_STRIDE } from "./host-calls";
import { HostGates, RETURN } from "./host-gates";
import { RunState } from "./run-state";

const LINK_REGISTER = 14;
const CALLER = 0x4000;
const SLICE_MS = 8;

afterEach(() => vi.restoreAllMocks());

test("UIKit supplies frame times until the first successful EAGL presentation", () => {
  const state = new RunState();
  const report = new GuestReport(state, vi.fn(), vi.fn());
  const now = vi.spyOn(performance, "now").mockReturnValue(100);
  report.uiKitFrame();
  report.present(0);
  now.mockReturnValue(120);
  report.uiKitFrame();
  expect(state.render.presentedFrames).toBe(0);
  expect(gauges.value(Gauge.PresentedFrames)).toBe(2);
  expect(gauges.frameTimes()).toEqual([20]);
  now.mockReturnValue(136);
  report.present(1);
  now.mockReturnValue(140);
  report.uiKitFrame();
  expect(state.render.presentedFrames).toBe(1);
  expect(gauges.value(Gauge.PresentedFrames)).toBe(3);
  expect(gauges.frameTimes()).toEqual([20, 16]);
});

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

test("a tail call continues in place at its target; a wait is left to the runner", async () => {
  const cpu = await createCPU(),
    gates = new HostGates(new ImportMetrics()),
    state = new RunState(),
    report = new GuestReport(
      state,
      () => {},
      () => {},
    ),
    threads = threadImports(cpu, new Heap(cpu), RETURN),
    calls = new HostCalls(cpu, threads, gates.stubs, report);
  const target = 0x5001,
    jump = gates.hostGate({ name: "_jump" }, () => ({ jump: target })),
    wait = gates.hostGate({ name: "_wait" }, () => ({ wait: () => 1 }));
  cpu.setReg(LINK_REGISTER, CALLER);
  expect(calls.hostInPlace(jump)).toBe(target);
  expect(state.active).toEqual([]);
  expect(calls.hostInPlace(wait)).toBeUndefined();
  expect(state.active.map((call) => call.name)).toEqual(["_wait"]);
  calls.pending = wait;
  expect(await calls.finishPending()).toMatchObject({ pc: CALLER });
  expect(state.active).toEqual([]);
  expect(state.calls).toBe(2);
});

test("a function that throws in place is finished, and reported, by the runner", async () => {
  const cpu = await createCPU(),
    gates = new HostGates(new ImportMetrics()),
    state = new RunState(),
    report = new GuestReport(
      state,
      () => {},
      () => {},
    ),
    threads = threadImports(cpu, new Heap(cpu), RETURN),
    calls = new HostCalls(cpu, threads, gates.stubs, report);
  let ran = 0;
  const gate = gates.hostGate({ name: "_fail" }, () => {
    ran++;
    throw new Error("host failed");
  });
  expect(calls.hostInPlace(gate)).toBeUndefined();
  calls.pending = gate;
  expect(() => calls.finishPending()).toThrow("host failed");
  expect(ran).toBe(1);
  expect(state.active).toEqual([]);
});

test("a slice ends once its in-place calls have taken long enough, not before", async () => {
  const cpu = await createCPU(),
    gates = new HostGates(new ImportMetrics()),
    report = new GuestReport(
      new RunState(),
      () => {},
      () => {},
    ),
    threads = threadImports(cpu, new Heap(cpu), RETURN),
    calls = new HostCalls(cpu, threads, gates.stubs, report),
    gate = gates.hostGate({ name: "_plain" }, () => 1),
    endSlice = vi.fn<() => void>(),
    clock = vi.spyOn(performance, "now");
  cpu.endSlice = endSlice;
  const run = () => {
    for (let call = 0; call < THREAD_TIMING_STRIDE; call++) calls.hostInPlace(gate);
  };
  calls.sliceStarted = 100;
  clock.mockReturnValue(100 + SLICE_MS);
  run();
  expect(endSlice).not.toHaveBeenCalled();
  clock.mockReturnValue(101 + SLICE_MS);
  run();
  expect(endSlice).toHaveBeenCalledTimes(1);
  // A synchronous callback's own slices do not extend the slice around them.
  calls.sliceStarted = 101 + SLICE_MS;
  run();
  expect(endSlice).toHaveBeenCalledTimes(1);
  calls.resumeSlice(100);
  expect(endSlice).toHaveBeenCalledTimes(2);
  expect(calls.sliceStarted).toBe(100);
});

test.each(["_glFinish", "_decode"])(
  "%s calls that take 10 ms each end their slice after the first, not after a stride",
  async (name) => {
    const cpu = await createCPU(),
      gates = new HostGates(new ImportMetrics()),
      report = new GuestReport(
        new RunState(),
        () => {},
        () => {},
      ),
      threads = threadImports(cpu, new Heap(cpu), RETURN),
      calls = new HostCalls(cpu, threads, gates.stubs, report),
      endSlice = vi.fn<() => void>(),
      clock = vi.spyOn(performance, "now");
    cpu.endSlice = endSlice;
    let time = 1000,
      takes = 10;
    clock.mockImplementation(() => time);
    const gate = gates.hostGate({ name }, () => void (time += takes));
    calls.sliceStarted = time;
    for (let call = 1; call <= THREAD_TIMING_STRIDE; call++) {
      calls.hostInPlace(gate);
      expect(endSlice).toHaveBeenCalledTimes(call);
      calls.sliceStarted = time;
    }
    // Quick calls again: a plain import goes back to one reading in a stride.
    takes = 0;
    for (let call = 0; call < THREAD_TIMING_STRIDE; call++) calls.hostInPlace(gate);
    clock.mockClear();
    for (let call = 0; call < THREAD_TIMING_STRIDE; call++) calls.hostInPlace(gate);
    if (name === "_decode") expect(clock).toHaveBeenCalledTimes(2);
    expect(endSlice).toHaveBeenCalledTimes(THREAD_TIMING_STRIDE);
  },
);

test("a signal that comes while a call runs is handled before the call waits", async () => {
  const cpu = await createCPU(),
    gates = new HostGates(new ImportMetrics()),
    report = new GuestReport(
      new RunState(),
      () => {},
      () => {},
    ),
    threads = threadImports(cpu, new Heap(cpu), RETURN),
    calls = new HostCalls(cpu, threads, gates.stubs, report),
    called: number[] = [],
    handler = 0x7001;
  let waiting = false;
  calls.signals = {
    get waiting() {
      return waiting;
    },
    begin: () => ({ resume: handler }),
    retrying: true,
    called: (thread) => called.push(thread),
    fault: () => undefined,
  };
  calls.pending = gates.hostGate({ name: "_wait" }, async () => {
    await Promise.resolve();
    waiting = true;
    return { wait: () => undefined };
  });
  cpu.setReg(LINK_REGISTER, CALLER);
  expect(await calls.finishPending()).toEqual({ pc: handler, wait: undefined });
  expect(called).toEqual([1]);
});
