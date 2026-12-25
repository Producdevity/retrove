import { expect, test, vi } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { Heap } from "../../memory/guest-memory";
import { threadImports } from "../threads/threads";
import { endingBy } from "../threads/timed-wait";
import { GuestWaits } from "./guest-waits";

const RETURN = 0x2000;

test("a sleep about to end waits for the page's next turn, a longer one for a timer", async () => {
  const cpu = await createCPU();
  cpu.map(RETURN, 4096, 5);
  const threads = threadImports(cpu, new Heap(cpu), RETURN),
    yieldToBrowser = vi.fn(async (_turn?: Promise<void>) => undefined);
  const waits = new GuestWaits(
    { cpu, threads, service: () => undefined, yieldToBrowser },
    [],
    undefined,
  );
  const turns = async (milliseconds: number): Promise<boolean> => {
    let polls = 0;
    yieldToBrowser.mockClear();
    await waits.block(endingBy(() => (polls++ ? 0 : undefined), performance.now() + milliseconds));
    return yieldToBrowser.mock.calls[0]?.[0] instanceof Promise;
  };
  expect(await turns(1)).toBe(true);
  expect(await turns(1000)).toBe(false);
  threads.close();
  cpu.close();
});
