import type { HostResult } from "../objc/host";
import type { DispatchContext } from "./dispatch-context";
import type { InlineCalls } from "./dispatch-inline";
import { blockInPlace } from "./dispatch-jobs";
import { QueueKind, type DispatchQueue } from "./dispatch-queues";

const NOTHING = 0;

/** The calling thread's turn on a queue; whoever asked for one must take it once it has come. */
export interface QueueTurn {
  readonly ready: () => boolean;
  /** Runs a block on the calling thread, which is on the queue meanwhile. */
  readonly run: (block: number) => HostResult | Promise<void>;
  /** The same for host work, which goes between these two. */
  readonly begin: () => void;
  readonly end: () => void;
}

/**
 * Asks for a queue on the calling thread, which may be on it already, even below other queues.
 * There is no turn on the main queue for other threads.
 */
export function queueTurn(
  context: DispatchContext,
  inline: InlineCalls,
  queue: DispatchQueue,
): QueueTurn | undefined {
  const { scheduler } = context,
    { executing } = scheduler,
    thread = scheduler.caller();
  const main = queue.kind === QueueKind.Main;
  if (main && !scheduler.onMainThread()) return undefined;
  let finished: (() => void) | undefined;
  if (main || executing.isRunning(thread, queue)) finished = () => undefined;
  else
    queue.submit({
      ...{ fn: NOTHING, args: [] },
      take: (done) => {
        finished = done;
      },
    });
  const begin = (): void => executing.push(thread, queue);
  const end = (): void => {
    executing.pop(thread);
    finished?.();
  };
  return {
    ready: () => finished !== undefined,
    run: (block) => {
      const { fn, arg } = blockInPlace(context, block);
      begin();
      return inline.run(fn, arg, end);
    },
    ...{ begin, end },
  };
}
