import { CdClass } from "../constants";
import { invalid } from "../host";
import { MAIN_THREAD } from "../../objc/object-ownership";
import { Argument } from "../../objc/host";
import { Concurrency, type ContextState } from "../object/state";
import type { Contexts } from "./contexts";

const LABEL = "NSManagedObjectContext Queue";

/** performBlock: and performBlockAndWait:, on a queue of the context's own or the main one. */
export function installQueues(contexts: Contexts): void {
  const { host } = contexts.objects,
    { Context } = CdClass,
    { late, ownership } = host.core;
  const queueOf = (context: ContextState, selector: string): number => {
    if (context.concurrency === Concurrency.Confinement)
      throw invalid(
        `Can only use -${selector} on an NSManagedObjectContext that was created with a queue.`,
      );
    if (context.concurrency === Concurrency.Private)
      context.queue ||= late.dispatch().createQueue(LABEL);
    return context.queue;
  };
  const owns = (context: ContextState): boolean =>
    context.queue
      ? late.dispatch().currentQueue() === context.queue
      : ownership.threadId() === MAIN_THREAD;
  host.method(Context, false, "performBlock:", async (self, args) => {
    const context = contexts.table.of(self),
      queue = queueOf(context, "performBlock:");
    host.retain(self);
    await late.dispatch().enqueue(queue, args(Argument.First), [], async () => {
      await contexts.process(context);
      await host.release(self);
    });
  });
  host.method(Context, false, "performBlockAndWait:", async (self, args) => {
    const context = contexts.table.of(self),
      queue = queueOf(context, "performBlockAndWait:"),
      block = args(Argument.First);
    if (owns(context)) {
      await host.service.callBlock(block, []);
      return undefined;
    }
    const job = { done: false };
    await late.dispatch().enqueue(queue, block, [], () => {
      job.done = true;
      return Promise.resolve();
    });
    return { wait: () => (job.done ? 0 : undefined) };
  });
}
