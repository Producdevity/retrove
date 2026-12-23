import { expect, test } from "vite-plus/test";
import { dispatchHarness, MAIN_THREAD_ID, waitPoll } from "./dispatch-harness";

test("a serial queue runs one block at a time in submission order", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("com.test.serial"), 0));
  expect(h.text(Number(await h.call("_dispatch_queue_get_label", queue)))).toBe("com.test.serial");
  const order: number[] = [];
  for (const id of [1, 2, 3])
    await h.call(
      "_dispatch_async",
      queue,
      h.block(() => order.push(id)),
    );
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  await h.runWorker();
  expect(order).toEqual([1, 2, 3]);
  expect(h.workers).toHaveLength(0);
});

test("blocks see their own queue as current, and the main queue on the main thread", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("q"), 0));
  const seen: number[] = [];
  const probe = () => seen.push(Number(h.call("_dispatch_get_current_queue")));
  await h.call("_dispatch_async", queue, h.block(probe));
  await h.runWorker();
  expect(seen).toEqual([queue]);
  expect(Number(h.call("_dispatch_get_current_queue"))).toBe(h.mainQueue());
  expect(h.text(Number(await h.call("_dispatch_queue_get_label", 0)))).toBe(
    "com.apple.main-thread",
  );
});

test("a concurrent queue runs blocks together but a barrier waits for them and holds back later ones", async () => {
  const h = dispatchHarness();
  const concurrent = h.data("__dispatch_queue_attr_concurrent");
  const queue = Number(await h.call("_dispatch_queue_create", h.string("c"), concurrent));
  const order: string[] = [];
  const tag = (name: string) => h.block(() => order.push(name));
  await h.call("_dispatch_async", queue, tag("a"));
  await h.call("_dispatch_async", queue, tag("b"));
  await h.call("_dispatch_barrier_async", queue, tag("barrier"));
  await h.call("_dispatch_async", queue, tag("after"));
  expect(h.workers).toHaveLength(2);
  await h.runWorker();
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(order).toEqual(["a", "b", "barrier", "after"]);
});

test("a function variant passes its context", async () => {
  const h = dispatchHarness();
  const queue = h.globalQueue();
  const fn = h.guestFunction();
  await h.call("_dispatch_async_f", queue, 0x1234, fn);
  await h.call("_dispatch_barrier_async_f", queue, 0x5678, fn);
  await h.runWorker();
  await h.runWorker();
  expect(h.calls.map((entry) => entry.args)).toEqual([[0x1234], [0x5678]]);
});

test("a suspended queue holds its blocks until it is resumed", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("s"), 0));
  await h.call("_dispatch_suspend", queue);
  await h.call("_dispatch_async", queue, h.block());
  expect(h.workers).toHaveLength(0);
  await h.call("_dispatch_resume", queue);
  expect(h.workers).toHaveLength(1);
  await expect(h.call("_dispatch_resume", queue)).rejects.toThrow("Over-resume");
});

test("dispatch_sync runs on an idle queue at once and then frees it", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("q"), 0));
  const order: string[] = [];
  await h.call(
    "_dispatch_sync",
    queue,
    h.block(() => order.push("sync")),
  );
  await h.call(
    "_dispatch_async",
    queue,
    h.block(() => order.push("async")),
  );
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(order).toEqual(["sync", "async"]);
});

test("dispatch_sync waits behind work already on a serial queue", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("q"), 0));
  await h.call("_dispatch_async", queue, h.block());
  const wait = waitPoll(await h.call("_dispatch_sync_f", queue, 1, h.guestFunction()));
  expect(wait()).toBeUndefined();
  await h.runWorker();
  expect(wait()).toBeUndefined();
  await h.runWorker();
  expect(wait()).toBe(0);
});

test("dispatch_sync to the serial queue the thread is already running would deadlock", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("com.test.owner"), 0));
  let outcome: unknown;
  const inner = h.block();
  await h.call(
    "_dispatch_async",
    queue,
    h.block(() => {
      try {
        outcome = h.call("_dispatch_sync", queue, inner);
      } catch (error) {
        outcome = error;
      }
    }),
  );
  await h.runWorker();
  expect(String(outcome)).toContain('serial queue "com.test.owner"');
  expect(() => h.call("_dispatch_sync", h.mainQueue(), h.block())).toThrow("deadlock");
});

test("main queue blocks run on the main thread, and a worker can wait for one", async () => {
  const h = dispatchHarness();
  const order: string[] = [];
  const threads: number[] = [];
  await h.call(
    "_dispatch_async",
    h.mainQueue(),
    h.block(() => {
      order.push("first");
      threads.push(h.calls.at(-1)?.thread ?? 0);
    }),
  );
  await h.call(
    "_dispatch_async",
    h.mainQueue(),
    h.block(() => order.push("second")),
  );
  expect(h.dispatch.hasPendingMain()).toBe(true);
  const wait = waitPoll(
    await h.onThread(2, () =>
      h.call(
        "_dispatch_sync",
        h.mainQueue(),
        h.block(() => order.push("sync")),
      ),
    ),
  );
  expect(wait()).toBeUndefined();
  await h.dispatch.pollMain();
  expect(order).toEqual(["first", "second", "sync"]);
  expect(threads).toEqual([MAIN_THREAD_ID]);
  expect(wait()).toBe(0);
  expect(h.dispatch.hasPendingMain()).toBe(false);
});

test("a queue with a serial target runs behind the target's other work", async () => {
  const h = dispatchHarness();
  const target = Number(await h.call("_dispatch_queue_create", h.string("target"), 0));
  const first = Number(await h.call("_dispatch_queue_create", h.string("first"), 0));
  const second = Number(await h.call("_dispatch_queue_create", h.string("second"), 0));
  await h.call("_dispatch_set_target_queue", first, target);
  await h.call("_dispatch_set_target_queue", second, target);
  const seen: number[] = [];
  const probe = () => seen.push(Number(h.call("_dispatch_get_current_queue")));
  await h.call("_dispatch_async", first, h.block(probe));
  await h.call("_dispatch_async", second, h.block(probe));
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(h.workers).toHaveLength(1);
  await h.runWorker();
  expect(seen).toEqual([first, second]);
});

test("the host runs a guest function on a queue it keeps alive", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("host"), 0));
  const fn = h.guestFunction();
  h.dispatch.retainQueue(queue);
  h.dispatch.enqueueFunction(queue, fn, [7, 8, 9]);
  await h.call("_dispatch_release", queue);
  await h.runWorker();
  expect(h.calls.map((entry) => entry.args)).toEqual([[7, 8, 9]]);
  await h.dispatch.releaseQueue(queue);
});
