import type { Eventually } from "../libc/files/eventually";
import { write32 } from "../../memory/guest-memory";
import type { GuestImport } from "../libc/guest-imports";
import { BlockRuntime, type BlockObjects, type NestedCall } from "./block-runtime";
import { dataImports } from "./dispatch-data";
import { functionAt, queueAt, type DispatchContext, type DispatchCpu } from "./dispatch-context";
import { copiedBlock, jobWork } from "./dispatch-jobs";
import { groupImports } from "./dispatch-group-imports";
import { InlineCalls, type HostGate } from "./dispatch-inline";
import { DispatchLifetime } from "./dispatch-lifetime";
import { objectImports } from "./dispatch-object-imports";
import { ObjectTable, type DispatchHeap } from "./dispatch-objects";
import type { DispatchQueue } from "./dispatch-queues";
import { DispatchScheduler, type SchedulerThreads } from "./dispatch-scheduler";
import { stateImports } from "./dispatch-state-imports";
import { sourceImports } from "./dispatch-source-imports";
import { sourceTimers } from "./source-timers";
import { Submissions } from "./dispatch-submit-imports";
import { queueTurn, type QueueTurn } from "./dispatch-turns";
import { pthreadOnceImports } from "./pthread-once";

export type { DispatchCpu } from "./dispatch-context";
export type { DispatchHeap } from "./dispatch-objects";
export type { HostGate } from "./dispatch-inline";

const MAIN_QUEUE = "__dispatch_main_q";
const Assign = { Destination: 0, Value: 1, Flags: 2 } as const;
const Dispose = { Value: 0, Flags: 1 } as const;

export interface DispatchThreads extends SchedulerThreads {
  readonly stackBottom: number;
}

/** Puts a block with its arguments on a queue; `done` runs after it. */
async function enqueueBlock(
  context: DispatchContext,
  queue: DispatchQueue,
  call: {
    readonly block: number;
    readonly args: readonly number[];
    readonly done: (() => Promise<void>) | undefined;
  },
): Promise<void> {
  const job = await copiedBlock(context, call.block);
  const dispose = async () => {
    await job.dispose?.();
    await call.done?.();
  };
  context.scheduler.post(queue, jobWork(context, { ...job, dispose }, { extra: call.args }));
}

/** What host objects need of queues; the main queue is meant by handle 0. */
function queueServices(context: DispatchContext, heap: DispatchHeap, inline: InlineCalls) {
  type Done = () => Promise<void>;
  const { scheduler, lifetime } = context;
  const queueOrMain = (handle: number) => (handle ? queueAt(context, handle) : scheduler.main);
  return {
    /** Runs `block(...args)` on the queue. */
    enqueue: (handle: number, block: number, args: readonly number[], done?: Done) =>
      enqueueBlock(context, queueOrMain(handle), { block, args, done }),
    /** Runs `block(...args)` on the global queue of default priority. */
    enqueueGlobal: (block: number, args: readonly number[], done?: Done) =>
      enqueueBlock(context, scheduler.defaultQueue, { block, args, done }),
    enqueueFunction: (handle: number, fn: number, args: readonly number[]): void =>
      scheduler.post(queueOrMain(handle), { fn: functionAt(fn), args }),
    createQueue: (label: string): number => scheduler.createQueue(heap.string(label), true).handle,
    turn: (handle: number): QueueTurn | undefined =>
      queueTurn(context, inline, queueOrMain(handle)),
    currentQueue: (): number => scheduler.currentQueue().handle,
    retainQueue: (handle: number): void => lifetime.retain(queueAt(context, handle)),
    releaseQueue: (handle: number): Promise<void> => lifetime.release(queueAt(context, handle)),
  };
}

function createDispatch(
  cpu: DispatchCpu,
  heap: DispatchHeap,
  threads: DispatchThreads,
  nested: NestedCall,
  objects: BlockObjects,
  hostGate: HostGate | undefined,
) {
  const table = new ObjectTable(heap),
    blocks = new BlockRuntime(cpu, heap, nested, objects),
    lifetime = new DispatchLifetime(table, nested, (block) => blocks.release(block)),
    scheduler = new DispatchScheduler(table, threads, nested, lifetime),
    context = { cpu, objects: table, scheduler, lifetime, blocks, nested };
  const inline = new InlineCalls(context, () => threads.stackBottom, hostGate);
  threads.onUnwind?.((stackPointer) => inline.unwound(stackPointer));
  const submissions = new Submissions(context, inline);
  const source = sourceImports(context),
    object = objectImports(context, source.sources),
    dataObjects = dataImports(context);
  const funcs: Record<string, GuestImport> = {
    __Block_copy: (a) => blocks.copy(a(0)),
    __Block_release: (a) => blocks.release(a(0)),
    __Block_object_assign: async (a) => {
      write32(
        cpu,
        a(Assign.Destination),
        (await blocks.field(a(Assign.Value), a(Assign.Flags), false)) ?? 0,
      );
    },
    __Block_object_dispose: (a) => blocks.field(a(Dispose.Value), a(Dispose.Flags), true),
    ...submissions.imports(),
    ...pthreadOnceImports(cpu, inline),
    ...groupImports(context),
    ...object.funcs,
    ...stateImports(context),
    ...dataObjects.funcs,
    ...source.funcs,
  };
  const data = new Map([
    [MAIN_QUEUE, scheduler.main.handle],
    ...object.data,
    ...source.data,
    ...dataObjects.data,
  ]);
  /** Queues the delayed blocks and source handlers that are due, on whatever queue they are for. */
  const pollDelayed = (): Promise<void> | undefined => {
    const fired = submissions.fireDelayed();
    if (fired) return fired.then(() => source.sources.poll());
    source.sources.poll();
    return undefined;
  };
  const hasDelayed = (): boolean => submissions.delayed.isDue() || source.sources.isDue();
  return {
    funcs,
    data,
    pollDelayed,
    hasDelayed,
    pollMain: (): Eventually<boolean> =>
      pollDelayed()?.then(() => scheduler.pollMain()) ?? scheduler.pollMain(),
    hasPendingMain: (): boolean => scheduler.hasPendingMain() || hasDelayed(),
    ...queueServices(context, heap, inline),
    sourceTimers: sourceTimers(context, source.sources),
    copy: (block: number): Promise<number> => blocks.copy(block),
    release: (block: number, byref?: boolean): Promise<void> => blocks.release(block, byref),
  };
}

export function dispatchImports(
  cpu: DispatchCpu,
  heap: DispatchHeap,
  threads: DispatchThreads,
  nested: NestedCall,
  objects: BlockObjects,
  hostGate?: HostGate,
) {
  return createDispatch(cpu, heap, threads, nested, objects, hostGate);
}
