import type { HostFiles } from "./host-files";
import { MemoryEndpoint, StreamErrno, type StreamEndpoint } from "./stream-endpoints";

/** A ring of bytes on their way from one stream to another. */
class Pipe {
  readonly watchers: (() => void)[] = [];
  /** Whether the writing end is closed. */
  finished = false;
  /** Whether the reading end is closed. */
  abandoned = false;
  length = 0;
  #start = 0;
  readonly #bytes: Uint8Array;
  constructor(capacity: number) {
    this.#bytes = new Uint8Array(capacity);
  }
  get room(): number {
    return this.#bytes.length - this.length;
  }
  put(bytes: Uint8Array): void {
    const end = (this.#start + this.length) % this.#bytes.length;
    const head = bytes.subarray(0, this.#bytes.length - end);
    this.#bytes.set(head, end);
    this.#bytes.set(bytes.subarray(head.length));
    this.length += bytes.length;
    this.changed();
  }
  take(limit: number): Uint8Array {
    const result = new Uint8Array(Math.min(limit, this.length));
    const head = this.#bytes.subarray(this.#start, this.#start + result.length);
    result.set(head);
    result.set(this.#bytes.subarray(0, result.length - head.length), head.length);
    this.#start = (this.#start + result.length) % this.#bytes.length;
    this.length -= result.length;
    this.changed();
    return result;
  }
  changed(): void {
    for (const watcher of this.watchers) watcher();
  }
}

abstract class PipeEndpoint extends MemoryEndpoint {
  constructor(
    protected readonly files: HostFiles,
    protected readonly pipe: Pipe,
  ) {
    super();
  }
  watch(changed: () => void): void {
    this.pipe.watchers.push(changed);
  }
}
class PipeReader extends PipeEndpoint {
  override async close(): Promise<void> {
    this.pipe.abandoned = true;
    this.pipe.changed();
  }
  override ready(): boolean {
    return this.pipe.length > 0;
  }
  override ended(): boolean {
    return this.pipe.finished && !this.pipe.length;
  }
  async transfer(buffer: number, length: number): Promise<number> {
    const bytes = this.pipe.take(length);
    this.files.host.cpu.write(buffer, bytes);
    return bytes.length;
  }
}
class PipeWriter extends PipeEndpoint {
  override async close(): Promise<void> {
    this.pipe.finished = true;
    this.pipe.changed();
  }
  override ready(): boolean {
    return this.pipe.abandoned || this.pipe.room > 0;
  }
  async transfer(buffer: number, length: number): Promise<number> {
    if (this.pipe.abandoned) return -StreamErrno.BrokenPipe;
    const count = Math.min(length, this.pipe.room);
    this.pipe.put(this.files.host.cpu.read(buffer, count).slice());
    return count;
  }
}

/** The two ends of a buffer: what is written to one is read from the other. */
export function pipeEndpoints(
  files: HostFiles,
  capacity: number,
): { readonly reads: StreamEndpoint; readonly writes: StreamEndpoint } {
  const pipe = new Pipe(Math.max(1, capacity));
  return { reads: new PipeReader(files, pipe), writes: new PipeWriter(files, pipe) };
}
