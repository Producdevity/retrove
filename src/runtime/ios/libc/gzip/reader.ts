import {
  ZStream,
  inflate,
  inflateInit2,
  inflateReset,
} from "../../../../../web/vendor/pako-zlib.mjs";
import { EMPTY, concat, joinParts } from "./bytes";
import {
  DEFAULT_BUFFER_BYTES,
  GZIP_WINDOW_BITS,
  MIN_CHUNK_BYTES,
  NEWLINE,
  Whence,
  ZCode,
  type Failure,
} from "./codes";

const Magic = { First: 0x1f, Second: 0x8b } as const;
const GZIP_MAGIC = [Magic.First, Magic.Second] as const;
const OUTPUT_FACTOR = 2;
const Phase = { Look: 0, Copy: 1, Gzip: 2, Done: 3 } as const;
type Phase = (typeof Phase)[keyof typeof Phase];

/** The descriptor a reader pulls from. An empty chunk means end of file. */
export interface GzSource {
  read(count: number): Promise<Uint8Array | Failure>;
  /** Moves the descriptor by `distance` bytes from where it is; false when it cannot seek. */
  skip(distance: number): Promise<boolean>;
  rewind(): Promise<boolean>;
}

export function isFatal(failure: Failure | undefined): boolean {
  return failure !== undefined && failure.code !== ZCode.BufError;
}

/** zlib's gzread engine: transparent gzip decoding, with plain files passed through. */
export class GzReader {
  position = 0;
  past = false;
  failure: Failure | undefined;
  private phase: Phase = Phase.Look;
  private sawMember = false;
  private sourceDone = false;
  private skipping = 0;
  private input: Uint8Array = EMPTY;
  private inputAt = 0;
  private pending: Uint8Array = EMPTY;
  private pendingAt = 0;
  private stream: ZStream | undefined;
  private used = false;

  constructor(
    private readonly source: GzSource,
    public size = DEFAULT_BUFFER_BYTES,
  ) {}

  get started(): boolean {
    return this.used;
  }
  get tell(): number {
    return this.position + this.skipping;
  }
  /** Compressed bytes read from the descriptor but not yet decoded. */
  get buffered(): number {
    return this.phase === Phase.Gzip || this.phase === Phase.Look ? this.available : 0;
  }
  get isDirect(): boolean {
    return !this.sawMember;
  }
  get unlooked(): boolean {
    return this.phase === Phase.Look && this.pendingAt >= this.pending.length;
  }
  private get available(): number {
    return this.input.length - this.inputAt;
  }

  async look(): Promise<void> {
    this.used = true;
    await this.load(GZIP_MAGIC.length);
    if (this.failure) return;
    const at = this.inputAt;
    const magic = GZIP_MAGIC.every((byte, i) => this.input[at + i] === byte);
    if (magic) {
      this.sawMember = true;
      this.beginMember();
      this.phase = Phase.Gzip;
    } else if (this.sawMember || !this.available) {
      // Bytes after the last member are ignored, as zlib does.
      this.input = EMPTY;
      this.inputAt = 0;
      this.phase = Phase.Done;
    } else this.phase = Phase.Copy;
  }

  async read(count: number): Promise<Uint8Array | undefined> {
    if (isFatal(this.failure) || !(await this.discard())) return undefined;
    return this.pull(count);
  }

  private async pull(count: number): Promise<Uint8Array | undefined> {
    const parts: Uint8Array[] = [];
    let total = 0;
    while (total < count) {
      if (this.pendingAt >= this.pending.length) {
        await this.fill();
        if (isFatal(this.failure)) return undefined;
        if (this.pendingAt >= this.pending.length) break;
      }
      const piece = this.take(count - total, false);
      parts.push(piece);
      total += piece.length;
    }
    if (total < count) this.past = true;
    this.position += total;
    return joinParts(parts, total);
  }

  /** Reads up to `limit` bytes, stopping after a newline. */
  async readLine(limit: number): Promise<Uint8Array | undefined> {
    if (isFatal(this.failure) || !(await this.discard())) return undefined;
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let done = false; !done && total < limit;) {
      if (this.pendingAt >= this.pending.length) {
        await this.fill();
        if (isFatal(this.failure)) return undefined;
        if (this.pendingAt >= this.pending.length) break;
      }
      const piece = this.take(limit - total, true);
      parts.push(piece);
      total += piece.length;
      done = piece[piece.length - 1] === NEWLINE;
    }
    if (!total) this.past = true;
    this.position += total;
    return joinParts(parts, total);
  }

  async unget(byte: number): Promise<boolean> {
    if (isFatal(this.failure) || byte < 0 || !(await this.discard())) return false;
    const room = this.pending.length - this.pendingAt;
    if (room >= this.size * OUTPUT_FACTOR) return false;
    if (this.pendingAt > 0) this.pending[--this.pendingAt] = byte;
    else {
      this.pending = concat(Uint8Array.of(byte), this.pending);
      this.pendingAt = 0;
    }
    this.position--;
    this.past = false;
    return true;
  }

  async rewind(): Promise<boolean> {
    if (isFatal(this.failure) || !(await this.source.rewind())) return false;
    this.reset();
    return true;
  }

  /** gzseek for a reading file; the new position, or undefined when it cannot move. */
  async seek(offset: number, whence: number): Promise<number | undefined> {
    if (whence !== Whence.Set && whence !== Whence.Current) return undefined;
    let distance = whence === Whence.Set ? offset - this.position : offset + this.skipping;
    this.skipping = 0;
    if (this.phase === Phase.Copy && this.position + distance >= 0) {
      const buffered = this.pending.length - this.pendingAt + this.available;
      if (!(await this.source.skip(distance - buffered))) return undefined;
      this.input = EMPTY;
      this.inputAt = 0;
      this.pending = EMPTY;
      this.pendingAt = 0;
      this.sourceDone = false;
      this.failure = undefined;
      this.past = false;
      this.position += distance;
      return this.position;
    }
    if (distance < 0) {
      distance += this.position;
      if (distance < 0 || !(await this.rewind())) return undefined;
    }
    this.skipping = distance;
    return this.position + distance;
  }

  clear(): void {
    this.past = false;
    this.failure = undefined;
  }

  private reset(): void {
    this.phase = Phase.Look;
    this.sawMember = false;
    this.sourceDone = false;
    this.skipping = 0;
    this.input = EMPTY;
    this.inputAt = 0;
    this.pending = EMPTY;
    this.pendingAt = 0;
    this.position = 0;
    this.clear();
  }

  private take(limit: number, line: boolean): Uint8Array {
    let end = Math.min(this.pending.length, this.pendingAt + limit);
    if (line) {
      const newline = this.pending.indexOf(NEWLINE, this.pendingAt);
      if (newline >= 0 && newline < end) end = newline + 1;
    }
    const piece = this.pending.subarray(this.pendingAt, end);
    this.pendingAt = end;
    return piece;
  }

  private async discard(): Promise<boolean> {
    while (this.skipping > 0) {
      const piece = await this.pull(Math.min(this.skipping, MIN_CHUNK_BYTES));
      if (!piece) return false;
      this.skipping -= piece.length;
      if (!piece.length) break;
    }
    this.skipping = 0;
    return true;
  }

  private beginMember(): void {
    if (this.stream) inflateReset(this.stream);
    else {
      this.stream = new ZStream();
      inflateInit2(this.stream, GZIP_WINDOW_BITS);
    }
  }

  private async load(minimum: number): Promise<void> {
    while (this.available < minimum && !this.sourceDone && !this.failure) {
      const chunk = await this.source.read(Math.max(this.size, MIN_CHUNK_BYTES));
      if (!(chunk instanceof Uint8Array)) this.failure = chunk;
      else if (!chunk.length) this.sourceDone = true;
      else {
        this.input = this.available ? concat(this.input.subarray(this.inputAt), chunk) : chunk;
        this.inputAt = 0;
      }
    }
  }

  private async fill(): Promise<void> {
    this.used = true;
    while (this.pendingAt >= this.pending.length && this.phase !== Phase.Done && !this.failure) {
      if (this.phase === Phase.Look) await this.look();
      else if (this.phase === Phase.Copy) await this.copy();
      else await this.decode();
    }
  }

  private async copy(): Promise<void> {
    await this.load(1);
    if (this.failure) return;
    if (!this.available) {
      this.phase = Phase.Done;
      return;
    }
    this.pending = this.input.subarray(this.inputAt);
    this.pendingAt = 0;
    this.input = EMPTY;
    this.inputAt = 0;
  }

  private async decode(): Promise<void> {
    const stream = this.stream;
    if (!stream) throw new Error("gz reader decoding without a stream");
    await this.load(1);
    if (this.failure) return;
    if (!this.available) return this.end(ZCode.BufError, "unexpected end of file");
    const output = new Uint8Array(Math.max(this.size * OUTPUT_FACTOR, MIN_CHUNK_BYTES));
    stream.input = this.input;
    stream.next_in = this.inputAt;
    stream.avail_in = this.available;
    stream.output = output;
    stream.next_out = 0;
    stream.avail_out = output.length;
    const code = inflate(stream, 0);
    const progressed = stream.next_in > this.inputAt || stream.next_out > 0;
    this.inputAt = stream.next_in;
    if (stream.next_out) {
      this.pending = output.subarray(0, stream.next_out);
      this.pendingAt = 0;
    }
    if (code === ZCode.StreamEnd) this.phase = Phase.Look;
    else if (code !== ZCode.Ok && code !== ZCode.BufError)
      this.end(ZCode.DataError, stream.msg || "compressed data error");
    else if (!progressed) this.end(ZCode.DataError, "compressed data error");
  }

  private end(code: number, message: string): void {
    this.failure = { code, message };
    this.phase = Phase.Done;
  }
}
