import type { Eventually } from "../../libc/files/eventually";
import type { HostRepeat, HostResult } from "../../objc/host";
import { StreamProperty } from "../foundation-symbols";
import type { LoopSource } from "../loop-sources";
import type { HostFiles } from "./host-files";
import { NO_CLIENT, type StreamClient } from "./stream-client";
import type { StreamEndpoint } from "./stream-endpoints";

/** What an idle turn finds, without an array of its own. */
const NONE: readonly never[] = [];

const FAILED = -1;
/** NSStreamStatus. */
export const Status = { NotOpen: 0, Open: 2, AtEnd: 5, Closed: 6, Error: 7 } as const;
/** NSStreamEvent. */
const Event = { Opened: 1, HasBytes: 2, HasSpace: 4, Error: 8, End: 16 } as const;

interface StreamState {
  status: number;
  readonly writes: boolean;
  readonly endpoint: StreamEndpoint;
  errno: number;
  delegate: number;
  client: StreamClient;
  announced: boolean;
  /** The modes the stream is scheduled in, by run loop. */
  readonly schedules: Map<number, Set<string>>;
  /** The dispatch queue that gets the events instead of a run loop. */
  dispatchQueue: number;
  /** Whether the delegate has an event to come; the stream is retained until then. */
  queued: boolean;
}

/** NSInputStream and NSOutputStream, which are also CFReadStream and CFWriteStream. */
export class Streams implements LoopSource {
  readonly #states = new Map<number, StreamState>();
  #delivery = 0;
  constructor(private readonly files: HostFiles) {}

  get(self: number): StreamState {
    const state = this.#states.get(self);
    if (!state) throw new Error("NSStream is not initialized.");
    return state;
  }
  initialize(self: number, writes: boolean, endpoint: StreamEndpoint): number {
    this.#states.set(self, {
      status: Status.NotOpen,
      writes,
      endpoint,
      errno: 0,
      delegate: 0,
      client: NO_CLIENT,
      announced: false,
      schedules: new Map(),
      dispatchQueue: 0,
      queued: false,
    });
    endpoint.watch?.(() => {
      if (this.#states.has(self)) this.queue(self);
    });
    return self;
  }
  async open(self: number): Promise<void> {
    const state = this.get(self);
    if (state.status !== Status.NotOpen) return;
    state.status = Status.Open;
    const errno = await state.endpoint.open();
    if (errno) this.fail(state, errno);
    this.queue(self);
  }
  private fail(state: StreamState, errno: number): number {
    state.errno = errno;
    state.status = Status.Error;
    return FAILED;
  }
  async close(self: number): Promise<void> {
    const state = this.get(self);
    if (state.status !== Status.Closed) await state.endpoint.close();
    state.status = Status.Closed;
    await this.drop(state, self);
  }
  read(self: number, buffer: number, length: number): HostResult | Promise<HostResult> {
    const state = this.get(self);
    if (state.status === Status.AtEnd) return 0;
    if (state.status !== Status.Open || state.writes) return FAILED;
    return this.wait(self, state) ?? this.transfer(self, state, buffer, length);
  }
  write(self: number, buffer: number, length: number): HostResult | Promise<HostResult> {
    const state = this.get(self);
    if (state.status !== Status.Open || !state.writes) return FAILED;
    if (length) return this.wait(self, state) ?? this.transfer(self, state, buffer, length);
    state.status = Status.AtEnd;
    this.queue(self);
    return 0;
  }
  /** Parks the call until the other end of the stream makes room or brings bytes. */
  private wait(self: number, state: StreamState): HostRepeat | undefined {
    const { endpoint } = state;
    const blocked = () => state.status === Status.Open && !endpoint.ready() && !endpoint.ended();
    if (!endpoint.watch || !blocked()) return undefined;
    return { again: true, wait: () => (blocked() ? undefined : self) };
  }
  private async transfer(
    self: number,
    state: StreamState,
    buffer: number,
    length: number,
  ): Promise<number> {
    const count = await state.endpoint.transfer(buffer, length);
    if (count < 0) this.fail(state, -count);
    else if (!count && length) state.status = Status.AtEnd;
    this.queue(self);
    return Math.max(FAILED, count);
  }
  /** Unread bytes that already are in guest memory, for a stream over them. */
  lend(self: number, limit: number): { readonly address: number; readonly length: number } {
    const state = this.get(self);
    const lent = state.status === Status.Open ? state.endpoint.lend?.(limit) : undefined;
    if (!lent) return { address: 0, length: 0 };
    if (!lent.length) state.status = Status.AtEnd;
    this.queue(self);
    return lent.length ? lent : { address: 0, length: 0 };
  }
  /** Whether a read or write would move bytes without waiting. */
  available(self: number): boolean {
    const { status, endpoint } = this.get(self);
    return status === Status.Open && endpoint.ready();
  }
  async property(self: number, key: number): Promise<number> {
    return key ? this.get(self).endpoint.property(this.files.host.text(key)) : 0;
  }
  async setProperty(self: number, value: number, key: number): Promise<number> {
    if (!key) return 0;
    const state = this.get(self),
      name = this.files.host.text(key);
    if (!(await state.endpoint.setProperty(name, value))) return 0;
    if (name === StreamProperty.FileOffset && state.status === Status.AtEnd)
      state.status = Status.Open;
    return 1;
  }
  /** The path of a file URL as an NSString, or 0 for any other URL. */
  async filePath(url: number): Promise<number> {
    const { host } = this.files;
    if (!url || !(await host.send(url, "isFileURL"))) return 0;
    return this.files.sendNumber(url, "path");
  }
  setDelegate(self: number, delegate: number): void {
    this.get(self).delegate = delegate;
    this.queue(self);
  }
  async setClient(self: number, client: StreamClient): Promise<void> {
    const state = this.get(self),
      old = state.client;
    state.client = client;
    await old.release();
    this.queue(self);
  }
  schedule(self: number, loop: number, mode: string): void {
    const { schedules } = this.get(self);
    schedules.set(loop, (schedules.get(loop) ?? new Set()).add(mode));
    this.queue(self);
  }
  async unschedule(self: number, loop: number, mode: string): Promise<void> {
    const state = this.get(self),
      modes = state.schedules.get(loop);
    modes?.delete(mode);
    if (!modes?.size) await this.leave(self, state, loop);
  }
  private async leave(self: number, state: StreamState, loop: number): Promise<void> {
    if (state.schedules.delete(loop) && !state.schedules.size) await this.drop(state, self);
  }
  /** Sends the events to a dispatch queue, which takes the stream off its run loops. */
  async setDispatchQueue(self: number, queue: number): Promise<void> {
    const state = this.get(self),
      dispatch = this.files.host.blocks();
    const previous = state.dispatchQueue;
    if (queue) dispatch.retainQueue(queue);
    state.dispatchQueue = queue;
    state.schedules.clear();
    if (previous) await dispatch.releaseQueue(previous);
    await this.drop(state, self);
    this.queue(self);
  }
  /** Has a run loop or queue of an open stream give the delegate its next event. */
  private queue(self: number): void {
    const state = this.get(self);
    if (state.status === Status.Open && state.endpoint.ended()) state.status = Status.AtEnd;
    if (state.queued || !(state.delegate || state.client.events)) return;
    if (!(state.schedules.size || state.dispatchQueue) || !this.eventful(state)) return;
    state.queued = true;
    this.files.host.retain(self);
    if (state.dispatchQueue) this.dispatch(self, state.dispatchQueue);
  }
  private eventful({ status, announced, endpoint }: StreamState): boolean {
    if (status === Status.NotOpen || status === Status.Closed) return false;
    return status !== Status.Open || !announced || endpoint.ready();
  }
  private dispatch(self: number, queue: number): void {
    const { host } = this.files;
    this.#delivery ||= host.hostGate({ name: "stream event" }, async (args) => {
      const state = this.#states.get(args(0));
      if (state?.queued) await this.handOver(args(0), state);
    });
    host.blocks().enqueueFunction(queue, this.#delivery, [self]);
  }
  private async drop(state: StreamState, self: number): Promise<void> {
    if (!state.queued) return;
    state.queued = false;
    await this.files.host.release(self);
  }
  private scheduled(loop: number, mode: string): readonly [number, StreamState][] {
    if (!this.#states.size) return NONE;
    return [...this.#states].filter(([, state]) => {
      const modes = state.schedules.get(loop);
      return modes !== undefined && this.files.host.inMode(loop, modes, mode);
    });
  }
  private async handOver(self: number, state: StreamState): Promise<void> {
    state.queued = false;
    try {
      await this.deliver(self, state);
    } finally {
      await this.files.host.release(self);
    }
  }
  pump(loop: number, mode: string): Eventually<boolean> {
    return this.ready(loop, mode) && this.deliverAll(loop, mode);
  }
  private async deliverAll(loop: number, mode: string): Promise<boolean> {
    let handled = false;
    for (const [self, state] of this.scheduled(loop, mode)) {
      if (!state.queued) continue;
      handled = true;
      await this.handOver(self, state);
    }
    return handled;
  }
  waiting(loop: number, mode: string): boolean {
    return this.scheduled(loop, mode).some(([, state]) => state.status !== Status.Closed);
  }
  ready(loop: number, mode: string): boolean {
    return this.scheduled(loop, mode).some(([, state]) => state.queued);
  }
  pending(): number {
    return [...this.#states.values()].filter((state) => state.queued).length;
  }
  async forget(loop: number): Promise<void> {
    for (const [self, state] of [...this.#states]) await this.leave(self, state, loop);
  }
  private async deliver(self: number, state: StreamState): Promise<void> {
    const { delegate, client } = state;
    const event = this.nextEvent(state);
    if (delegate) await this.files.host.send(delegate, "stream:handleEvent:", [self, event]);
    if (client.events & event) await client.call(self, event);
    if (event === Event.Opened) this.queue(self);
  }
  private nextEvent(state: StreamState): number {
    if (state.status === Status.Error) return Event.Error;
    if (!state.announced) {
      state.announced = true;
      return Event.Opened;
    }
    if (state.status === Status.AtEnd) return Event.End;
    return state.writes ? Event.HasSpace : Event.HasBytes;
  }
  async destroy(self: number): Promise<void> {
    const state = this.#states.get(self);
    if (state) {
      await this.close(self);
      this.#states.delete(self);
      if (state.dispatchQueue) await this.files.host.blocks().releaseQueue(state.dispatchQueue);
      await state.client.release();
      await state.endpoint.dispose();
    }
    this.files.host.destroy(self);
  }
}
