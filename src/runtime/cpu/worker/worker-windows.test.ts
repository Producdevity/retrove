import { afterEach, beforeAll, expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu } from "../own/own-cpu";
import { Code, Header, image, lostInLoops, thumbWords } from "../own/test-host";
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

/** Runs Thumb code at 0x2000 on an execution worker with r3 = `turns`. */
async function run(halves: readonly number[], turns: number) {
  vi.stubGlobal("crossOriginIsolated", true);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) =>
      key === "retrove.sharedMemory" || key === "retrove.workerThreads" ? "on" : null,
  });
  configureWorkerThreads({ place: () => true, spawn: () => nodeExecutionPort(bundle) });
  const words = thumbWords(halves),
    cpu = new OwnCpu(ExecutionBudget.Blocks),
    { workers } = cpu;
  try {
    cpu.map(Header, Math.ceil((4 * words.length) / 0x1000 + 1) * 0x1000);
    cpu.map(Return, 0x1000);
    cpu.map(Stack, 0x1000);
    cpu.write(Header, image(words));
    const thread = workers?.place({
      id: 2,
      pc: Code | 1,
      args: [0, 7, 7, turns],
      sp: Stack + 0x1000,
      pointer: 0,
      returnAddress: Return,
    });
    if (!thread) throw new Error("The thread was not placed");
    let exit = thread.take();
    while (!exit) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      exit = thread.take();
    }
    thread.enter(exit.pc);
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
