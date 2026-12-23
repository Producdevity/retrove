import { afterEach, expect, test, vi } from "vite-plus/test";
import { createCPU } from "../../../cpu/cpu";
import { WorkerControl } from "../../../cpu/worker/channel";
import { ExecutionBudget } from "../../../cpu/execution-budget";
import { Heap } from "../../../memory/guest-memory";
import { threadImports } from "../../threads/threads";
import type { Step } from "../../threads/thread-types";
import { idleUntil } from "./idle-turns";

const RETURN = 0x2000;
const LONG_MS = 60_000;
const settings: Readonly<Record<string, string>> = {
  "retrove.sharedMemory": "on",
  "retrove.workerThreads": "on",
};
const nested = () => Promise.reject(new Error("no nested calls"));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("an urgent thread goes on at once when a worker's thread frees what it waits for", async () => {
  vi.stubGlobal("crossOriginIsolated", true);
  vi.stubGlobal("localStorage", { getItem: (key: string) => settings[key] ?? null });
  const sleeping = vi.spyOn(WorkerControl.prototype, "sleep"),
    cpu = await createCPU({ budget: ExecutionBudget.Blocks, cpu: "own" });
  cpu.map(RETURN, 4096, 5);
  const threads = threadImports(cpu, new Heap(cpu), RETURN);
  expect(threads.remote).toBeDefined();
  let free = false,
    ended = false;
  const step: Step = (pc) => {
    if (pc === 0x1000) return { pc: 0x1004, wait: () => (free ? 0 : undefined) };
    ended = true;
    return { done: true, value: 0 };
  };
  threads.connect({ step, nested, fault: () => Promise.reject(new Error("no faults")) });
  threads.spawnUrgent(0x1000, []);
  await threads.advance(step, nested);
  const refreshes: ((time: number) => void)[] = [],
    refreshed = new Promise<number>((resolve) => void refreshes.push(resolve));
  const service = vi.fn((milliseconds: number) => threads.advance(step, nested, milliseconds));
  const idle = idleUntil(refreshed, performance.now() + LONG_MS, threads, service);
  await vi.waitFor(() => expect(sleeping).toHaveBeenCalled());
  expect(service).not.toHaveBeenCalled();
  free = true;
  const [control] = sleeping.mock.contexts;
  if (!(control instanceof WorkerControl)) throw new Error("no worker control");
  control.ring();
  await vi.waitFor(() => expect(ended).toBe(true));
  refreshes[0]?.(1);
  expect(await idle).toBe(1);
  threads.close();
  cpu.close();
});
