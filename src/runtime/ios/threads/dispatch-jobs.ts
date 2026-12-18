import { read32 } from "../../memory/guest-memory";
import { BlockField } from "./block-runtime";
import { functionAt, type DispatchContext } from "./dispatch-context";
import type { DispatchGroup } from "./dispatch-group";
import type { Work } from "./dispatch-queues";

/** A guest function and its first argument, and how to dispose of them once it ran. */
export interface Job {
  readonly fn: number;
  readonly arg: number;
  readonly dispose?: () => Promise<void>;
}

/** Copies a stack or heap block so it outlives the caller; the job releases the copy. */
export async function copiedBlock(context: DispatchContext, block: number): Promise<Job> {
  blockInPlace(context, block);
  const copy = await context.blocks.copy(block);
  return {
    fn: read32(context.cpu, copy + BlockField.Invoke),
    arg: copy,
    dispose: () => context.blocks.release(copy),
  };
}
/** A block the caller keeps alive until the call returns, as synchronous calls need. */
export function blockInPlace(context: DispatchContext, block: number): Job {
  const fn = block ? read32(context.cpu, block + BlockField.Invoke) : 0;
  if (!fn) throw new Error("Invalid guest dispatch block");
  return { fn, arg: block };
}
export const functionJob = (fn: number, arg: number): Job => ({ fn: functionAt(fn), arg });

/** The work for a job; its group is entered now and left once the job ran. */
export function jobWork(
  context: DispatchContext,
  job: Job,
  options: {
    barrier?: boolean;
    group?: DispatchGroup;
    extra?: readonly number[];
  } = {},
): Work {
  const { group } = options;
  if (group) {
    group.enter();
    context.lifetime.retain(group);
  }
  return {
    fn: job.fn,
    args: [job.arg, ...(options.extra ?? [])],
    barrier: options.barrier === true,
    done: async () => {
      try {
        await job.dispose?.();
      } finally {
        if (group) {
          group.leave();
          await context.lifetime.release(group);
        }
      }
    },
  };
}
