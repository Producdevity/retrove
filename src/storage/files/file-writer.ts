import { deferred } from "./deferred";
import { openLocked } from "./lock";
import { FileMessage, isFileResponse, type FileRequest } from "./protocol";
import { WorkerFile } from "./worker-file";

const START_LIMIT_MS = 5_000;
const RETRY_MS = 30_000;
const Phase = { Starting: 0, Running: 1, Ended: 2 } as const;
type Phase = (typeof Phase)[keyof typeof Phase];

export interface WriteOptions {
  readonly progress?: (bytes: number) => void;
  readonly signal?: AbortSignal;
}
/** An emptied file, open for its new contents. */
export interface FileSink {
  /** Writes all of the source and closes the file; the result is the number of bytes stored. */
  write(source: Blob | ReadableStream<Uint8Array>, options?: WriteOptions): Promise<number>;
  /** Closes the file without its contents. */
  discard(): Promise<void>;
}
/** The part of a file handle that browsers without sync access handles need. */
export interface WritableFile {
  createWritable?(): Promise<WritableStream<Uint8Array>>;
}
export interface FilePort {
  post(request: FileRequest, transfer: Transferable[]): void;
  listen(message: (data: unknown) => void, stopped: (reason: string) => void): void;
  terminate(): void;
}

class StreamFile implements FileSink {
  constructor(private readonly stream: WritableStream<Uint8Array>) {}
  async write(
    source: Blob | ReadableStream<Uint8Array>,
    { progress, signal }: WriteOptions = {},
  ): Promise<number> {
    let total = 0;
    const counted = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        progress?.(total);
        controller.enqueue(chunk);
      },
    });
    const stream: ReadableStream<Uint8Array> = source instanceof Blob ? source.stream() : source;
    await stream.pipeThrough(counted).pipeTo(this.stream, signal ? { signal } : {});
    return total;
  }
  discard(): Promise<void> {
    return this.stream.abort();
  }
}

function browserPort(): FilePort | undefined {
  if (typeof Worker === "undefined") return undefined;
  const worker = new Worker(new URL("./file-worker.ts", import.meta.url), { type: "module" });
  return {
    post: (request, transfer) => worker.postMessage(request, transfer),
    listen(message, stopped) {
      worker.addEventListener("message", (event: MessageEvent<unknown>) => message(event.data));
      worker.addEventListener("messageerror", () => stopped("a message could not be read"));
      worker.addEventListener("error", (event) => stopped(event.message));
    },
    terminate: () => worker.terminate(),
  };
}

/**
 * Writes files of the origin private file system. Safari 27 leaves a full copy of everything
 * written through createWritable in its temporary folder, so a worker with sync access handles
 * comes first.
 */
export class FileWriter {
  #port: Promise<FilePort | undefined> | undefined;
  readonly #files = new Map<number, WorkerFile>();
  #next = 0;
  #retryAt = Infinity;
  #retryMs = RETRY_MS;
  constructor(private readonly connect: () => FilePort | undefined = browserPort) {}

  /** Empties the file at a path below the storage root. Undefined when the browser cannot write. */
  async open(path: readonly string[], handle: WritableFile): Promise<FileSink | undefined> {
    const port = await this.#connected();
    if (!port) {
      const stream = await openLocked(async () => handle.createWritable?.());
      return stream && new StreamFile(stream);
    }
    const id = this.#next++;
    const file = new WorkerFile(id, path, (request, transfer = []) => port.post(request, transfer));
    this.#files.set(id, file);
    await file.opened;
    return file;
  }
  #connected(): Promise<FilePort | undefined> {
    if (performance.now() >= this.#retryAt) {
      this.#retryAt = Infinity;
      this.#port = undefined;
    }
    return (this.#port ??= this.#start());
  }
  /** Every failed start doubles the wait, since each can hold up a write. */
  #retryLater(): void {
    this.#retryAt = performance.now() + this.#retryMs;
    this.#retryMs += this.#retryMs;
  }
  #start(): Promise<FilePort | undefined> {
    let port: FilePort | undefined;
    try {
      port = this.connect();
    } catch {
      this.#retryLater();
    }
    if (!port) return Promise.resolve(undefined);
    const live = port;
    const { promise, resolve } = deferred<FilePort | undefined>();
    let phase: Phase = Phase.Starting;
    const end = (): void => {
      phase = Phase.Ended;
      clearTimeout(limit);
      live.terminate();
      resolve(undefined);
    };
    const limit = setTimeout(() => {
      end();
      this.#retryLater();
    }, START_LIMIT_MS);
    live.listen(
      (message) => {
        if (phase === Phase.Ended || !isFileResponse(message)) return;
        if (message.type !== FileMessage.Ready) {
          if (this.#files.get(message.id)?.receive(message)) this.#files.delete(message.id);
        } else if (message.supported) {
          phase = Phase.Running;
          clearTimeout(limit);
          this.#retryMs = RETRY_MS;
          resolve(live);
        } else end();
      },
      (reason) => {
        if (phase === Phase.Ended) return;
        if (phase === Phase.Running) this.#port = undefined;
        else this.#retryLater();
        end();
        for (const file of this.#files.values())
          file.fail(new Error(`The file worker stopped: ${reason}`));
        this.#files.clear();
      },
    );
    return promise;
  }
}
/** One worker serves the whole page. */
export const fileWriter = new FileWriter();
