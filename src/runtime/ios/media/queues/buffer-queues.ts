import { classPointer } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";
import { INVALID } from "../time/rational";
import type { BufferCallbacks } from "./buffer-callbacks";
import { earliest, latest, totalOf } from "./queue-state";
import type { BufferQueue, Callback, ReadableQueue } from "./queue-state";
import { QueueStatus } from "./queue-status";
import { Condition, happened, holds } from "./triggers";
import type { QueueState, Trigger } from "./triggers";

const CLASS = "CMBufferQueue";
const BECAME_READY = "bufferBecameReady:";

/** What a check of the triggers is about: a reset of the queue, or a trigger that is new. */
interface Scope {
  readonly wasReset?: boolean;
  readonly only?: number;
}

/** CMBufferQueue: retained buffers in the order of their times, with triggers for its changes. */
export class BufferQueues {
  private readonly objects: MediaObjects<BufferQueue>;
  private lastToken = 0;
  private selector = 0;
  constructor(private readonly host: MediaHost) {
    this.objects = new MediaObjects<BufferQueue>(host, CLASS, {
      dispose: async ({ entries, observing, callbacks }, pointer) => {
        if (observing) await host.send(await this.center(), "removeObserver:", [pointer]);
        for (const { buffer } of entries) await host.release(buffer);
        if (callbacks.readyNotification) await host.release(callbacks.readyNotification);
      },
      describe: ({ entries, ended }) => `CMBufferQueue count=${entries.length} ended=${ended}`,
    });
    host.method(CLASS, false, BECAME_READY, async (self, a) => {
      const thread = host.getRunLoop(),
        buffer = await host.send(a(0), "object"),
        queue = this.objects.get(self);
      if (!queue?.entries.some((entry) => entry.buffer === buffer)) return;
      const state = this.state(queue);
      await this.evaluate(self, queue, state, thread);
    });
  }
  create(capacity: number, callbacks: BufferCallbacks): number {
    if (callbacks.readyNotification) this.host.retain(callbacks.readyNotification);
    return this.objects.create({
      capacity,
      callbacks,
      entries: [],
      ended: false,
      validation: undefined,
      triggers: new Map(),
      firing: [],
      observing: false,
    });
  }
  get(pointer: number): ReadableQueue | undefined {
    return this.objects.get(pointer);
  }
  setValidation(pointer: number, target: number, refcon: number): number {
    const queue = this.objects.get(pointer);
    if (!queue) return QueueStatus.RequiredParameterMissing;
    queue.validation = target ? { target, refcon } : undefined;
    return QueueStatus.Ok;
  }
  async enqueue(pointer: number, buffer: number): Promise<number> {
    const queue = this.objects.get(pointer);
    if (!queue || !buffer) return QueueStatus.RequiredParameterMissing;
    const { host } = this,
      thread = this.thread(queue);
    if (queue.firing.includes(thread)) return QueueStatus.CannotModifyFromTrigger;
    const refusal = this.refusal(queue);
    if (refusal) return refusal;
    host.retain(buffer);
    const status = await this.insert(pointer, queue, buffer, thread);
    if (status !== QueueStatus.Ok) await host.release(buffer);
    return status;
  }
  /** The first buffer, which the caller owns from now on; zero when there is none to give. */
  async dequeue(pointer: number, onlyReady: boolean): Promise<number> {
    const queue = this.objects.get(pointer);
    if (!queue) return 0;
    const thread = this.thread(queue);
    if (queue.firing.includes(thread)) return 0;
    const head = queue.entries[0]?.buffer;
    if (!head || (onlyReady && !(await this.headReady(queue)))) return 0;
    // Another thread may have taken the buffer while its readiness was checked.
    if (queue.entries[0]?.buffer !== head) return this.dequeue(pointer, onlyReady);
    await this.modify(pointer, queue, thread, () => void queue.entries.shift());
    return head;
  }
  async markEnd(pointer: number): Promise<number> {
    const queue = this.objects.get(pointer);
    if (!queue) return QueueStatus.RequiredParameterMissing;
    const thread = this.thread(queue);
    if (queue.firing.includes(thread)) return QueueStatus.CannotModifyFromTrigger;
    await this.modify(pointer, queue, thread, () => {
      queue.ended = true;
    });
    return QueueStatus.Ok;
  }
  /** Shows the callback each buffer until `stops` says so of a result, which it returns. */
  async visit(
    queue: ReadableQueue,
    { target, refcon }: Callback,
    stops: (status: number) => boolean,
  ): Promise<number> {
    const { host } = this;
    for (const entry of [...queue.entries]) {
      // Another thread may take a buffer out during a callback.
      if (!queue.entries.includes(entry)) continue;
      host.retain(entry.buffer);
      try {
        const status = (await host.callGuest(target, [entry.buffer, refcon])) | 0;
        if (stops(status)) return status;
      } finally {
        await host.release(entry.buffer);
      }
    }
    return QueueStatus.Ok;
  }
  /** Empties the queue and lets it take buffers again; `callback` sees each buffer before. */
  async reset(pointer: number, callback?: Callback): Promise<number> {
    const { host } = this,
      queue = this.objects.get(pointer);
    if (!queue) return QueueStatus.RequiredParameterMissing;
    const thread = this.thread(queue);
    if (queue.firing.includes(thread)) return QueueStatus.CannotModifyFromTrigger;
    if (callback) await this.visit(queue, callback, () => false);
    const gone = queue.entries;
    await this.modify(
      pointer,
      queue,
      thread,
      () => {
        queue.entries = [];
        queue.ended = false;
      },
      { wasReset: true },
    );
    for (const { buffer } of gone) await host.release(buffer);
    return QueueStatus.Ok;
  }
  /**
   * Adds a trigger, which runs at once when its condition holds already. `tell` gets the token
   * before that.
   */
  async install(
    pointer: number,
    trigger: Omit<Trigger, "holds">,
    tell: (token: number) => void,
  ): Promise<void> {
    const queue = this.objects.get(pointer);
    if (!queue) return;
    const thread = this.host.getRunLoop(),
      token = ++this.lastToken,
      state = this.state(queue);
    tell(token);
    if (trigger.condition === Condition.DataReady) await this.observe(pointer, queue);
    queue.triggers.set(token, { ...trigger, holds: false });
    await this.evaluate(pointer, queue, state, thread, { only: token });
  }
  removeTrigger(pointer: number, token: number): boolean {
    return this.objects.get(pointer)?.triggers.delete(token) ?? false;
  }
  async test(pointer: number, token: number): Promise<boolean> {
    const queue = this.objects.get(pointer),
      trigger = queue?.triggers.get(token);
    return queue && trigger ? holds(trigger, this.state(queue)) : false;
  }
  /** Identifies the calling thread, for queues whose triggers care. Call it before any `await`. */
  private thread({ triggers, firing }: BufferQueue): number {
    return triggers.size || firing.length ? this.host.getRunLoop() : 0;
  }
  private refusal(queue: BufferQueue): number {
    if (queue.ended) return QueueStatus.EnqueueAfterEndOfData;
    if (queue.capacity && queue.entries.length >= queue.capacity) return QueueStatus.QueueIsFull;
    return QueueStatus.Ok;
  }
  private async insert(
    pointer: number,
    queue: BufferQueue,
    buffer: number,
    thread: number,
  ): Promise<number> {
    const { validation, callbacks } = queue;
    if (validation) {
      const { target, refcon } = validation,
        verdict = (await this.host.callGuest(target, [pointer, buffer, refcon])) | 0;
      if (verdict) return verdict;
    }
    const entry = {
      buffer,
      decode: (await callbacks.decode?.(buffer)) ?? INVALID,
      presentation: (await callbacks.presentation?.(buffer)) ?? INVALID,
      duration: await callbacks.duration(buffer),
      size: (await callbacks.size?.(buffer)) ?? 0,
    };
    // Other threads can change the queue while a guest callback compares.
    for (;;) {
      const seen = queue.entries,
        length = seen.length,
        position = await this.position(queue, buffer);
      const refusal = this.refusal(queue);
      if (refusal) return refusal;
      if (queue.entries !== seen || seen.length !== length) continue;
      await this.modify(pointer, queue, thread, () => {
        queue.entries = [...seen.slice(0, position), entry, ...seen.slice(position)];
      });
      return QueueStatus.Ok;
    }
  }
  /** Behind every buffer that does not come later. */
  private async position({ entries, callbacks }: BufferQueue, buffer: number): Promise<number> {
    let position = entries.length;
    if (!callbacks.compare) return position;
    for (; position > 0; position--) {
      const previous = entries[position - 1]?.buffer ?? 0;
      if ((await callbacks.compare(previous, buffer)) <= 0) break;
    }
    return position;
  }
  private async headReady({ entries, callbacks }: BufferQueue): Promise<boolean> {
    const head = entries[0]?.buffer;
    if (!head) return false;
    return callbacks.isReady ? Boolean(await callbacks.isReady(head)) : true;
  }
  private state(queue: BufferQueue): QueueState {
    return {
      duration: totalOf(queue),
      count: queue.entries.length,
      minimum: earliest(queue, "presentation"),
      maximum: latest(queue),
      atEnd: queue.ended && !queue.entries.length,
      headReady: () => this.headReady(queue),
    };
  }
  /** Changes the queue at once, then runs the triggers that this sets off. */
  private async modify(
    pointer: number,
    queue: BufferQueue,
    thread: number,
    change: () => void,
    scope: Scope = {},
  ): Promise<void> {
    const before = queue.triggers.size ? this.state(queue) : undefined;
    change();
    if (before) await this.evaluate(pointer, queue, before, thread, scope);
  }
  private async evaluate(
    pointer: number,
    queue: BufferQueue,
    before: QueueState,
    thread: number,
    { wasReset = false, only }: Scope = {},
  ): Promise<void> {
    const after = this.state(queue);
    this.host.retain(pointer);
    queue.firing.push(thread);
    try {
      const fired: [number, Trigger][] = [];
      for (const [token, trigger] of [...queue.triggers]) {
        if (only !== undefined && token !== only) continue;
        const held = trigger.holds;
        trigger.holds = await holds(trigger, after);
        if ((trigger.holds && !held) || happened(trigger, before, after, wasReset))
          fired.push([token, trigger]);
      }
      // Another thread may change the queue during a callback, so what holds is settled before.
      for (const [token, trigger] of fired) {
        if (trigger.callback && queue.triggers.has(token))
          await this.host.callGuest(trigger.callback, [trigger.refcon, token]);
      }
    } finally {
      queue.firing.splice(queue.firing.indexOf(thread), 1);
      await this.host.release(pointer);
    }
  }
  /** Lets the queue hear of buffers that become ready while they wait in it. */
  private async observe(pointer: number, queue: BufferQueue): Promise<void> {
    const { readyNotification } = queue.callbacks,
      { host } = this;
    if (queue.observing || !readyNotification) return;
    queue.observing = true;
    this.selector ||= host.utf8(host.makeString(BECAME_READY));
    await host.send(await this.center(), "addObserver:selector:name:object:", [
      pointer,
      this.selector,
      readyNotification,
      0,
    ]);
  }
  private async center(): Promise<number> {
    const { host } = this;
    return Number(await host.send(classPointer(host, "NSNotificationCenter"), "defaultCenter"));
  }
}
