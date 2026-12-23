import { expect, test, vi } from "vite-plus/test";
import type { HostResult } from "../../objc/host";
import { fixture } from "./test-host";

test("cancelled operations finish without invoking main; starting a finished operation is harmless", async () => {
  const x = fixture(),
    operation = x.make("NSOperation"),
    main = vi.fn();
  x.host.method("NSOperation", false, "main", main);
  await x.host.send(operation, "cancel");
  await x.host.send(operation, "start");
  await x.host.send(operation, "start");
  expect(main).not.toHaveBeenCalled();
  expect(await x.host.send(operation, "isCancelled")).toBe(1);
  expect(await x.host.send(operation, "isExecuting")).toBe(0);
  expect(await x.host.send(operation, "isFinished")).toBe(1);
});
test("suspended serial queues honor dependencies and retain operations until they finish", async () => {
  const x = fixture(),
    queue = x.make("NSOperationQueue"),
    first = x.make("NSOperation"),
    second = x.make("NSOperation"),
    order: number[] = [];
  x.host.method("NSOperation", false, "main", (self) => {
    order.push(self);
  });
  await x.host.send(queue, "setMaxConcurrentOperationCount:", [1]);
  await x.host.send(queue, "setSuspended:", [1]);
  await x.host.send(second, "addDependency:", [first]);
  await x.host.send(queue, "addOperation:", [second]);
  await x.host.send(queue, "addOperation:", [first]);
  expect(x.jobs).toHaveLength(0);
  await x.host.send(queue, "setSuspended:", [0]);
  expect(x.jobs).toHaveLength(1);
  await x.flush();
  expect(order).toEqual([first, second]);
  expect(await x.host.send(queue, "operationCount")).toBe(0);
  expect(x.release).toHaveBeenCalledWith(first);
  expect(x.release).toHaveBeenCalledWith(second);
});
test("an asynchronous subclass stays active after start returns until its own finished getter changes", async () => {
  const x = fixture();
  let finished = false;
  x.host.hostClass("AsyncOperation", "NSOperation");
  const queue = x.make("NSOperationQueue"),
    operation = x.make("AsyncOperation"),
    next = x.make("NSOperation");
  x.host.method("AsyncOperation", false, "start", () => {});
  x.host.method("AsyncOperation", false, "isFinished", () => Number(finished));
  await x.host.send(queue, "setMaxConcurrentOperationCount:", [1]);
  await x.host.send(queue, "addOperation:", [operation]);
  await x.host.send(queue, "addOperation:", [next]);
  await x.flush();
  expect(await x.host.send(queue, "operationCount")).toBe(2);
  finished = true;
  await x.operations.changed(operation);
  await x.flush();
  expect(await x.host.send(queue, "operationCount")).toBe(0);
});
test("main-queue operations execute on the main pump rather than a worker", async () => {
  const x = fixture(),
    queue = x.operations.main(),
    operation = x.make("NSOperation"),
    main = vi.fn();
  x.host.method("NSOperation", false, "main", main);
  await x.host.send(queue, "addOperation:", [operation]);
  await x.operations.pump(false);
  expect(main).not.toHaveBeenCalled();
  expect(x.jobs).toHaveLength(0);
  await x.operations.pump(true);
  expect(main).toHaveBeenCalledTimes(1);
  expect(await x.host.send(queue, "operationCount")).toBe(0);
});
test("invocation operations preserve arguments and object results without retaining a void return register", async () => {
  const x = fixture();
  x.host.hostClass("Target", "NSObject");
  const target = x.make("Target"),
    operation = x.make("NSInvocationOperation"),
    invoke = vi.fn(() => 456);
  x.host.method("Target", false, "123", invoke);
  await x.host.send(operation, "initWithTarget:selector:object:", [target, 123, 789]);
  await x.host.send(operation, "start");
  expect(invoke).toHaveBeenCalled();
  expect(await x.host.send(operation, "result")).toBe(456);
  await x.host.send(operation, "dealloc");
  expect(x.release).toHaveBeenCalledWith(target);
  expect(x.release).toHaveBeenCalledWith(789);
  expect(x.release).toHaveBeenCalledWith(456);
  const other = x.make("NSInvocationOperation");
  x.types.set(`${target}:123`, "v");
  x.retain.mockClear();
  await x.host.send(other, "initWithTarget:selector:object:", [target, 123, 0]);
  await x.host.send(other, "start");
  expect(x.retain).not.toHaveBeenCalledWith(456);
  await expect(x.host.send(other, "result")).rejects.toThrow("VoidResultException");
});
test("block operations run every execution block, then the completion block once", async () => {
  const x = fixture();
  const operation = x.make("NSBlockOperation");
  await x.host.send(operation, "init");
  await x.host.send(operation, "addExecutionBlock:", [7001]);
  await x.host.send(operation, "addExecutionBlock:", [7002]);
  await x.host.send(operation, "setCompletionBlock:", [7003]);
  await x.host.send(operation, "start");
  expect(x.called).toEqual([7001, 7002, 7003]);
  expect(await x.host.send(operation, "completionBlock")).toBe(0);
  await expect(x.host.send(operation, "addExecutionBlock:", [7004])).rejects.toThrow(
    "executing or finished",
  );
  await x.host.send(operation, "dealloc");
  expect(x.copied.size).toBe(0);
});
test("addOperationWithBlock: and addOperations:waitUntilFinished: queue block operations", async () => {
  const x = fixture(),
    queue = x.make("NSOperationQueue"),
    other = x.make("NSOperation");
  await x.host.send(queue, "addOperationWithBlock:", [8001]);
  const add = x.waits.get("NSOperationQueue:addOperations:waitUntilFinished:");
  if (!add) throw new Error("missing wait method");
  const list = x.host.array([other]);
  const waiting = await add(queue, (index) => [list, 1][index] ?? 0);
  expect(waiting.wait()).toBeUndefined();
  await x.flush();
  expect(waiting.wait()).toBe(0);
  expect(x.called).toEqual([8001]);
  const name = x.make("NSObject");
  x.host.method("NSObject", false, "copy", (self) => self);
  await x.host.send(queue, "setName:", [name]);
  expect(await x.host.send(queue, "name")).toBe(name);
});

test("currentQueue is the main queue on the main thread and the starting queue in a worker", async () => {
  const x = fixture(),
    queue = x.make("NSOperationQueue"),
    queueClass = x.classes.get("NSOperationQueue") ?? 0;
  expect(await x.host.send(queueClass, "currentQueue")).toBe(
    await x.host.send(queueClass, "mainQueue"),
  );
  const seen: HostResult[] = [];
  const operation = x.make("NSOperation");
  x.host.method("NSOperation", false, "main", async () => {
    seen.push(await x.host.send(queueClass, "currentQueue"));
  });
  await x.host.send(queue, "init");
  await x.host.send(queue, "addOperation:", [operation]);
  x.running.thread = 2;
  await x.flush();
  expect(seen).toEqual([queue]);
  expect(await x.host.send(queueClass, "currentQueue")).toBe(0);
});
