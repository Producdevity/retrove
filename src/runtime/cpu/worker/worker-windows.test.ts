import { afterEach, beforeAll, expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu, type OwnCpuOptions } from "../own/own-cpu";
import { Code, Header, image, lostInLoops, shortenedWindow, thumbWords } from "../own/test-host";
import { PROFILE_VERSION } from "../translation/translation-profile";
import { bundleNodeWorker, nodeExecutionPort } from "./testing/node-port";
import { configureWorkerThreads } from "./worker-host";

const Return = 0x10_0000;
const Stack = 0x11_0000;

let bundle = "";
beforeAll(async () => {
  bundle = await bundleNodeWorker(
    new URL("./execution-core.ts", import.meta.url),
    "serveExecution",
  );
}, 60_000);
afterEach(() => {
  vi.unstubAllGlobals();
  configureWorkerThreads({ place: () => false });
});

/** A CPU, and `place` for a thread of it on an execution worker with r1 = r2 = 7 and r3 = `turns`. */
function start(halves: readonly number[], turns: number, options?: OwnCpuOptions) {
  vi.stubGlobal("crossOriginIsolated", true);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) =>
      key === "retrove.sharedMemory" || key === "retrove.workerThreads" ? "on" : null,
  });
  configureWorkerThreads({ place: () => true, spawn: () => nodeExecutionPort(bundle) });
  const words = thumbWords(halves),
    cpu = new OwnCpu(ExecutionBudget.Blocks, options);
  cpu.map(Header, Math.ceil((4 * words.length) / 0x1000 + 1) * 0x1000);
  cpu.map(Return, 0x1000);
  cpu.map(Stack, 0x1000);
  cpu.write(Header, image(words));
  const place = (pc = Code | 1, r0 = 0) => {
    const thread = cpu.workers?.place({
      id: 2,
      pc,
      args: [r0, 7, 7, turns],
      sp: Stack + 0x1000,
      pointer: 0,
      returnAddress: Return,
    });
    if (!thread) throw new Error("The thread was not placed");
    return thread;
  };
  return { cpu, place };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Serves `thread` until it ends; the CPU then holds its registers. */
async function finish(thread: ReturnType<ReturnType<typeof start>["place"]>, exit = thread.take()) {
  while (!exit) {
    await tick();
    exit = thread.take();
  }
  thread.enter(exit.pc);
}

async function run(halves: readonly number[], turns: number) {
  const { cpu, place } = start(halves, turns);
  try {
    const thread = place();
    await finish(thread);
    const moved = [cpu.getReg(1), cpu.getReg(2)];
    thread.finish();
    return { moved, translated: cpu.translation.wasmBytes, requests: thread.codeRequests };
  } finally {
    cpu.close();
  }
}

test.each(lostInLoops)(
  "a loop on a worker recovers %s once",
  async (_, halves, r1, r2) => {
    const few = await run(halves, 3);
    expect(few.moved).toEqual([r1, r2]);
    // Neither translations nor requests for them grow with the turns.
    expect(await run(halves, 1000)).toEqual(few);
  },
  30_000,
);

test("a loop on a worker goes on when its function translates again in the background", async () => {
  const [, halves = []] = lostInLoops[2] ?? [],
    { cpu, place } = start(halves, 1000, {
      profile: { version: PROFILE_VERSION, functions: [Code | 1], entries: [] },
    });
  try {
    cpu.tier.note(Code | 1);
    while (!cpu.translation.batches) await tick();
    const thread = place();
    let exit = thread.take();
    // Every turn leaves at the move, which only a window runs, until the function knows it.
    while (thread.codeRequests < 6) {
      expect(cpu.translation.batches).toBe(1);
      exit = thread.take();
    }
    while (cpu.translation.batches < 2) await tick();
    await finish(thread, exit);
    expect(cpu.getReg(1)).toBe(0x1234);
    thread.finish();
  } finally {
    cpu.close();
  }
}, 30_000);

test("a flush drops all of a window that translated again on a worker", async () => {
  const { halves, calls } = shortenedWindow();
  /** Runs `calls` and returns the bytes translated by the time the window is shortened. */
  const run = async (codeBudget?: number) => {
    const { cpu, place } = start(halves, 0, { codeBudget }),
      translated: number[] = [];
    try {
      for (const { pc, r0, r1 } of calls) {
        const thread = place(pc, r0);
        await finish(thread);
        expect(cpu.getReg(1)).toBe(r1);
        thread.finish();
        translated.push(cpu.translation.wasmBytes);
      }
      return { bytes: translated[2] ?? 0, flushes: cpu.translation.flushes };
    } finally {
      cpu.close();
    }
  };
  const { bytes, flushes } = await run();
  expect(flushes).toBe(0);
  expect((await run(bytes - 1)).flushes).toBe(1);
}, 30_000);
