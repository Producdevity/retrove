import { afterEach, expect, test, vi } from "vite-plus/test";
import { dispatchTime } from "./delayed-blocks";
import { dispatchHarness } from "./dispatch-harness";

const words = (value: bigint): [number, number] => [
  Number(value & 0xffff_ffffn),
  Number(value >> 32n),
];
afterEach(() => {
  vi.restoreAllMocks();
});

async function timer(h: ReturnType<typeof dispatchHarness>) {
  const source = Number(
    await h.call(
      "_dispatch_source_create",
      h.data("__dispatch_source_type_timer"),
      0,
      0,
      h.globalQueue(),
    ),
  );
  return source;
}

test("a timer source stays quiet until resumed, then fires its handler on its interval", async () => {
  const h = dispatchHarness();
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  const source = await timer(h);
  let fired = 0;
  await h.call(
    "_dispatch_source_set_event_handler",
    source,
    h.block(() => ++fired),
  );
  await h.call(
    "_dispatch_source_set_timer",
    source,
    0,
    ...words(dispatchTime(0n, 10_000_000n)),
    ...words(10_000_000n),
    0,
    0,
  );
  now.mockReturnValue(1011);
  await h.dispatch.pollMain();
  expect(h.workers).toHaveLength(0);
  await h.call("_dispatch_resume", source);
  now.mockReturnValue(1030);
  await h.dispatch.pollMain();
  await h.runWorker();
  expect(fired).toBe(1);
  expect(await h.call("_dispatch_source_testcancel", source)).toBe(0);
});

test("cancelling a source runs the cancel handler and stops further events", async () => {
  const h = dispatchHarness();
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  const source = await timer(h);
  const order: string[] = [];
  await h.call(
    "_dispatch_source_set_event_handler",
    source,
    h.block(() => order.push("event")),
  );
  await h.call(
    "_dispatch_source_set_cancel_handler",
    source,
    h.block(() => order.push("cancel")),
  );
  await h.call(
    "_dispatch_source_set_timer",
    source,
    0,
    ...words(dispatchTime(0n, 1_000_000n)),
    ...words(1_000_000n),
    0,
    0,
  );
  await h.call("_dispatch_resume", source);
  await h.call("_dispatch_source_cancel", source);
  expect(await h.call("_dispatch_source_testcancel", source)).toBe(1);
  now.mockReturnValue(1100);
  await h.dispatch.pollMain();
  while (h.workers.length) await h.runWorker();
  expect(order).toEqual(["cancel"]);
});

test("a data-add source accumulates merged values until its handler reads them", async () => {
  const h = dispatchHarness();
  const source = Number(
    await h.call(
      "_dispatch_source_create",
      h.data("__dispatch_source_type_data_add"),
      0,
      0,
      h.globalQueue(),
    ),
  );
  const seen: unknown[] = [];
  await h.call(
    "_dispatch_source_set_event_handler",
    source,
    h.block(() => seen.push(h.call("_dispatch_source_get_data", source))),
  );
  await h.call("_dispatch_resume", source);
  await h.call("_dispatch_source_merge_data", source, 3);
  await h.call("_dispatch_source_merge_data", source, 4);
  await h.dispatch.pollMain();
  while (h.workers.length) await h.runWorker();
  expect(seen).toEqual([7]);
});

test("a source of an unsupported type is not created", async () => {
  const h = dispatchHarness();
  expect(await h.call("_dispatch_source_create", 0x1234, 0, 0, h.globalQueue())).toBe(0);
});

test("releasing the last reference runs the finalizer and frees the queue label", async () => {
  const h = dispatchHarness();
  const queue = Number(await h.call("_dispatch_queue_create", h.string("fin"), 0));
  const finalizer = h.guestFunction();
  await h.call("_dispatch_set_context", queue, 0x4242);
  await h.call("_dispatch_set_finalizer_f", queue, finalizer);
  expect(await h.call("_dispatch_get_context", queue)).toBe(0x4242);
  await h.call("_dispatch_retain", queue);
  await h.call("_dispatch_release", queue);
  await h.dispatch.pollMain();
  expect(h.calls.filter((entry) => entry.fn === finalizer)).toHaveLength(0);
  await h.call("_dispatch_release", queue);
  await h.dispatch.pollMain();
  expect(h.calls.filter((entry) => entry.fn === finalizer).map((entry) => entry.args)).toEqual([
    [0x4242],
  ]);
});

test("queue specific values are found through the target chain and their destructor runs on replacement", async () => {
  const h = dispatchHarness();
  const parent = Number(await h.call("_dispatch_queue_create", h.string("parent"), 0));
  const child = Number(await h.call("_dispatch_queue_create", h.string("child"), 0));
  await h.call("_dispatch_set_target_queue", child, parent);
  const destructor = h.guestFunction();
  await h.call("_dispatch_queue_set_specific", parent, 0x10, 0xaa, destructor);
  expect(await h.call("_dispatch_queue_get_specific", parent, 0x10)).toBe(0xaa);
  expect(await h.call("_dispatch_queue_get_specific", child, 0x10)).toBe(0);
  let seen = -1;
  await h.call(
    "_dispatch_async",
    child,
    h.block(() => {
      seen = Number(h.call("_dispatch_get_specific", 0x10));
    }),
  );
  await h.runWorker();
  expect(seen).toBe(0xaa);
  await h.call("_dispatch_queue_set_specific", parent, 0x10, 0xbb, destructor);
  expect(h.calls.filter((entry) => entry.fn === destructor).map((entry) => entry.args)).toEqual([
    [0xaa],
  ]);
});
