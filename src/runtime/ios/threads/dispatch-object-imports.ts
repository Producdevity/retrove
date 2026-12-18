import { readString } from "../../memory/guest-memory";
import type { GuestImport } from "../libc/guest-imports";
import { isQueue, isSource, queueAt, type DispatchContext } from "./dispatch-context";
import type { DispatchObject } from "./dispatch-objects";
import { DispatchQueue, QueueKind } from "./dispatch-queues";
import type { Sources } from "./dispatch-sources";

const Priority = { Identifier: 0, Flags: 1 } as const;
const ATTRIBUTE_CELL_BYTES = 4;
const CONCURRENT_ATTRIBUTE = "__dispatch_queue_attr_concurrent";

/** Queue creation, and the lifetime and state of dispatch objects. */
export function objectImports(context: DispatchContext, sources: Sources) {
  const { objects, scheduler, lifetime, cpu } = context;
  const concurrentAttribute = objects.heap.zero(ATTRIBUTE_CELL_BYTES);
  const data = new Map([[CONCURRENT_ATTRIBUTE, concurrentAttribute]]);
  const object = (handle: number): DispatchObject => {
    const found = objects.get(handle);
    if (!found) throw new Error("Invalid guest dispatch object");
    return found;
  };

  const retarget = async (target: DispatchObject, handle: number): Promise<void> => {
    const queue = handle ? queueAt(context, handle) : scheduler.defaultQueue;
    if (target instanceof DispatchQueue && target.kind === QueueKind.Custom) {
      if ([...queue.chain()].includes(target) || !target.target) return;
      const old = target.target;
      lifetime.retain(queue);
      target.target = queue;
      await lifetime.release(old);
    } else if (isSource(target)) await sources.retarget(target, queue);
  };

  const suspend = (target: DispatchObject): void => {
    if (isQueue(target)) {
      if (target.kind === QueueKind.Custom) target.suspend();
    } else if (isSource(target)) sources.suspend(target);
  };
  const resume = async (target: DispatchObject): Promise<void> => {
    if (isQueue(target)) {
      if (target.kind === QueueKind.Custom) target.resume();
    } else if (isSource(target)) await sources.resume(target);
  };

  const labelOf = (handle: number): number =>
    (handle ? queueAt(context, handle) : scheduler.currentQueue()).label;

  const funcs: Record<string, GuestImport> = {
    _dispatch_queue_create: (a) => {
      const text = a(0) ? readString(cpu, a(0)) : "";
      const concurrent = a(1) !== 0 && a(1) === concurrentAttribute;
      return scheduler.createQueue(objects.heap.string(text), !concurrent).handle;
    },
    _dispatch_queue_get_label: (a) => labelOf(a(0)),
    _dispatch_get_global_queue: (a) =>
      a(Priority.Flags) ? 0 : (scheduler.global.get(a(Priority.Identifier) | 0)?.handle ?? 0),
    _dispatch_get_current_queue: () => scheduler.currentQueue().handle,
    _dispatch_retain: (a) => {
      const found = objects.get(a(0));
      if (found) lifetime.retain(found);
    },
    _dispatch_release: async (a) => {
      const found = objects.get(a(0));
      if (found) await lifetime.release(found);
    },
    _dispatch_set_target_queue: (a) => retarget(object(a(0)), a(1)),
    _dispatch_suspend: (a) => suspend(object(a(0))),
    _dispatch_resume: (a) => resume(object(a(0))),
    _dispatch_set_context: (a) => {
      object(a(0)).context = a(1);
    },
    _dispatch_get_context: (a) => object(a(0)).context,
    _dispatch_set_finalizer_f: (a) => {
      object(a(0)).finalizer = a(1);
    },
  };
  return { funcs, data };
}
