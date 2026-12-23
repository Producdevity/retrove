import type { GuestImport } from "../libc/guest-imports";
import type { HostWait } from "../objc/host";
import { dispatchDeadline, uptime, wideArgument } from "./delayed-blocks";
import { groupAt, isSemaphore, queueAt, type DispatchContext } from "./dispatch-context";
import { DispatchGroup } from "./dispatch-group";
import { copiedBlock, functionJob, jobWork, type Job } from "./dispatch-jobs";
import { DispatchSemaphore, groupWait, type WaitPoll } from "./dispatch-semaphore";
import { endingBy } from "./timed-wait";

type Args = (index: number) => number;
type JobSource = (a: Args) => Promise<Job> | Job;
const Group = { Queue: 1, Block: 2, Context: 2, Function: 3 } as const;
/** The 64-bit timeout follows one pointer, so it fills the third and fourth words. */
const TIMEOUT_AT = 2;

const NS_PER_MS = 1e6;

/** A wait that ends at the uptime `due`, or never when that is undefined. */
const blocking = (result: number | WaitPoll, due: bigint | undefined): number | HostWait => {
  if (typeof result === "number") return result;
  return { wait: due === undefined ? result : endingBy(result, Number(due) / NS_PER_MS) };
};

/** Dispatch groups and semaphores. */
export function groupImports(context: DispatchContext): Record<string, GuestImport> {
  const { objects, scheduler, lifetime } = context;
  const semaphoreAt = (handle: number): DispatchSemaphore => {
    const semaphore = objects.find(handle, isSemaphore);
    if (!semaphore) throw new Error("Invalid guest dispatch semaphore");
    return semaphore;
  };
  const copied =
    (at: number): JobSource =>
    (a) =>
      copiedBlock(context, a(at));
  const callback =
    (target: number, fn: number): JobSource =>
    (a) =>
      functionJob(a(fn), a(target));
  const groupAsync = async (a: Args, source: JobSource): Promise<void> => {
    const group = groupAt(context, a(0)),
      queue = queueAt(context, a(Group.Queue));
    scheduler.post(queue, jobWork(context, await source(a), { group }));
  };
  const groupNotify = async (a: Args, source: JobSource): Promise<void> => {
    const group = groupAt(context, a(0)),
      queue = queueAt(context, a(Group.Queue)),
      job = await source(a);
    lifetime.retain(group);
    group.notify(() =>
      scheduler.post(queue, {
        ...jobWork(context, job),
        done: async () => {
          try {
            await job.dispose?.();
          } finally {
            await lifetime.release(group);
          }
        },
      }),
    );
  };
  return {
    _dispatch_group_create: () => objects.create((handle) => new DispatchGroup(handle)).handle,
    _dispatch_group_enter: (a) => groupAt(context, a(0)).enter(),
    _dispatch_group_leave: (a) => groupAt(context, a(0)).leave(),
    _dispatch_group_async: (a) => groupAsync(a, copied(Group.Block)),
    _dispatch_group_async_f: (a) => groupAsync(a, callback(Group.Context, Group.Function)),
    _dispatch_group_notify: (a) => groupNotify(a, copied(Group.Block)),
    _dispatch_group_notify_f: (a) => groupNotify(a, callback(Group.Context, Group.Function)),
    _dispatch_group_wait: (a) => {
      const group = groupAt(context, a(0));
      const due = dispatchDeadline(wideArgument(a, TIMEOUT_AT));
      return blocking(
        groupWait(() => group.empty, due, uptime),
        due,
      );
    },
    _dispatch_semaphore_create: (a) => {
      const value = a(0) | 0;
      return value < 0
        ? 0
        : objects.create((handle) => new DispatchSemaphore(handle, value)).handle;
    },
    _dispatch_semaphore_wait: (a) => {
      const semaphore = semaphoreAt(a(0));
      const due = dispatchDeadline(wideArgument(a, TIMEOUT_AT));
      return blocking(semaphore.wait(due, uptime), due);
    },
    _dispatch_semaphore_signal: (a) => Number(semaphoreAt(a(0)).signal()),
  };
}
