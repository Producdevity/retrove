import { expect, test } from "vite-plus/test";
import { fixture } from "./test-host";

test("a queue lets go of a main-queue operation once when its completion block runs the queue", async () => {
  const x = fixture(),
    queue = x.operations.main(),
    [first, second] = [x.make("NSOperation"), x.make("NSOperation")];
  const held: number[] = [];
  x.during.set(9001, async () => {
    await x.host.send(queue, "addOperation:", [second]);
    await x.operations.pump(true);
    held.push(x.held(first), x.held(second));
  });
  await x.host.send(first, "setCompletionBlock:", [9001]);
  await x.host.send(queue, "addOperation:", [first]);
  await x.operations.pump(true);
  expect(held[0], "until the block has returned").toBeGreaterThan(0);
  expect(held[1]).toBe(0);
  expect([x.held(first), x.held(second)]).toEqual([0, 0]);
  expect(await x.host.send(queue, "operationCount")).toBe(0);
});
test("an operation outlives its completion block when its queue looks at it meanwhile", async () => {
  const x = fixture();
  let finished = false,
    held = 0;
  x.host.hostClass("AsyncOperation", "NSOperation");
  x.host.method("AsyncOperation", false, "start", () => {});
  x.host.method("AsyncOperation", false, "isFinished", () => Number(finished));
  const queue = x.make("NSOperationQueue"),
    operation = x.make("AsyncOperation");
  x.during.set(9002, async () => {
    await x.operations.pump(false);
    held = x.held(operation);
  });
  await x.host.send(operation, "setCompletionBlock:", [9002]);
  await x.host.send(queue, "addOperation:", [operation]);
  await x.flush();
  expect(x.held(operation)).toBe(1);
  finished = true;
  await x.operations.changed(operation);
  expect(held).toBeGreaterThan(0);
  expect(x.held(operation)).toBe(0);
});
test("two threads that set a completion block at once release each block once", async () => {
  const x = fixture(),
    operation = x.make("NSOperation"),
    released: number[] = [];
  x.host.blocks.copy = async (block) => {
    await Promise.resolve();
    return block;
  };
  x.host.blocks.release = async (block) => void released.push(block);
  await x.host.send(operation, "setCompletionBlock:", [1]);
  await Promise.all([2, 3].map((block) => x.host.send(operation, "setCompletionBlock:", [block])));
  await x.host.send(operation, "dealloc");
  expect(released.sort((left, right) => left - right)).toEqual([1, 2, 3]);
});
test("of two threads that add or start one operation at once, one is refused", async () => {
  const x = fixture(),
    queue = x.make("NSOperationQueue"),
    [added, started] = [x.make("NSOperation"), x.make("NSOperation")],
    ran: number[] = [];
  x.host.method("NSOperation", false, "main", async (self) => {
    await Promise.resolve();
    ran.push(self);
  });
  const twice = async (self: number, selector: string, args: number[]) => {
    const results = await Promise.allSettled([1, 2].map(() => x.host.send(self, selector, args)));
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  };
  await twice(queue, "addOperation:", [added]);
  await x.flush();
  await twice(started, "start", []);
  expect(ran).toEqual([added, started]);
  expect(await x.host.send(queue, "operationCount")).toBe(0);
  expect([x.held(queue), x.held(added), x.held(started)]).toEqual([0, 0, 0]);
});
