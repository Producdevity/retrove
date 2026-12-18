import { Argument } from "../objc/host";
import { RunLoopMode } from "./ports";
import { NotificationField } from "./host/constants";
import type { FoundationContext } from "./host/types";

const QUEUE = "NSNotificationQueue";
const CENTER = "NSNotificationCenter";
const POST_NOTIFICATION = "postNotification:";
/** NSPostingStyle. */
export const PostingStyle = { WhenIdle: 1, ASAP: 2, Now: 3 } as const;
/** NSNotificationCoalescing bit mask. */
const Coalescing = { OnName: 1, OnSender: 2 } as const;

interface Pending {
  notification: number;
  style: number;
  modes: ReadonlySet<string>;
}
interface Enqueue {
  notification: number;
  style: number;
  mask: number;
  modes: readonly string[];
}

/** Delivers queued notifications on the main run loop's next turn (ASAP) or once it has no other work (idle). */
class NotificationQueues {
  private readonly queues = new Map<number, Pending[]>();
  readonly centers = new Map<number, number>();
  constructor(private readonly ctx: FoundationContext) {}

  pendingOf(self: number): Pending[] {
    let found = this.queues.get(self);
    if (!found) this.queues.set(self, (found = []));
    return found;
  }
  private center(self: number): number {
    return this.centers.get(self) ?? this.ctx.h.singleton(CENTER)();
  }
  private nameOf(notification: number): string {
    return this.ctx.text(this.ctx.read(notification + NotificationField.Name));
  }
  private senderOf(notification: number): number {
    return this.ctx.read(notification + NotificationField.Sender);
  }
  private post(self: number, notification: number): Promise<unknown> {
    return this.ctx.send(this.center(self), POST_NOTIFICATION, [notification]);
  }
  private async flush(self: number, style: number): Promise<void> {
    const queue = this.pendingOf(self);
    const ready = queue.filter(
      (entry) =>
        entry.style === style &&
        (entry.modes.has(RunLoopMode.Default) || entry.modes.has(RunLoopMode.Common)),
    );
    for (const entry of ready) queue.splice(queue.indexOf(entry), 1);
    for (const entry of ready) {
      await this.post(self, entry.notification);
      await this.ctx.release(entry.notification);
    }
  }
  private scheduleIdle(self: number, waited = false): void {
    const { mainRequests } = this.ctx.state;
    mainRequests.push(async () => {
      if (!waited || mainRequests.length) this.scheduleIdle(self, true);
      else await this.flush(self, PostingStyle.WhenIdle);
    });
  }
  async dequeue(self: number, notification: number, mask: number): Promise<void> {
    if (!mask) return;
    const queue = this.pendingOf(self);
    const name = this.nameOf(notification),
      sender = this.senderOf(notification);
    const dropped = queue.filter(
      (entry) =>
        !(
          (mask & Coalescing.OnName && this.nameOf(entry.notification) !== name) ||
          (mask & Coalescing.OnSender && this.senderOf(entry.notification) !== sender)
        ),
    );
    for (const entry of dropped) queue.splice(queue.indexOf(entry), 1);
    for (const entry of dropped) await this.ctx.release(entry.notification);
  }
  async enqueue(self: number, request: Enqueue): Promise<void> {
    const { notification, style, mask } = request;
    if (mask) await this.dequeue(self, notification, mask);
    if (style === PostingStyle.Now) {
      await this.post(self, notification);
      return;
    }
    this.ctx.retain(notification);
    this.pendingOf(self).push({ notification, style, modes: new Set(request.modes) });
    if (style === PostingStyle.WhenIdle) this.scheduleIdle(self);
    else this.ctx.state.mainRequests.push(() => this.flush(self, PostingStyle.ASAP));
  }
  async destroy(self: number): Promise<void> {
    for (const entry of this.pendingOf(self)) await this.ctx.release(entry.notification);
    this.queues.delete(self);
    this.centers.delete(self);
    this.ctx.destroy(self);
  }
}

export function installNotificationQueue(ctx: FoundationContext): void {
  const { method, text } = ctx;
  ctx.hostClass(QUEUE, "NSObject");
  const queues = new NotificationQueues(ctx);
  const modesOf = (array: number): string[] =>
    array ? ctx.items(array).map((mode) => text(mode)) : [RunLoopMode.Default];
  method(QUEUE, true, "defaultQueue", ctx.h.singleton(QUEUE));
  method(QUEUE, false, "init", (self) => self);
  method(QUEUE, false, "initWithNotificationCenter:", (self, args) => {
    queues.centers.set(self, args(Argument.First));
    return self;
  });
  method(QUEUE, false, "enqueueNotification:postingStyle:", (self, args) =>
    queues.enqueue(self, {
      notification: args(Argument.First),
      style: args(1),
      mask: 0,
      modes: [RunLoopMode.Default],
    }),
  );
  method(QUEUE, false, "enqueueNotification:postingStyle:coalesceMask:forModes:", (self, args) =>
    queues.enqueue(self, {
      notification: args(Argument.First),
      style: args(1),
      mask: args(Argument.Third),
      modes: modesOf(args(Argument.Fourth)),
    }),
  );
  method(QUEUE, false, "dequeueNotificationsMatching:coalesceMask:", (self, args) =>
    queues.dequeue(self, args(Argument.First), args(1)),
  );
  method(QUEUE, false, "dealloc", (self) => queues.destroy(self));
}
