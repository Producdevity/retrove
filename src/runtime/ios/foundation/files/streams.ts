import { Open, Whence } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import { DataField } from "../data";
import { StreamProperty } from "../foundation-symbols";
import { ErrorDomain } from "../host/constants";
import type { HostFiles } from "./host-files";
import { installStreamFactories } from "./stream-factories";
import type { Sink } from "./stream-sinks";

const STREAM = "NSStream";
export const INPUT = "NSInputStream";
export const OUTPUT = "NSOutputStream";
const DELIVER = "retrove_deliverStreamEvent";
const FAILED = -1;
const WORD_BITS = 32;
const FILE_PERMISSIONS = 0o644;
const OUT_OF_MEMORY = 12;
/** NSStreamStatus. */
const Status = { NotOpen: 0, Open: 2, AtEnd: 5, Closed: 6, Error: 7 } as const;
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
  scheduled: boolean;
  queued: boolean;
}

/** NSInputStream and NSOutputStream over files, and input streams over NSData. */
export class Streams {
  readonly #states = new Map<number, StreamState>();
  #deliver = 0;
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
      scheduled: false,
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
    await this.queue(self);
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
    await this.queue(self);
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
      await this.queue(self);
      return 0;
    }
    const count = state.sink
      ? this.store(state, state.sink, buffer, length)
      : await this.files.invoke("_write", state.descriptor, buffer, length);
    if (count < 0) return state.sink ? FAILED : this.fail(state);
    await this.queue(self);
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
  setScheduled(self: number, scheduled: boolean): Promise<void> {
    this.get(self).scheduled = scheduled;
    return this.queue(self);
  }
  /** Asks the run loop for the next delegate event of an open, scheduled stream. */
  private async queue(self: number): Promise<void> {
    const state = this.get(self);
    if (!state.scheduled || !state.delegate || state.queued || state.status === Status.NotOpen)
      return;
    state.queued = true;
    this.#deliver ||= this.files.host.heap.string(DELIVER);
    await this.files.host.send(self, "performSelector:withObject:afterDelay:", [
      this.#deliver,
      0,
      0,
      0,
    ]);
  }
  async deliver(self: number): Promise<void> {
    const state = this.get(self);
    state.queued = false;
    if (!state.scheduled || !state.delegate || state.status === Status.Closed) return;
    const event = this.nextEvent(state);
    const opened = event === Event.Opened;
    await this.files.host.send(state.delegate, "stream:handleEvent:", [self, event]);
    if (opened && this.#states.has(self)) await this.queue(self);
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

export function installFileStreams(files: HostFiles): void {
  const { host } = files;
  const { method } = host;
  const streams = new Streams(files);
  host.hostClass(STREAM, "NSObject");
  host.hostClass(INPUT, STREAM);
  host.hostClass(OUTPUT, STREAM);
  installStreamLifecycle(files, streams);
  installStreamFactories(files, streams);
  method(INPUT, false, "read:maxLength:", (self, args) =>
    streams.read(self, args(Argument.First), args(Argument.Second)),
  );
  // Streams are read through a private copy, so no internal buffer can be lent out.
  method(INPUT, false, "getBuffer:length:", (_self, args) => {
    if (args(Argument.Second)) host.write(args(Argument.Second), 0);
    return 0;
  });
  method(OUTPUT, false, "write:maxLength:", (self, args) =>
    streams.write(self, args(Argument.First), args(Argument.Second)),
  );
  method(INPUT, false, "hasBytesAvailable", (self) =>
    Number(streams.get(self).status === Status.Open),
  );
  method(OUTPUT, false, "hasSpaceAvailable", (self) => Number(streams.hasSpace(self)));
}

function installStreamLifecycle(files: HostFiles, streams: Streams): void {
  const { method } = files.host;
  method(STREAM, false, "open", (self) => streams.open(self));
  method(STREAM, false, "close", (self) => streams.close(self));
  method(STREAM, false, "streamStatus", (self) => streams.get(self).status);
  method(STREAM, false, "streamError", (self) => {
    const { status, errno } = streams.get(self);
    return status === Status.Error ? files.makeError(errno, ErrorDomain.POSIX) : 0;
  });
  method(STREAM, false, "delegate", (self) => streams.get(self).delegate);
  method(STREAM, false, "setDelegate:", (self, args) => {
    streams.get(self).delegate = args(Argument.First);
  });
  method(STREAM, false, "scheduleInRunLoop:forMode:", (self) => streams.setScheduled(self, true));
  method(STREAM, false, "removeFromRunLoop:forMode:", (self) => streams.setScheduled(self, false));
  method(STREAM, false, "propertyForKey:", (self, args) =>
    streams.property(self, args(Argument.First)),
  );
  method(STREAM, false, "setProperty:forKey:", (self, args) =>
    streams.setProperty(self, args(Argument.First), args(Argument.Second)),
  );
  method(STREAM, false, DELIVER, (self) => streams.deliver(self));
  method(STREAM, false, "dealloc", (self) => streams.destroy(self));
}
