import { afterEach, describe, expect, test } from "vite-plus/test";
import { createCPU, type GuestCPU } from "../../../cpu/cpu";
import { Heap, read32, write32 } from "../../../memory/guest-memory";
import { threadImports } from "../../threads/threads";
import { Errno } from "../bsd-errno";
import { Signal, signalBit } from "./table";
import { guestSignals } from "./signals";

const RETURN = 0x1000;
const PAGE = 4096;
const HANDLER = 0x7000;
const CALLER = 0x2468;
const SIGUSR1 = 30;
const SIGUSR2 = 31;
const STACK = 0x8000;
const How = { Block: 1, Unblock: 2, SetMask: 3 } as const;
const Register = { Number: 0, Info: 1, Context: 2, Sp: 13, Lr: 14 } as const;
const MachineRegisters = { ContextPointer: 28, FirstRegister: 12 } as const;
const cpus: GuestCPU[] = [];
afterEach(() => {
  for (const cpu of cpus.splice(0)) cpu.close();
});

async function setup() {
  const cpu = await createCPU();
  cpus.push(cpu);
  const heap = new Heap(cpu);
  cpu.map(RETURN, PAGE);
  const { control } = threadImports(cpu, heap, RETURN),
    { funcs, delivery } = guestSignals(cpu, control, () => RETURN),
    self = control.current.pointer;
  const call = (name: string, ...args: number[]): unknown => {
    const fn = funcs[name];
    if (!fn) throw new Error(`missing ${name}`);
    return fn((index) => args[index] ?? 0);
  };
  cpu.setReg(Register.Sp, heap.zero(STACK) + STACK);
  cpu.setReg(Register.Lr, CALLER);
  const catches = (number: number, handler = HANDLER, mask = 0, flags = 0): unknown => {
    const action = heap.zero(12);
    [handler, mask, flags].forEach((word, k) => write32(cpu, action + 4 * k, word));
    return call("_sigaction", number, action, 0);
  };
  const set = (...numbers: number[]): number => {
    const pointer = heap.zero(4);
    call("_sigemptyset", pointer);
    for (const number of numbers) call("_sigaddset", pointer, number);
    return pointer;
  };
  return {
    cpu,
    heap,
    call,
    catches,
    set,
    delivery,
    error: () => read32(cpu, control.errno()),
    self,
  };
}

describe("signals", () => {
  test("a handler starts instead of the return from kill, which returns once it is done", async () => {
    const { cpu, call, catches, delivery } = await setup();
    const sp = cpu.getReg(Register.Sp);
    expect(catches(SIGUSR1)).toBe(0);
    cpu.setReg(4, 44);
    expect(call("_kill", 1, SIGUSR1)).toEqual({ resume: HANDLER });
    expect(cpu.getReg(Register.Number)).toBe(SIGUSR1);
    expect(cpu.getReg(Register.Lr)).toBe(RETURN);
    expect(read32(cpu, cpu.getReg(Register.Info))).toBe(SIGUSR1);
    cpu.setReg(4, 0);
    expect(delivery.finish()).toEqual({ resume: CALLER, wait: undefined });
    expect([0, 4, Register.Sp].map((n) => cpu.getReg(n))).toEqual([0, 44, sp]);
  });
  test("a handler can change the registers the thread goes on with", async () => {
    const { cpu, call, catches, delivery } = await setup();
    catches(SIGUSR1);
    call("_raise", SIGUSR1);
    const machine = read32(cpu, cpu.getReg(Register.Context) + MachineRegisters.ContextPointer),
      registers = machine + MachineRegisters.FirstRegister;
    write32(cpu, registers + 4 * 5, 0x5555);
    write32(cpu, registers + 4 * 15, CALLER + 9);
    expect(delivery.finish().resume).toBe(CALLER + 9);
    expect(cpu.getReg(5)).toBe(0x5555);
  });
  test("blocked signals wait until they are unblocked", async () => {
    const { cpu, heap, call, catches, set, delivery } = await setup();
    catches(SIGUSR1);
    const mask = set(SIGUSR1),
      pending = heap.zero(4);
    expect(call("_sigismember", mask, SIGUSR1)).toBe(1);
    expect(call("_sigprocmask", How.Block, mask, 0)).toBe(0);
    expect(call("_kill", 1, SIGUSR1)).toBe(0);
    expect(call("_sigpending", pending)).toBe(0);
    expect(read32(cpu, pending)).toBe(signalBit(SIGUSR1));
    expect(call("_sigprocmask", How.Unblock, mask, 0)).toEqual({ resume: HANDLER });
    delivery.finish();
    expect(call("_sigpending", pending)).toBe(0);
    expect(read32(cpu, pending)).toBe(0);
  });
  test("a handler runs with its own signal and its action's mask blocked", async () => {
    const { call, catches, delivery } = await setup();
    catches(SIGUSR1, HANDLER, signalBit(SIGUSR2));
    catches(SIGUSR2, HANDLER + 4);
    expect(call("_raise", SIGUSR1)).toEqual({ resume: HANDLER });
    expect(call("_raise", SIGUSR1)).toBe(0);
    expect(call("_raise", SIGUSR2)).toBe(0);
    // Both waited; the return starts one, whose own return starts the other.
    const second = delivery.finish().resume;
    const third = delivery.finish().resume;
    expect([second, third].sort((a, b) => a - b)).toEqual([HANDLER, HANDLER + 4]);
    expect(delivery.finish().resume).toBe(CALLER);
  });
  test("sigwait takes a pending signal without its handler", async () => {
    const { cpu, heap, call, set } = await setup();
    const mask = set(SIGUSR1),
      out = heap.zero(4);
    call("_sigprocmask", How.Block, mask, 0);
    call("_raise", SIGUSR1);
    expect(call("_sigwait", mask, out)).toBe(0);
    expect(read32(cpu, out)).toBe(SIGUSR1);
    expect(call("_sigwait", mask, out)).toHaveProperty("wait");
  });
  test("sigsuspend returns EINTR after the handler, with the old mask back", async () => {
    const { cpu, heap, call, catches, set, delivery, error } = await setup();
    catches(SIGUSR1);
    call("_sigprocmask", How.Block, set(SIGUSR1), 0);
    call("_raise", SIGUSR1);
    expect(call("_sigsuspend", set())).toEqual({ resume: HANDLER });
    expect(delivery.finish().resume).toBe(CALLER);
    expect(cpu.getReg(0)).toBe(0xffffffff);
    expect(error()).toBe(Errno.Interrupted);
    const old = heap.zero(4);
    call("_sigprocmask", How.Block, 0, old);
    expect(read32(cpu, old)).toBe(signalBit(SIGUSR1));
  });
  test("an uncaught signal ends the guest, and one ignored by default does nothing", async () => {
    const { call } = await setup();
    expect(() => call("_raise", SIGUSR1)).toThrow("Darwin signal 30");
    expect(call("_raise", Signal.Child)).toBe(0);
  });
  test("faults go to the SIGSEGV handler unless it is missing or blocked", async () => {
    const { cpu, catches, delivery, call, set } = await setup();
    const fault = { address: 12, access: "write" } as const;
    expect(delivery.fault(CALLER, fault)).toBeUndefined();
    catches(Signal.Segment);
    expect(delivery.fault(CALLER | 1, fault)).toBe(HANDLER);
    expect(read32(cpu, cpu.getReg(Register.Info) + 24)).toBe(12);
    expect(delivery.fault(CALLER, fault)).toBeUndefined();
    expect(delivery.finish().resume).toBe(CALLER | 1);
    call("_sigprocmask", How.Block, set(Signal.Segment), 0);
    expect(delivery.fault(CALLER, fault)).toBeUndefined();
  });
});

test("kill and pthread_kill report unknown targets and invalid signals", async () => {
  const { call, error, self } = await setup();
  expect(call("_kill", 1, 0)).toBe(0);
  expect(call("_kill", 4242, 0)).toBe(-1);
  expect(error()).toBe(Errno.NoSuchProcess);
  expect(call("_kill", -1, 15)).toBe(-1);
  expect(error()).toBe(Errno.NotPermitted);
  expect(call("_kill", 1, 99)).toBe(-1);
  expect(error()).toBe(Errno.Invalid);
  expect(call("_pthread_kill", self, 0)).toBe(0);
  expect(call("_pthread_kill", 77, 0)).toBe(Errno.NoSuchProcess);
  expect(call("_pthread_kill", self, 99)).toBe(Errno.Invalid);
});

test("SIGKILL cannot be caught", async () => {
  const { catches, error } = await setup();
  expect(catches(Signal.Kill)).toBe(-1);
  expect(error()).toBe(Errno.Invalid);
});
