import type { AtomicGuestMemory } from "../../memory/guest-atomics";
import type { BlockRuntime, NestedCall } from "./block-runtime";
import { DispatchGroup } from "./dispatch-group";
import type { DispatchLifetime } from "./dispatch-lifetime";
import type { DispatchObject, ObjectTable } from "./dispatch-objects";
import { DispatchQueue } from "./dispatch-queues";
import type { DispatchScheduler } from "./dispatch-scheduler";
import { DispatchSemaphore } from "./dispatch-semaphore";
import { DispatchSource } from "./dispatch-source";

export interface DispatchCpu extends AtomicGuestMemory {
  getReg(register: number): number;
  setReg(register: number, value: number): void;
}
/** What the dispatch import tables share. */
export interface DispatchContext {
  readonly cpu: DispatchCpu;
  readonly objects: ObjectTable;
  readonly scheduler: DispatchScheduler;
  readonly lifetime: DispatchLifetime;
  readonly blocks: BlockRuntime;
  readonly nested: NestedCall;
}

export const isQueue = (object: DispatchObject): object is DispatchQueue =>
  object instanceof DispatchQueue;
export const isGroup = (object: DispatchObject): object is DispatchGroup =>
  object instanceof DispatchGroup;
export const isSemaphore = (object: DispatchObject): object is DispatchSemaphore =>
  object instanceof DispatchSemaphore;
export const isSource = (object: DispatchObject): object is DispatchSource =>
  object instanceof DispatchSource;

export function queueAt(context: DispatchContext, handle: number): DispatchQueue {
  const queue = context.objects.find(handle, isQueue);
  if (!queue) throw new Error("Invalid guest dispatch queue");
  return queue;
}
/** Lets host objects keep a queue alive. */
export const queueOwnership = (context: DispatchContext) => ({
  retainQueue: (handle: number): void => context.lifetime.retain(queueAt(context, handle)),
  releaseQueue: (handle: number): Promise<void> =>
    context.lifetime.release(queueAt(context, handle)),
});
export function groupAt(context: DispatchContext, handle: number): DispatchGroup {
  const group = context.objects.find(handle, isGroup);
  if (!group) throw new Error("Invalid guest dispatch group");
  return group;
}
export function functionAt(fn: number): number {
  if (!fn) throw new Error("Missing guest dispatch function");
  return fn;
}
