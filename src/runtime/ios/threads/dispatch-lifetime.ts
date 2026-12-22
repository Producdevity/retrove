import type { DispatchObject, ObjectTable } from "./dispatch-objects";
import { DispatchQueue, type Work } from "./dispatch-queues";
import { DispatchSource, type SourceHandler } from "./dispatch-source";
import type { NestedCall } from "./block-runtime";

/** Retains and releases dispatch objects, and tears one down once nothing holds it. */
export class DispatchLifetime {
  /** Called when a source was deallocated. */
  onSourceDisposed: ((source: DispatchSource) => void) | undefined;
  constructor(
    private readonly objects: ObjectTable,
    private readonly nested: NestedCall,
    private readonly releaseBlock: (block: number) => Promise<void>,
  ) {}

  retain(object: DispatchObject): void {
    this.objects.retain(object);
  }

  async release(object: DispatchObject): Promise<void> {
    if (!this.objects.release(object)) return;
    if (object.finalizer && object.context) await this.nested(object.finalizer, [object.context]);
    if (object instanceof DispatchQueue) await this.#disposeQueue(object);
    else if (object instanceof DispatchSource) await this.#disposeSource(object);
    else await object.dispose?.();
  }

  /** The work, holding `queue` until it has run. */
  holding(queue: DispatchQueue, work: Work): Work {
    this.retain(queue);
    return {
      ...work,
      done: async () => {
        try {
          await work.done?.();
        } finally {
          await this.release(queue);
        }
      },
    };
  }

  async releaseHandler(handler: SourceHandler | undefined): Promise<void> {
    if (handler?.block) await this.releaseBlock(handler.block);
  }

  async #disposeQueue(queue: DispatchQueue): Promise<void> {
    for (const { value, destructor } of queue.specific.values())
      if (destructor && value) await this.nested(destructor, [value]);
    queue.specific.clear();
    this.objects.heap.free(queue.label);
    if (queue.target) await this.release(queue.target);
  }

  async #disposeSource(source: DispatchSource): Promise<void> {
    this.onSourceDisposed?.(source);
    await this.releaseHandler(source.eventHandler);
    await this.releaseHandler(source.cancelHandler);
    await this.releaseHandler(source.registrationHandler);
    await this.release(source.queue);
  }
}
