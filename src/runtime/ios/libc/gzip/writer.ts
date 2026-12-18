import { ZStream, deflate, deflateInit2 } from "../../../../../web/vendor/pako-zlib.mjs";
import {
  DEFAULT_BUFFER_BYTES,
  DEFAULT_LEVEL,
  DEFLATED,
  Flush,
  GZIP_WINDOW_BITS,
  MAX_LEVEL,
  MAX_STRATEGY,
  MEM_LEVEL,
  MIN_CHUNK_BYTES,
  Whence,
  ZCode,
  type Failure,
} from "./codes";

const OUTPUT_FACTOR = 2;

/** Where compressed bytes go; a failure carries the message for gzerror. */
export interface GzSink {
  write(bytes: Uint8Array): Promise<Failure | undefined>;
}

/** zlib's gzwrite engine: one gzip member per file, written as the data arrives. */
export class GzWriter {
  position = 0;
  failure: Failure | undefined;
  private stream: ZStream | undefined;
  private skipping = 0;
  private retired = false;

  constructor(
    private readonly sink: GzSink,
    private level: number,
    private strategy: number,
    public size = DEFAULT_BUFFER_BYTES,
  ) {}

  get started(): boolean {
    return this.stream !== undefined;
  }
  get tell(): number {
    return this.position + this.skipping;
  }
  private get chunk(): number {
    return Math.max(this.size * OUTPUT_FACTOR, MIN_CHUNK_BYTES);
  }

  /** Returns the number of bytes accepted; 0 when writing failed. */
  async write(bytes: Uint8Array): Promise<number> {
    if (this.failure) return 0;
    if (!(await this.zeros())) return 0;
    if (!bytes.length) return 0;
    if (!(await this.compress(bytes, Flush.None))) return 0;
    this.position += bytes.length;
    return bytes.length;
  }

  /** Returns zlib's code for the file's state after the flush. */
  async flush(mode: number): Promise<number> {
    if (!(await this.zeros())) return this.failure?.code ?? ZCode.Errno;
    await this.compress(new Uint8Array(0), mode);
    return this.failure?.code ?? ZCode.Ok;
  }

  async finish(): Promise<number> {
    if (this.retired && !this.stream) return this.failure?.code ?? ZCode.Ok;
    return this.flush(Flush.Finish);
  }

  /**
   * pako has no deflateParams, so a change after data was written ends the current gzip member
   * and the next write starts a new one with the new parameters.
   */
  async setParams(level: number, strategy: number): Promise<number> {
    if (this.failure) return this.failure.code;
    if (level === this.level && strategy === this.strategy) return ZCode.Ok;
    if (level < DEFAULT_LEVEL || level > MAX_LEVEL || strategy < 0 || strategy > MAX_STRATEGY)
      return ZCode.StreamError;
    if (this.stream) {
      if (!(await this.compress(new Uint8Array(0), Flush.Finish))) return ZCode.Errno;
      this.stream = undefined;
      this.retired = true;
    }
    this.level = level;
    this.strategy = strategy;
    return ZCode.Ok;
  }

  /** Seeking forward writes zeros before the next write; backward seeks are impossible. */
  seek(offset: number, whence: number): number | undefined {
    if (whence !== Whence.Set && whence !== Whence.Current) return undefined;
    const distance = whence === Whence.Set ? offset - this.position : offset + this.skipping;
    if (distance < 0) return undefined;
    this.skipping = distance;
    return this.position + distance;
  }

  clear(): void {
    this.failure = undefined;
  }

  private async zeros(): Promise<boolean> {
    while (this.skipping > 0) {
      const count = Math.min(this.skipping, MIN_CHUNK_BYTES);
      if (!(await this.compress(new Uint8Array(count), Flush.None))) return false;
      this.position += count;
      this.skipping -= count;
    }
    return true;
  }

  private open(): ZStream | undefined {
    if (this.stream) return this.stream;
    const stream = new ZStream();
    const code = deflateInit2(
      stream,
      this.level,
      DEFLATED,
      GZIP_WINDOW_BITS,
      MEM_LEVEL,
      this.strategy,
    );
    if (code !== ZCode.Ok) {
      this.failure = { code: ZCode.MemError, message: "out of memory" };
      return undefined;
    }
    this.stream = stream;
    this.retired = false;
    return stream;
  }

  private async emit(bytes: Uint8Array): Promise<boolean> {
    if (!bytes.length) return true;
    const failure = await this.sink.write(bytes);
    if (failure) this.failure = failure;
    return !failure;
  }

  private async compress(bytes: Uint8Array, flush: number): Promise<boolean> {
    const stream = this.open();
    if (!stream) return false;
    stream.input = bytes;
    stream.next_in = 0;
    stream.avail_in = bytes.length;
    for (;;) {
      const output = new Uint8Array(this.chunk);
      stream.output = output;
      stream.next_out = 0;
      stream.avail_out = output.length;
      const code = deflate(stream, flush);
      if (!(await this.emit(output.subarray(0, stream.next_out)))) return false;
      if (code === ZCode.StreamEnd) return true;
      if (code !== ZCode.Ok && code !== ZCode.BufError) {
        this.failure = { code, message: stream.msg || "internal error: deflate failed" };
        return false;
      }
      if (stream.avail_out !== 0 && !stream.avail_in) return true;
    }
  }
}
