import { dispatchDeadline, TIME_NOW, uptime } from "./delayed-blocks";
import type { DispatchContext } from "./dispatch-context";
import type { DispatchQueue } from "./dispatch-queues";
import { DispatchSource, SourceType, type SourceHandler } from "./dispatch-source";

export const HandlerSlot = {
  Event: "eventHandler",
  Cancel: "cancelHandler",
  Registration: "registrationHandler",
} as const;
export type HandlerSlot = (typeof HandlerSlot)[keyof typeof HandlerSlot];

/** Timer and data sources: when their handlers run and when they are finished. */
export class Sources {
  readonly #timers = new Set<DispatchSource>();
  /** Data sources that were merged into since the last poll; their events coalesce per turn. */
  readonly #merged = new Set<DispatchSource>();
  /** Handlers replaced while an event handler call may still be using them. */
  readonly #retired = new Map<DispatchSource, SourceHandler[]>();
  constructor(private readonly context: DispatchContext) {}

  create(type: SourceType, handle: number, mask: number, queue: DispatchQueue): DispatchSource {
    this.context.lifetime.retain(queue);
    const source = this.context.objects.create(
      (address) => new DispatchSource(address, type, handle, mask, queue),
    );
    if (type === SourceType.Timer) this.#timers.add(source);
    return source;
  }

  async setHandler(
    source: DispatchSource,
    slot: HandlerSlot,
    handler: SourceHandler | undefined,
  ): Promise<void> {
    const old = source[slot];
    source[slot] = handler;
    if (!old) return;
    if (source.delivering) this.#retired.set(source, [...(this.#retired.get(source) ?? []), old]);
    else await this.context.lifetime.releaseHandler(old);
  }

  async retarget(source: DispatchSource, queue: DispatchQueue): Promise<void> {
    const old = source.queue;
    this.context.lifetime.retain(queue);
    source.queue = queue;
    await this.context.lifetime.release(old);
  }

  setTimer(source: DispatchSource, start: bigint, interval: bigint): void {
    if (source.type === SourceType.Timer && !source.cancelled)
      source.timer.arm(start === TIME_NOW ? uptime() : dispatchDeadline(start), interval);
  }

  merge(source: DispatchSource, value: number): void {
    if (source.type === SourceType.Timer || source.cancelled || !value) return;
    source.merge(value);
    this.#merged.add(source);
  }

  suspend(source: DispatchSource): void {
    source.suspensions++;
  }

  async resume(source: DispatchSource): Promise<void> {
    if (!source.suspensions) throw new Error("Over-resume of a dispatch source");
    if (--source.suspensions) return;
    if (!source.registered) {
      source.registered = true;
      this.context.lifetime.retain(source);
      this.#register(source);
    }
    this.#deliver(source);
    await this.#finishCancel(source);
  }

  async cancel(source: DispatchSource): Promise<void> {
    if (source.cancelled) return;
    source.cancelled = true;
    source.timer.disarm();
    source.pending = 0;
    await this.#finishCancel(source);
  }

  /** Delivers the expirations of the timers that came due. */
  poll(): void {
    if (!this.#timers.size && !this.#merged.size) return;
    const now = uptime();
    for (const source of this.#timers) {
      if (!source.active) continue;
      const ticks = source.timer.expire(now);
      if (!ticks) continue;
      source.pending += ticks;
      this.#deliver(source);
    }
    for (const source of [...this.#merged]) {
      this.#merged.delete(source);
      this.#deliver(source);
    }
  }

  isDue(): boolean {
    for (const source of this.#merged) if (source.active) return true;
    if (!this.#timers.size) return false;
    const now = uptime();
    for (const { active, timer } of this.#timers)
      if (active && timer.due !== undefined && timer.due <= now) return true;
    return false;
  }

  /** Forgets a source that was deallocated. */
  forget(source: DispatchSource): void {
    this.#timers.delete(source);
    this.#merged.delete(source);
  }

  #args(source: DispatchSource, handler: SourceHandler): readonly number[] {
    return [handler.block || source.context];
  }

  #register(source: DispatchSource): void {
    const handler = source.registrationHandler;
    if (!handler) return;
    source.registrationHandler = undefined;
    this.context.scheduler.post(source.queue, {
      fn: handler.fn,
      args: this.#args(source, handler),
      done: () => this.context.lifetime.releaseHandler(handler),
    });
  }

  #deliver(source: DispatchSource): void {
    const handler = source.eventHandler;
    if (!source.active || source.delivering || !source.pending) return;
    if (!handler) {
      source.pending = 0;
      return;
    }
    const { scheduler, lifetime } = this.context;
    source.delivered = source.pending;
    source.pending = 0;
    source.delivering = true;
    lifetime.retain(source);
    scheduler.post(source.queue, {
      fn: handler.fn,
      args: this.#args(source, handler),
      done: async () => {
        source.delivering = false;
        try {
          const retired = this.#retired.get(source) ?? [];
          this.#retired.delete(source);
          for (const old of retired) await lifetime.releaseHandler(old);
          this.#deliver(source);
          await this.#finishCancel(source);
        } finally {
          await lifetime.release(source);
        }
      },
    });
  }

  /** Runs the cancel handler once nothing runs and the source is resumed, then lets go of it. */
  async #finishCancel(source: DispatchSource): Promise<void> {
    if (!source.cancelled || source.delivering || source.suspensions || source.cancelDelivered)
      return;
    source.cancelDelivered = true;
    this.#timers.delete(source);
    const { lifetime, scheduler } = this.context;
    const handler = source.cancelHandler;
    source.cancelHandler = undefined;
    const finish = async (): Promise<void> => {
      await lifetime.releaseHandler(handler);
      await this.setHandler(source, HandlerSlot.Event, undefined);
      await lifetime.release(source);
    };
    if (!handler) return finish();
    scheduler.post(source.queue, {
      fn: handler.fn,
      args: this.#args(source, handler),
      done: finish,
    });
  }
}
