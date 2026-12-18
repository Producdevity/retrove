import { afterEach, expect, test, vi } from "vite-plus/test";
import { dispatchTime } from "./delayed-blocks";
import { dispatchHarness, waitPoll } from "./dispatch-harness";

const FOREVER = [0xffff_ffff, 0xffff_ffff] as const;
const TIMED_OUT = 49;
const words = (value: bigint): [number, number] => [
  Number(value & 0xffff_ffffn),
  Number(value >> 32n),
];
afterEach(() => {
  vi.restoreAllMocks();
});

test("a group notifies after every block it ran, and wait follows the group's state", async () => {
  const h = dispatchHarness();
  const queue = h.globalQueue();
  const group = Number(await h.call("_dispatch_group_create"));
  const order: string[] = [];
  await h.call(
    "_dispatch_group_async",
    group,
    queue,
    h.block(() => order.push("a")),
  );
  await h.call(
    "_dispatch_group_async",
    group,
    queue,
    h.block(() => order.push("b")),
  );
  await h.call(
    "_dispatch_group_notify",
    group,
    queue,
    h.block(() => order.push("notify")),
  );
  expect(await h.call("_dispatch_group_wait", group, 0, 0, 0)).toBe(TIMED_OUT);
  const wait = waitPoll(await h.call("_dispatch_group_wait", group, 0, ...FOREVER));
  expect(wait()).toBeUndefined();
  await h.runWorker();
  await h.runWorker();
  expect(wait()).toBe(0);
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(order).toEqual(["a", "b", "notify"]);
  expect(await h.call("_dispatch_group_wait", group, 0, 0, 0)).toBe(0);
});

test("enter and leave keep a group open, and notify on an empty group runs at once", async () => {
  const h = dispatchHarness();
  const queue = h.globalQueue();
  const group = Number(await h.call("_dispatch_group_create"));
  const fn = h.guestFunction();
  await h.call("_dispatch_group_enter", group);
  await h.call("_dispatch_group_notify_f", group, queue, 0xabc, fn);
  expect(h.workers).toHaveLength(0);
  await h.call("_dispatch_group_leave", group);
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(h.calls.at(-1)?.args).toEqual([0xabc]);
  await h.call("_dispatch_group_notify_f", group, queue, 0xdef, fn);
  expect(h.workers).toHaveLength(1);
  expect(() => h.call("_dispatch_group_leave", group)).toThrow("Unbalanced");
});

test("a group wait with a timeout gives up after the deadline", async () => {
  const h = dispatchHarness();
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  const group = Number(await h.call("_dispatch_group_create"));
  await h.call("_dispatch_group_enter", group);
  const timeout = words(dispatchTime(0n, 5_000_000n));
  const wait = waitPoll(await h.call("_dispatch_group_wait", group, 0, ...timeout));
  expect(wait()).toBeUndefined();
  now.mockReturnValue(1006);
  expect(wait()).toBe(TIMED_OUT);
});

test("a semaphore blocks waiters until signalled and reports timeouts", async () => {
  const h = dispatchHarness();
  expect(await h.call("_dispatch_semaphore_create", -1)).toBe(0);
  const semaphore = Number(await h.call("_dispatch_semaphore_create", 1));
  expect(await h.call("_dispatch_semaphore_wait", semaphore, 0, ...FOREVER)).toBe(0);
  expect(await h.call("_dispatch_semaphore_wait", semaphore, 0, 0, 0)).toBe(TIMED_OUT);
  const wait = waitPoll(await h.call("_dispatch_semaphore_wait", semaphore, 0, ...FOREVER));
  expect(wait()).toBeUndefined();
  expect(await h.call("_dispatch_semaphore_signal", semaphore)).toBe(1);
  expect(wait()).toBe(0);
  expect(await h.call("_dispatch_semaphore_signal", semaphore)).toBe(0);
});

test("dispatch_apply runs every iteration with its index and returns when all finished", async () => {
  const h = dispatchHarness();
  const fn = h.guestFunction();
  const wait = waitPoll(await h.call("_dispatch_apply_f", 6, h.globalQueue(), 0x77, fn));
  expect(h.workers).toHaveLength(4);
  expect(wait()).toBeUndefined();
  while (h.workers.length) await h.runWorker();
  expect(wait()).toBe(0);
  expect(h.calls.map((entry) => entry.args).sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0))).toEqual(
    [0, 1, 2, 3, 4, 5].map((index) => [0x77, index]),
  );
  expect(await h.call("_dispatch_apply_f", 0, h.globalQueue(), 0, fn)).toBe(0);
});

test("dispatch_apply on a serial queue runs the iterations in order", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("serial"), 0));
  const seen: number[] = [];
  const wait = waitPoll(
    await h.call(
      "_dispatch_apply",
      5,
      queue,
      h.block((_block, index) => seen.push(Number(index))),
    ),
  );
  while (h.workers.length) await h.runWorker();
  expect(wait()).toBe(0);
  expect(seen).toEqual([0, 1, 2, 3, 4]);
});

test("dispatch_once_f runs its function once", async () => {
  const h = dispatchHarness();
  const predicate = h.string("\0\0\0\0");
  const fn = h.guestFunction();
  await h.call("_dispatch_once_f", predicate, 0x55, fn);
  await h.call("_dispatch_once_f", predicate, 0x55, fn);
  expect(h.calls).toHaveLength(1);
  expect(h.calls[0]?.args).toEqual([0x55]);
});

test("dispatch_after_f waits for its time, then runs on the queue", async () => {
  const h = dispatchHarness();
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  const when = words(dispatchTime(0n, 10_000_000n));
  await h.call("_dispatch_after_f", ...when, h.globalQueue(), 0x99, h.guestFunction());
  await h.dispatch.pollMain();
  expect(h.workers).toHaveLength(0);
  now.mockReturnValue(1011);
  expect(h.dispatch.hasPendingMain()).toBe(true);
  await h.dispatch.pollMain();
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(h.calls.at(-1)?.args).toEqual([0x99]);
});

test("dispatch_walltime encodes wall-clock instants as negated nanoseconds", async () => {
  const h = dispatchHarness();
  const spec = h.heap.zero(8);
  h.cpu.write(spec, new Uint8Array([0xe8, 0x03, 0, 0, 0xf4, 0x01, 0, 0]));
  const result = await h.call("_dispatch_walltime", spec, 0, 2_000_000_000, 0);
  expect(BigInt.asUintN(64, -(typeof result === "bigint" ? result : 0n))).toBe(
    1000n * 1_000_000_000n + 500n + 2_000_000_000n,
  );
});
