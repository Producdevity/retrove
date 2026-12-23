import { afterEach, expect, test, vi } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { ExecutionBudget } from "../../cpu/execution-budget";
import { Heap, read32, write32 } from "../../memory/guest-memory";
import { GuestLayout } from "../../memory/guest-layout";
import { threadImports } from "./threads";

const RETURN = 0x2000;
const RWLOCK_INIT = 0x2da8b3b4;
const EBUSY = 16;
const EINVAL = 22;
const ENOTSUP = 45;
const EDEADLK = 11;
const ESRCH = 3;
const PAGE = 4096;
const ETIMEDOUT = 60;
afterEach(() => vi.useRealTimers());

async function fixture() {
  const cpu = await createCPU({ budget: ExecutionBudget.Blocks });
  cpu.map(RETURN, PAGE);
  const heap = new Heap(cpu);
  const threads = threadImports(cpu, heap, RETURN);
  const funcs = new Map(Object.entries(threads.funcs));
  const call = (name: string, ...args: number[]): number => {
    const fn = funcs.get(name);
    if (!fn) throw new Error(`missing ${name}`);
    const result = fn((index: number) => args[index] ?? 0);
    if (typeof result !== "number") throw new Error(`${name} did not return a number`);
    return result;
  };
  return { cpu, heap, threads, call };
}

test("pthread_attr getters report Darwin defaults and honor stack setters", async () => {
  const { cpu, heap, call } = await fixture();
  const attr = heap.zero(64),
    out = heap.zero(8);
  expect(call("_pthread_attr_getguardsize", attr, out)).toBe(EINVAL);
  expect(call("_pthread_attr_init", attr)).toBe(0);
  expect(call("_pthread_attr_getguardsize", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(PAGE);
  expect(call("_pthread_attr_getinheritsched", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(1);
  expect(call("_pthread_attr_getscope", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(1);
  expect(call("_pthread_attr_setscope", attr, 2)).toBe(ENOTSUP);
  expect(call("_pthread_attr_setstack", attr, 0x50000000, 3 * PAGE)).toBe(0);
  expect(call("_pthread_attr_getstacksize", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(3 * PAGE);
  expect(call("_pthread_attr_getstack", attr, out, out + 4)).toBe(0);
  expect([read32(cpu, out), read32(cpu, out + 4)]).toEqual([0x50000000, 3 * PAGE]);
  expect(call("_pthread_attr_setstack", attr, 0x50000001, 3 * PAGE)).toBe(EINVAL);
  expect(call("_pthread_attr_setstack", attr, 0x50000000, 100)).toBe(EINVAL);
});

test("read-write locks share reads, exclude writers and detect self deadlock", async () => {
  const { cpu, heap, call } = await fixture();
  const lock = heap.zero(128);
  expect(call("_pthread_rwlock_rdlock", lock)).toBe(EINVAL);
  write32(cpu, lock, RWLOCK_INIT);
  expect(call("_pthread_rwlock_rdlock", lock)).toBe(0);
  expect(call("_pthread_rwlock_rdlock", lock)).toBe(0);
  expect(call("_pthread_rwlock_trywrlock", lock)).toBe(EBUSY);
  expect(call("_pthread_rwlock_wrlock", lock)).toBe(EDEADLK);
  expect(call("_pthread_rwlock_destroy", lock)).toBe(EBUSY);
  expect(call("_pthread_rwlock_unlock", lock)).toBe(0);
  expect(call("_pthread_rwlock_unlock", lock)).toBe(0);
  expect(call("_pthread_rwlock_unlock", lock)).toBe(1);
  expect(call("_pthread_rwlock_trywrlock", lock)).toBe(0);
  expect(call("_pthread_rwlock_tryrdlock", lock)).toBe(EBUSY);
  expect(call("_pthread_rwlock_rdlock", lock)).toBe(EDEADLK);
  expect(call("_pthread_rwlock_unlock", lock)).toBe(0);
  expect(call("_pthread_rwlock_destroy", lock)).toBe(0);
  expect(read32(cpu, lock)).toBe(0);
  expect(call("_pthread_rwlock_trywrlock", lock)).toBe(EINVAL);
});

test("mutex, condition and rwlock attributes validate and report values", async () => {
  const { cpu, heap, call } = await fixture();
  const attr = heap.zero(16),
    out = heap.zero(8);
  expect(call("_pthread_mutexattr_gettype", attr, out)).toBe(EINVAL);
  call("_pthread_mutexattr_init", attr);
  expect(call("_pthread_mutexattr_getpshared", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(2);
  expect(call("_pthread_mutexattr_setprotocol", attr, 3)).toBe(EINVAL);
  expect(call("_pthread_mutexattr_setprotocol", attr, 1)).toBe(0);
  expect(call("_pthread_mutexattr_getprotocol", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(1);
  expect(call("_pthread_mutexattr_settype", attr, 3)).toBe(EINVAL);
  expect(call("_pthread_condattr_getpshared", attr, out)).toBe(EINVAL);
  call("_pthread_condattr_init", attr);
  expect(call("_pthread_condattr_setpshared", attr, 1)).toBe(0);
  expect(call("_pthread_condattr_getpshared", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(1);
  expect(call("_pthread_condattr_setpshared", attr, 7)).toBe(EINVAL);
  expect(call("_pthread_rwlockattr_getpshared", attr, out)).toBe(EINVAL);
  call("_pthread_rwlockattr_init", attr);
  expect(call("_pthread_rwlockattr_getpshared", attr, out)).toBe(0);
  expect(read32(cpu, out)).toBe(2);
  expect(call("_pthread_rwlockattr_destroy", attr)).toBe(0);
});

test("thread identity reports the main stack, names, cancel state and concurrency", async () => {
  const { cpu, heap, threads, call } = await fixture();
  const self = threads.control.current.pointer,
    buffer = heap.zero(128),
    out = heap.zero(8);
  expect(call("_pthread_get_stackaddr_np", self)).toBe(GuestLayout.StackTop);
  expect(call("_pthread_get_stacksize_np", self)).toBe(
    GuestLayout.StackTop - GuestLayout.StackBottom,
  );
  expect(call("_pthread_is_threaded_np")).toBe(0);
  const port = Number(call("_pthread_mach_thread_np", self));
  expect(port).not.toBe(self);
  expect(call("_pthread_from_mach_thread_np", port)).toBe(self);
  expect(call("_pthread_from_mach_thread_np", port + 98)).toBe(0);
  expect(threads.exists(99)).toBe(false);
  expect(threads.running()).toBe(false);
  const spawned = threads.spawnDetached(0x1000, []);
  expect(threads.exists(spawned)).toBe(true);
  expect(threads.running()).toBe(true);
  expect(call("_pthread_setname_np", heap.string("render"))).toBe(0);
  expect(call("_pthread_getname_np", self, buffer, 128)).toBe(0);
  expect(cpu.read(buffer, 7)).toEqual(new TextEncoder().encode("render\0"));
  expect(call("_pthread_getname_np", 99, buffer, 128)).toBe(ESRCH);
  expect(call("_pthread_setcancelstate", 0, out)).toBe(0);
  expect(read32(cpu, out)).toBe(1);
  expect(call("_pthread_setcancelstate", 5, out)).toBe(EINVAL);
  expect(call("_pthread_setcanceltype", 0, out)).toBe(0);
  expect(read32(cpu, out)).toBe(2);
  expect(call("_pthread_setconcurrency", -1)).toBe(EINVAL);
  expect(call("_pthread_setconcurrency", 4)).toBe(0);
  expect(call("_pthread_getconcurrency")).toBe(4);
});

test("a timed condition wait never ends before the time the guest asked for", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { cpu, heap, threads } = await fixture();
  const [mutex, condition, deadline] = [heap.zero(64), heap.zero(64), heap.zero(8)];
  const run = (name: string, ...args: number[]) =>
    new Map(Object.entries(threads.funcs)).get(name)?.((index) => args[index] ?? 0);
  // The guest reads 10.000 s when it can already be 10.0009 s, and adds 5 ms.
  vi.setSystemTime(10_000);
  write32(cpu, deadline, 10);
  write32(cpu, deadline + 4, 5_000_000);
  run("_pthread_mutex_init", mutex, 0);
  run("_pthread_mutex_lock", mutex);
  const wait = run("_pthread_cond_timedwait", condition, mutex, deadline);
  if (typeof wait !== "object" || !wait || !("wait" in wait)) throw new Error("It did not wait");
  vi.setSystemTime(10_005);
  expect(wait.wait()).toBeUndefined();
  vi.setSystemTime(10_006);
  expect(wait.wait()).toBe(ETIMEDOUT);
});
