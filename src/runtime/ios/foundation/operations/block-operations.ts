import { Argument } from "../../objc/host";
import { ExceptionName } from "../exceptions";
import { OperationClass, type OperationHost, pointer } from "./host";
import type { OperationQueues } from "./queues";
import type { Operations } from "./state";

/** NSBlockOperation, completion blocks, names and the block conveniences of NSOperationQueue. */
export function installBlockOperations(
  host: OperationHost,
  operations: Operations,
  queues: OperationQueues,
): void {
  const base = OperationClass.Base,
    block = OperationClass.Block,
    queue = OperationClass.Queue;
  const copyName = async (value: number) => (value ? pointer(await host.send(value, "copy")) : 0);
  const blockClass = host.hostClass(block, base);
  const addBlock = async (self: number, value: number) => {
    const state = operations.get(self);
    if (!value) return host.raise(ExceptionName.InvalidArgument, "block must not be nil");
    if (state.state !== "ready")
      return host.raise(ExceptionName.InvalidArgument, "operation is executing or finished");
    state.blocks.push(await host.blocks.copy(value));
  };
  host.method(block, true, "blockOperationWithBlock:", async (cls, args) => {
    const self = pointer(await host.send(host.alloc(cls), "init"));
    await addBlock(self, args(Argument.First));
    return host.autorelease(self);
  });
  host.method(block, false, "addExecutionBlock:", (self, args) =>
    addBlock(self, args(Argument.First)),
  );
  host.method(block, false, "executionBlocks", (self) =>
    host.autorelease(host.array([...operations.get(self).blocks])),
  );
  host.method(block, false, "main", async (self) => {
    for (const value of [...operations.get(self).blocks]) await host.blocks.call(value);
  });
  host.method(base, false, "completionBlock", (self) => operations.get(self).completion);
  host.method(base, false, "setCompletionBlock:", async (self, args) => {
    const state = operations.get(self),
      previous = state.completion;
    state.completion = args(Argument.First) ? await host.blocks.copy(args(Argument.First)) : 0;
    if (previous) await host.blocks.release(previous);
  });
  host.method(base, false, "name", (self) => operations.get(self).name);
  host.method(base, false, "setName:", async (self, args) => {
    const state = operations.get(self),
      previous = state.name;
    state.name = await copyName(args(Argument.First));
    await host.release(previous);
  });
  host.method(queue, false, "name", (self) => queues.get(self).name);
  host.method(queue, false, "setName:", async (self, args) => {
    const state = queues.get(self),
      previous = state.name;
    state.name = await copyName(args(Argument.First));
    await host.release(previous);
  });
  host.method(queue, false, "addOperationWithBlock:", async (self, args) => {
    const operation = await host.send(blockClass, "blockOperationWithBlock:", [
      args(Argument.First),
    ]);
    await queues.add(self, pointer(operation));
  });
  host.waitMethod(queue, "addOperations:waitUntilFinished:", async (self, args) => {
    const added = args(Argument.First) ? host.items(args(Argument.First)) : [];
    for (const operation of added) await queues.add(self, operation);
    const wait = Boolean(args(Argument.Second));
    const state = queues.get(self);
    const queued = (operation: number) =>
      state.pending.includes(operation) || state.active.has(operation);
    return { wait: () => (!wait || !added.some(queued) ? 0 : undefined) };
  });
}
