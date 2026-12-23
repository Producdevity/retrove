import { afterEach, beforeAll, expect, test, vi } from "vite-plus/test";
import { GuestLayout } from "../../memory/guest-layout";
import { Heap } from "../../memory/guest-memory";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu } from "../own/own-cpu";
import { bundleNodeWorker, nodeExecutionPort } from "./testing/node-port";
import { configureWorkerThreads, type WorkerThreads } from "./worker-host";

const Guest = {
  Churn: 0x10000,
  Allocate: 0x10100,
  Release: 0x10200,
  Data: 0x20000,
  Malloc: 0x30000,
  Free: 0x30400,
  Return: 0x40000,
  Stack: 0x50000,
  Page: 0x1000,
} as const;
/** Generous, so a slow machine does not fail a test: only a thread that hangs reaches it. */
const TimeoutMs = 240_000;
/** r0 = n: n times, malloc(24) then free it. */
const Churn = [
  0xe92d4010, // push {r4, lr}
  0xe1a04000, // mov r4, r0
  0xe3a00018, // 1: mov r0, #24
  0xe3a0c803, // mov r12, #0x30000 (malloc)
  0xe12fff3c, // blx r12
  0xe3a0cbc1, // mov r12, #0x30400 (free)
  0xe12fff3c, // blx r12
  0xe2544001, // subs r4, r4, #1
  0x1afffff8, // bne 1b
  0xe8bd8010, // pop {r4, pc}
];
/** r0 = n, r1 = array: stores n results of malloc(24) into the array. */
const Allocate = [
  0xe92d4030, // push {r4, r5, lr}
  0xe1a04000, // mov r4, r0
  0xe1a05001, // mov r5, r1
  0xe3a00018, // 1: mov r0, #24
  0xe3a0c803, // mov r12, #0x30000 (malloc)
  0xe12fff3c, // blx r12
  0xe4850004, // str r0, [r5], #4
  0xe2544001, // subs r4, r4, #1
  0x1afffff9, // bne 1b
  0xe8bd8030, // pop {r4, r5, pc}
];
/** r0 = n, r1 = array: frees the n pointers in the array. */
const Release = [
  0xe92d4030, // push {r4, r5, lr}
  0xe1a04000, // mov r4, r0
  0xe1a05001, // mov r5, r1
  0xe4950004, // 1: ldr r0, [r5], #4
  0xe3a0cbc1, // mov r12, #0x30400 (free)
  0xe12fff3c, // blx r12
  0xe2544001, // subs r4, r4, #1
  0x1afffffa, // bne 1b
  0xe8bd8030, // pop {r4, r5, pc}
];

function words(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(4 * values.length),
    view = new DataView(bytes.buffer);
  values.forEach((value, k) => view.setUint32(4 * k, value, true));
  return bytes;
}

let bundle = "";
beforeAll(async () => {
  bundle = await bundleNodeWorker(
    new URL("./serve-execution.ts", import.meta.url),
    "serveExecution",
  );
}, TimeoutMs);
afterEach(() => {
  vi.unstubAllGlobals();
  configureWorkerThreads({ place: () => false });
});

function machine(cached: boolean) {
  vi.stubGlobal("crossOriginIsolated", true);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) =>
      key === "retrove.sharedMemory" || key === "retrove.workerThreads" ? "on" : null,
  });
  configureWorkerThreads({ place: () => true, spawn: () => nodeExecutionPort(bundle) });
  const cpu = new OwnCpu(ExecutionBudget.Blocks);
  const workers = cpu.workers;
  if (!workers) throw new Error("Worker threads are off");
  for (const [address, permissions] of [
    [Guest.Churn, 5],
    [Guest.Data, 3],
    [Guest.Malloc, 5],
    [Guest.Return, 5],
    [Guest.Stack, 3],
  ] as const)
    cpu.map(address, Guest.Page, permissions);
  cpu.write(Guest.Churn, words(Churn));
  cpu.write(Guest.Allocate, words(Allocate));
  cpu.write(Guest.Release, words(Release));
  cpu.trapRange(Guest.Malloc, Guest.Malloc + Guest.Page - 1, () => {});
  const heap = new Heap(cpu);
  workers.localGates = () => [
    [Guest.Malloc, "_malloc"],
    [Guest.Free, "_free"],
  ];
  if (cached) workers.heap = heap;
  return { cpu, workers, heap };
}

/**
 * Runs a worker thread to its end, answering forwarded malloc and free from the main heap. The
 * cache is topped up while the worker waits for an answer, so how often it runs dry does not depend
 * on how fast this thread notices.
 */
async function run(
  cpu: OwnCpu,
  workers: WorkerThreads,
  heap: Heap,
  pc: number,
  args: readonly number[],
): Promise<void> {
  const thread = workers.place({
    id: 2,
    pc,
    args,
    sp: Guest.Stack + Guest.Page,
    pointer: 0,
    returnAddress: Guest.Return,
  });
  if (!thread) throw new Error("The thread was not placed");
  let exited = false;
  const service = (): boolean => {
    const request = thread.take();
    if (!request) return false;
    workers.serviceHeap();
    if (request.exit) {
      thread.finish();
      exited = true;
      return true;
    }
    const saved = cpu.saveState();
    thread.enter(request.pc);
    const lr = cpu.getReg(14);
    if (request.pc === Guest.Malloc) cpu.setReg(0, heap.alloc(cpu.getReg(0)));
    else heap.free(cpu.getReg(0));
    thread.leave(lr);
    cpu.restoreState(saved);
    thread.resume();
    return true;
  };
  while (!exited)
    await workers.idle(new Promise((resolve) => setTimeout(resolve, 10)), async () => {
      workers.acknowledge();
      workers.serviceHeap();
      while (service());
      await Promise.resolve();
    });
}

test.each([
  [false, 100],
  [true, 2000],
])(
  "malloc and free round trips with the heap cache %s",
  async (cached, pairs) => {
    const { cpu, workers, heap } = machine(cached);
    try {
      await run(cpu, workers, heap, Guest.Churn, [pairs]);
      const { hostCalls, localCalls, heapMisses } = workers.statistics();
      if (cached) {
        expect(hostCalls).toBeLessThan(pairs / 20);
        expect(hostCalls).toBe(heapMisses);
        expect(localCalls + hostCalls).toBe(2 * pairs);
      } else expect(hostCalls).toBe(2 * pairs);
      expect(heap.live.size).toBe(0);
    } finally {
      cpu.close();
    }
  },
  TimeoutMs,
);

test(
  "blocks cross between a worker thread and the main thread in both directions",
  async () => {
    const { cpu, workers, heap } = machine(true);
    const count = 500;
    try {
      await run(cpu, workers, heap, Guest.Allocate, [count, Guest.Data]);
      const taken = Array.from({ length: count }, (_, k) => cpu.read32(Guest.Data + 4 * k));
      expect(new Set(taken).size).toBe(count);
      for (const block of taken) expect(heap.live.get(block)).toBe(32);
      for (const block of taken.slice(0, count / 2)) heap.free(block);

      const fresh = Array.from({ length: count / 2 }, () => heap.alloc(24));
      cpu.write(Guest.Data, words([...fresh, ...taken.slice(count / 2)]));
      await run(cpu, workers, heap, Guest.Release, [count, Guest.Data]);
      expect(heap.live.size).toBe(0);
      expect(workers.statistics().threads).toBe(2);
    } finally {
      cpu.close();
    }
  },
  TimeoutMs,
);

test(
  "an exhausted heap still answers malloc with null",
  async () => {
    const { cpu, workers, heap } = machine(true);
    const count = 50;
    try {
      expect(heap.alloc(GuestLayout.HeapLimit - GuestLayout.HeapBase - 64)).not.toBe(0);
      await run(cpu, workers, heap, Guest.Allocate, [count, Guest.Data]);
      const results = Array.from({ length: count }, (_, k) => cpu.read32(Guest.Data + 4 * k));
      expect(results).toEqual(Array(count).fill(0));
      expect(workers.statistics()).toMatchObject({ hostCalls: count, heapMisses: count });
    } finally {
      cpu.close();
    }
  },
  TimeoutMs,
);
