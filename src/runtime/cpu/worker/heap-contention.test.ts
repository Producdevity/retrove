import { Worker } from "node:worker_threads";
import { beforeAll, expect, test, vi } from "vite-plus/test";
import { GuestLayout } from "../../memory/guest-layout";
import { Heap } from "../../memory/guest-memory";
import { HeapReserve } from "./heap-cache";
import { bundleNodeWorker } from "./testing/node-port";
import type { HeapWorkload } from "./testing/heap-workload";

const BYTES = 0x40_0000;
const MAIN_ID = 9;

let bundle = "";
beforeAll(async () => {
  bundle = await bundleNodeWorker(
    new URL("./testing/heap-workload.ts", import.meta.url),
    "serveHeapWorkload",
  );
}, 60_000);

function run(work: HeapWorkload): { readonly done: Promise<void>; readonly worker: Worker } {
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(bundle)}`));
  const done = new Promise<void>((resolve, reject) => {
    worker.on("message", (message: { done?: boolean; error?: string }) => {
      if (message.done) resolve();
      else reject(new Error(message.error));
    });
    worker.on("error", reject);
  });
  worker.postMessage(work);
  return { done, worker };
}

test("two workers allocate, free and pass blocks to each other while the main thread allocates too", async () => {
  const memory = new SharedArrayBuffer(BYTES),
    bytes = new Uint8Array(memory),
    base = GuestLayout.HeapBase;
  const heap = new Heap({
    read: (address, size) => bytes.slice(address - base, address - base + size),
    write: (address, data) => bytes.set(data, address - base),
    map: () => undefined,
  });
  const marks = new Int32Array(memory),
    mark = (address: number) => (address - base) / 4;
  const producer = new HeapReserve(heap),
    consumer = new HeapReserve(heap);
  producer.service();
  consumer.service();
  const mailbox = new SharedArrayBuffer(64),
    rounds = 20_000,
    shared = { memory, base, mailbox, rounds };
  const threads = [
    run({ ...shared, cache: producer.buffer, producer: true, id: 1 }),
    run({ ...shared, cache: consumer.buffer, producer: false, id: 2 }),
  ];
  const wait = vi.spyOn(Atomics, "wait");
  let finished = false;
  const all = Promise.all(threads.map((thread) => thread.done)).finally(() => {
    finished = true;
  });
  try {
    while (!finished) {
      producer.service();
      consumer.service();
      for (const size of [16, 40, 300]) {
        const block = heap.alloc(size);
        expect(Atomics.compareExchange(marks, mark(block), 0, MAIN_ID)).toBe(0);
        Atomics.store(marks, mark(block), 0);
        heap.free(block);
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    await all;
    expect(wait).not.toHaveBeenCalled();
    expect(producer.misses + consumer.misses).toBeGreaterThan(0);
    producer.reclaim();
    consumer.reclaim();
    expect(heap.live.size).toBe(0);
    expect(heap.next - base).toBeLessThan(BYTES / 4);
  } finally {
    wait.mockRestore();
    for (const thread of threads) await thread.worker.terminate();
  }
}, 60_000);
