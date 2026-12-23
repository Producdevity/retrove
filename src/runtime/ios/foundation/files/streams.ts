import type { Eventually } from "../../libc/files/eventually";
import { Open, Whence } from "../../libc/files/constants";
import { DataField } from "../data";
import { StreamProperty } from "../foundation-symbols";
import type { LoopSource } from "../loop-sources";
import type { HostFiles } from "./host-files";
import type { Sink } from "./stream-sinks";

/** What an idle turn finds, without an array of its own. */
const NONE: readonly never[] = [];

const FAILED = -1;
const WORD_BITS = 32;
const FILE_PERMISSIONS = 0o644;
const OUT_OF_MEMORY = 12;
/** NSStreamStatus. */
export const Status = { NotOpen: 0, Open: 2, AtEnd: 5, Closed: 6, Error: 7 } as const;
/** NSStreamEvent. */
const Event = { Opened: 1, HasBytes: 2, HasSpace: 4, Error: 8, End: 16 } as const;

interface StreamState {
  status: number;
  readonly writes: boolean;
  readonly path: number;
  readonly flags: number;
  readonly data: number;
  readonly sink: Sink | undefined;
  descriptor: number;
  offset: number;
  errno: number;
  delegate: number;
  announced: boolean;
  /** The modes the stream is scheduled in, by run loop. */
  readonly schedules: Map<number, Set<string>>;
  /** Whether the delegate has an event to come; the stream is retained until then. */
  queued: boolean;
}

/** NSInputStream and NSOutputStream over files, and input streams over NSData. */
export class Streams implements LoopSource {
  readonly #states = new Map<number, StreamState>();
  constructor(private readonly files: HostFiles) {}

  get(self: number): StreamState {
    const state = this.#states.get(self);
    if (!state) throw new Error("NSStream is not initialized.");
    return state;
  }
  initialize(
    self: number,
    source: { path?: number; data?: number; flags?: number; sink?: Sink },
  ): number {
    const { retain } = this.files.host;
    this.#states.set(self, {
      status: Status.NotOpen,
      writes: source.flags !== undefined,
      path: retain(source.path ?? 0),
      data: retain(source.data ?? 0),
      sink: source.sink,
      flags: source.flags ?? Open.ReadOnly,
      descriptor: FAILED,
      offset: 0,
      errno: 0,
      delegate: 0,
      announced: false,
      schedules: new Map(),
      queued: false,
    });
    return self;
  }
  async open(self: number): Promise<void> {
    const state = this.get(self);
    if (state.status !== Status.NotOpen) return;
    state.status = Status.Open;
    if (state.path) {
      const path = this.files.host.utf8(state.path);
      state.descriptor = await this.files.invoke("_open", path, state.flags, FILE_PERMISSIONS);
      if (state.descriptor < 0) this.fail(state);
    }
    this.queue(self);
  }
  private fail(state: StreamState): number {
    state.errno = this.files.errno();
    state.status = Status.Error;
    return FAILED;
  }
  async close(self: number): Promise<void> {
    const state = this.get(self);
    if (state.descriptor >= 0) await this.files.invoke("_close", state.descriptor);
    state.descriptor = FAILED;
    state.status = Status.Closed;
    await this.drop(self, state);
  }
  async read(self: number, buffer: number, length: number): Promise<number> {
    const state = this.get(self);
    if (state.status === Status.AtEnd) return 0;
    if (state.status !== Status.Open || state.writes) return FAILED;
    const count = state.path
      ? await this.files.invoke("_read", state.descriptor, buffer, length)
      : this.copy(state, buffer, length);
    if (count < 0) return this.fail(state);
    if (!count && length) state.status = Status.AtEnd;
    this.queue(self);
    return count;
  }
  private copy(state: StreamState, buffer: number, length: number): number {
    const { read, cpu } = this.files.host;
    const count = Math.min(length, read(state.data + DataField.Length) - state.offset);
    if (count > 0)
      cpu.write(buffer, cpu.read(read(state.data + DataField.Bytes) + state.offset, count).slice());
    state.offset += count;
    return count;
  }
  async write(self: number, buffer: number, length: number): Promise<number> {
    const state = this.get(self);
    if (state.status !== Status.Open || !state.writes) return FAILED;
    if (!length) {
      state.status = Status.AtEnd;
      this.queue(self);
      return 0;
    }
    const count = state.sink
      ? this.store(state, state.sink, buffer, length)
      : await this.files.invoke("_write", state.descriptor, buffer, length);
    if (count < 0) return state.sink ? FAILED : this.fail(state);
    this.queue(self);
    return count;
  }
  private store(state: StreamState, sink: Sink, buffer: number, length: number): number {
    if (sink.write(this.files.host.cpu.read(buffer, length).slice())) return length;
    state.errno = OUT_OF_MEMORY;
    state.status = Status.Error;
    return FAILED;
  }
  hasSpace(self: number): boolean {
    const state = this.get(self);
    return state.status === Status.Open && !state.sink?.full;
  }
  /** An autoreleased snapshot of the bytes a memory stream holds, or 0 for any other property. */
  async property(self: number, key: number): Promise<number> {
    const { host } = this.files;
    if (key && host.text(key) === StreamProperty.FileOffset) return this.fileOffset(self);
    const bytes =
      key && host.text(key) === StreamProperty.DataWritten
        ? this.get(self).sink?.contents()
        : undefined;
    if (!bytes) return 0;
    const pointer = host.heap.alloc(Math.max(1, bytes.length));
    try {
      host.cpu.write(pointer, bytes);
      return host.autorelease(host.dataFrom(pointer, bytes.length));
    } finally {
      host.heap.free(pointer);
    }
  }
  private async fileOffset(self: number): Promise<number> {
    const { descriptor } = this.get(self);
    if (descriptor < 0) return 0;
    const offset = await this.files.invoke("_lseek", descriptor, 0, 0, Whence.Current);
    return offset < 0 ? 0 : this.files.host.property(offset);
  }
  /** Moves an open file stream; every other property belongs to sockets, which are not available. */
  async setProperty(self: number, value: number, key: number): Promise<number> {
    const { host } = this.files;
    const state = this.get(self);
    if (!key || !value || host.text(key) !== StreamProperty.FileOffset || state.descriptor < 0)
      return 0;
    const offset = await host.send(value, "longLongValue");
    if (typeof offset !== "bigint" || offset < BigInt(0)) return 0;
    const low = Number(BigInt.asUintN(WORD_BITS, offset)),
      high = Number(offset >> BigInt(WORD_BITS));
    if ((await this.files.invoke("_lseek", state.descriptor, low, high, Whence.Set)) < 0) return 0;
    if (state.status === Status.AtEnd) state.status = Status.Open;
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
    if (state.schedules.delete(loop) && !state.schedules.size) await this.drop(self, state);
  }
  /** Has a run loop of an open stream give the delegate its next event. */
  private queue(self: number): void {
    const state = this.get(self);
    if (
      !state.schedules.size ||
      !state.delegate ||
      state.queued ||
      state.status === Status.NotOpen ||
      state.status === Status.Closed
    )
      return;
    state.queued = true;
    this.files.host.retain(self);
  }
  private async drop(self: number, state: StreamState): Promise<void> {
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
  pump(loop: number, mode: string): Eventually<boolean> {
    return this.ready(loop, mode) && this.deliverAll(loop, mode);
  }
  private async deliverAll(loop: number, mode: string): Promise<boolean> {
    let handled = false;
    for (const [self, state] of this.scheduled(loop, mode)) {
      if (!state.queued) continue;
      handled = true;
      state.queued = false;
      try {
        await this.deliver(self, state);
      } finally {
        await this.files.host.release(self);
      }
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
    if (!state.delegate) return;
    const event = this.nextEvent(state);
    await this.files.host.send(state.delegate, "stream:handleEvent:", [self, event]);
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
      await this.files.host.release(state.path);
      await this.files.host.release(state.data);
    }
    this.files.host.destroy(self);
  }
}
