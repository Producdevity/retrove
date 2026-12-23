import type { Eventually } from "../libc/files/eventually";
import type { HostResult } from "../objc/host";
interface Delivery {
  readonly thread: number;
  readonly modes: ReadonlySet<string>;
  readonly target: number;
  readonly selector: string;
  readonly argument: number;
  done: boolean;
}
interface DeliveryHost {
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
  send(self: number, selector: string, args: number[]): Promise<HostResult>;
  currentThread(): number;
  /** Whether something in these modes takes part in a run of the loop in `mode`. */
  covers(loop: number, modes: ReadonlySet<string>, mode: string): boolean;
}
export interface Message {
  readonly target: number;
  readonly selector: string;
  readonly argument: number;
  readonly modes: ReadonlySet<string>;
}
/** Messages other threads leave for a thread's run loop. */
export class ThreadDeliveries {
  private readonly queue: Delivery[] = [];
  constructor(private readonly host: DeliveryHost) {}
  deliver(thread: number, message: Message, wait: boolean) {
    if (!thread) throw new Error("Selector delivery requires an active NSThread.");
    const { target, selector, argument } = message;
    if (wait && thread === this.host.currentThread())
      return this.host.send(target, selector, [argument]);
    this.host.retain(target);
    this.host.retain(argument);
    const item = { ...message, thread, done: false };
    this.queue.push(item);
    return wait ? { wait: () => (item.done ? 0 : undefined) } : undefined;
  }
  private ready(thread: number, loop: number, mode: string): Delivery[] {
    return this.queue.filter(
      (item) => item.thread === thread && this.host.covers(loop, item.modes, mode),
    );
  }
  pending(thread: number, loop: number, mode: string): boolean {
    return this.queue.length > 0 && this.ready(thread, loop, mode).length > 0;
  }
  /** Takes the message out of the queue; false when a nested run has done so already. */
  private take(item: Delivery): boolean {
    const index = this.queue.indexOf(item);
    if (index >= 0) this.queue.splice(index, 1);
    return index >= 0;
  }
  private async finish(item: Delivery): Promise<void> {
    item.done = true;
    await this.host.release(item.target);
    await this.host.release(item.argument);
  }
  pump(thread: number, loop: number, mode: string): Eventually<boolean> {
    return this.queue.length > 0 && this.sendAll(thread, loop, mode);
  }
  private async sendAll(thread: number, loop: number, mode: string): Promise<boolean> {
    let handled = false;
    for (const item of this.ready(thread, loop, mode)) {
      if (!this.take(item)) continue;
      handled = true;
      try {
        await this.host.send(item.target, item.selector, [item.argument]);
      } finally {
        await this.finish(item);
      }
    }
    return handled;
  }
  /** Drops what a thread that has ended did not get to; those who wait for it go on. */
  async forget(thread: number): Promise<void> {
    for (const item of this.queue.filter((each) => each.thread === thread))
      if (this.take(item)) await this.finish(item);
  }
}
