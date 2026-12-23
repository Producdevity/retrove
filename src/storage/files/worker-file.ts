import { deferred } from "./deferred";
import type { FileSink, WriteOptions } from "./file-writer";
import {
  CHUNK_BYTES,
  FileMessage,
  restoreError,
  type FileRequest,
  type FileResponse,
} from "./protocol";

const MAX_BUFFERS = 4;
type Post = (request: FileRequest, transfer?: Transferable[]) => void;
type Reply = Exclude<FileResponse, { type: typeof FileMessage.Ready }>;

/** The page's side of one file that the worker writes. */
export class WorkerFile implements FileSink {
  /** Settles once the worker has closed the file. */
  readonly #closed = deferred<number>();
  readonly #opened = deferred();
  #failure: Error | undefined;
  #finished = false;
  #progress: (bytes: number) => void = () => undefined;
  readonly #free: ArrayBuffer[] = [];
  #buffers = 0;
  #returned: (() => void) | undefined;
  #batch: Uint8Array | undefined;
  #filled = 0;

  constructor(
    private readonly id: number,
    path: readonly string[],
    private readonly post: Post,
  ) {
    this.#closed.promise.catch(() => undefined);
    post({ type: FileMessage.Open, id, path });
  }
  get opened(): Promise<void> {
    return this.#opened.promise;
  }
  /** Returns whether the worker is through with the file. */
  receive(reply: Reply): boolean {
    if (reply.type === FileMessage.Opened) this.#opened.resolve();
    else if (reply.type === FileMessage.Written) {
      if (reply.buffer) this.#free.push(reply.buffer);
      this.#returned?.();
      this.#progress(reply.total);
    } else if (reply.type === FileMessage.Done) {
      this.#finished = true;
      this.#closed.resolve(reply.total);
    } else this.fail(restoreError(reply.error));
    return this.#finished;
  }
  fail(error: Error): void {
    this.#finished = true;
    this.#failure = error;
    this.#opened.reject(error);
    this.#closed.reject(error);
    this.#returned?.();
  }
  async write(
    source: Blob | ReadableStream<Uint8Array>,
    { progress, signal }: WriteOptions = {},
  ): Promise<number> {
    if (progress) this.#progress = progress;
    if (source instanceof Blob) return this.#blob(source, signal);
    const sink = new WritableStream<Uint8Array>({
      start: (controller) => {
        // A failure ends the pipe even while it waits for its source.
        this.#closed.promise.catch((error: unknown) => controller.error(error));
      },
      write: (chunk) => this.#take(chunk),
      close: () => this.#finish(),
      abort: () => this.discard(),
    });
    await source.pipeTo(sink, signal ? { signal } : {});
    return this.#closed.promise;
  }
  async discard(): Promise<void> {
    if (!this.#finished) this.post({ type: FileMessage.Stop, id: this.id });
    await this.#closed.promise.catch(() => undefined);
  }
  async #blob(blob: Blob, signal: AbortSignal | undefined): Promise<number> {
    const stop = (): void => void this.discard();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      if (signal?.aborted) await this.discard();
      else this.post({ type: FileMessage.Blob, id: this.id, blob });
      const total = await this.#closed.promise;
      // The worker can finish before it hears of the stop.
      signal?.throwIfAborted();
      return total;
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }
  /** Copies into reused buffers, so the source keeps its own and small chunks travel together. */
  async #take(chunk: Uint8Array): Promise<void> {
    for (let taken = 0; taken < chunk.byteLength;) {
      if (this.#filled === CHUNK_BYTES) this.#send();
      this.#batch ??= new Uint8Array(await this.#buffer());
      const part = chunk.subarray(taken, taken + CHUNK_BYTES - this.#filled);
      this.#batch.set(part, this.#filled);
      this.#filled += part.byteLength;
      taken += part.byteLength;
    }
  }
  /** The last bytes leave only when the source ended well, so a file of full size is a whole one. */
  async #finish(): Promise<void> {
    this.#send();
    this.post({ type: FileMessage.Finish, id: this.id });
    await this.#closed.promise;
  }
  #send(): void {
    const buffer = this.#batch?.buffer;
    if (!(buffer instanceof ArrayBuffer)) return;
    this.post({ type: FileMessage.Bytes, id: this.id, buffer, length: this.#filled }, [buffer]);
    this.#batch = undefined;
    this.#filled = 0;
  }
  async #buffer(): Promise<ArrayBuffer> {
    for (;;) {
      if (this.#failure) throw this.#failure;
      const free = this.#free.pop();
      if (free) return free;
      if (this.#buffers < MAX_BUFFERS) {
        this.#buffers += 1;
        return new ArrayBuffer(CHUNK_BYTES);
      }
      const { promise, resolve } = deferred();
      this.#returned = resolve;
      await promise;
    }
  }
}
