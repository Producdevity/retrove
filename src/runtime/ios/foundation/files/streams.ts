import { Open } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import { DataField } from "../data";
import { ErrorDomain } from "../host/constants";
import type { HostFiles } from "./host-files";

const STREAM = "NSStream";
const INPUT = "NSInputStream";
const OUTPUT = "NSOutputStream";
const DELIVER = "retrove_deliverStreamEvent";
const FAILED = -1;
const APPEND = Open.WriteOnly | Open.Create | Open.Append;
const TRUNCATE = Open.WriteOnly | Open.Create | Open.Truncate;
const FILE_PERMISSIONS = 0o644;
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
  descriptor: number;
  offset: number;
  errno: number;
  delegate: number;
  announced: boolean;
  scheduled: boolean;
  queued: boolean;
}

/** NSInputStream and NSOutputStream over files, and input streams over NSData. */
class Streams {
  readonly #states = new Map<number, StreamState>();
  #deliver = 0;
  constructor(private readonly files: HostFiles) {}

  get(self: number): StreamState {
    const state = this.#states.get(self);
    if (!state) throw new Error("NSStream is not initialized.");
    return state;
  }
  initialize(self: number, source: { path?: number; data?: number; flags?: number }): number {
    const { retain } = this.files.host;
    this.#states.set(self, {
      status: Status.NotOpen,
      writes: source.flags !== undefined,
      path: retain(source.path ?? 0),
      data: retain(source.data ?? 0),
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
    const count = await this.files.invoke("_write", state.descriptor, buffer, length);
    if (count < 0) return this.fail(state);
    await this.queue(self);
    return count;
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
  for (const [initializer, factory, key] of [
    ["initWithFileAtPath:", "inputStreamWithFileAtPath:", "path"],
    ["initWithData:", "inputStreamWithData:", "data"],
  ] as const) {
    method(INPUT, false, initializer, (self, args) =>
      streams.initialize(self, { [key]: args(Argument.First) }),
    );
    method(INPUT, true, factory, (cls, args) =>
      host.autorelease(streams.initialize(host.alloc(cls), { [key]: args(Argument.First) })),
    );
  }
  const output = (self: number, path: number, append: number) =>
    streams.initialize(self, { path, flags: append ? APPEND : TRUNCATE });
  method(OUTPUT, false, "initToFileAtPath:append:", (self, args) =>
    output(self, args(Argument.First), args(Argument.Second)),
  );
  method(OUTPUT, true, "outputStreamToFileAtPath:append:", (cls, args) =>
    host.autorelease(output(host.alloc(cls), args(Argument.First), args(Argument.Second))),
  );
  method(INPUT, false, "read:maxLength:", (self, args) =>
    streams.read(self, args(Argument.First), args(Argument.Second)),
  );
  method(OUTPUT, false, "write:maxLength:", (self, args) =>
    streams.write(self, args(Argument.First), args(Argument.Second)),
  );
  method(INPUT, false, "hasBytesAvailable", (self) =>
    Number(streams.get(self).status === Status.Open),
  );
  method(OUTPUT, false, "hasSpaceAvailable", (self) =>
    Number(streams.get(self).status === Status.Open),
  );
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
  method(STREAM, false, "propertyForKey:", () => 0);
  method(STREAM, false, "setProperty:forKey:", () => 0);
  method(STREAM, false, DELIVER, (self) => streams.deliver(self));
  method(STREAM, false, "dealloc", (self) => streams.destroy(self));
}
