import { expect, test, vi } from "vite-plus/test";
import { ThreadDeliveries } from "./thread-delivery";
import { RunLoopMode } from "./ports";
const THREAD = 7;
const TARGET = 100;
const ARGUMENT = 101;
const LOOP = 200;
const MESSAGE = {
  target: TARGET,
  selector: "work:",
  argument: ARGUMENT,
  modes: new Set<string>([RunLoopMode.Default]),
};
function fixture() {
  const send = vi.fn(async (_self: number, _selector: string, _args: number[]) => 0);
  const retain = vi.fn((pointer: number) => pointer);
  const release = vi.fn(async (_pointer: number) => {});
  return {
    send,
    retain,
    release,
    queue: new ThreadDeliveries({
      send,
      retain,
      release,
      currentThread: () => THREAD,
      covers: (_, modes, mode) => modes.has(mode),
    }),
  };
}
test("thread deliveries wait for their owning run loop and release arguments after dispatch", async () => {
  const x = fixture(),
    wait = x.queue.deliver(THREAD, MESSAGE, false);
  expect(wait).toBeUndefined();
  expect(await x.queue.pump(THREAD + 1, LOOP, RunLoopMode.Default)).toBe(false);
  expect(await x.queue.pump(THREAD, LOOP, "custom")).toBe(false);
  expect(x.send).not.toHaveBeenCalled();
  expect(x.queue.pending(THREAD, LOOP, RunLoopMode.Default)).toBe(true);
  expect(await x.queue.pump(THREAD, LOOP, RunLoopMode.Default)).toBe(true);
  expect(x.send).toHaveBeenCalledWith(TARGET, "work:", [ARGUMENT]);
  expect(x.release.mock.calls).toEqual([[TARGET], [ARGUMENT]]);
  expect(x.queue.pending(THREAD, LOOP, RunLoopMode.Default)).toBe(false);
});
test("same-thread synchronous delivery executes directly without enqueuing", async () => {
  const x = fixture();
  await x.queue.deliver(THREAD, MESSAGE, true);
  expect(x.send).toHaveBeenCalledOnce();
  expect(x.retain).not.toHaveBeenCalled();
  expect(x.queue.pending(THREAD, LOOP, RunLoopMode.Default)).toBe(false);
});
test("a delivery made during a nested run is not made again, and a thread's end drops the rest", async () => {
  const x = fixture();
  await x.queue.deliver(THREAD, MESSAGE, false);
  await x.queue.deliver(THREAD, MESSAGE, false);
  x.send.mockImplementationOnce(async () => {
    await x.queue.pump(THREAD, LOOP, RunLoopMode.Default);
    return 0;
  });
  await x.queue.pump(THREAD, LOOP, RunLoopMode.Default);
  expect(x.send).toHaveBeenCalledTimes(2);
  expect(x.release).toHaveBeenCalledTimes(4);
  await x.queue.deliver(THREAD + 1, MESSAGE, false);
  await x.queue.forget(THREAD + 1);
  expect(x.send).toHaveBeenCalledTimes(2);
  expect(x.release).toHaveBeenCalledTimes(6);
});
