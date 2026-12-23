import {
  CHUNK_BYTES,
  FileMessage,
  describeError,
  isLocked,
  type FileRequest,
  type FileResponse,
} from "./protocol";

/** Older browsers return promises from everything but `write`. */
type Settled<T> = T | Promise<T>;
export interface SyncHandle {
  write(bytes: Uint8Array<ArrayBuffer>, options: { at: number }): number;
  truncate(size: number): Settled<void>;
  getSize(): Settled<number>;
  flush(): Settled<void>;
  close(): Settled<void>;
}
export interface SyncFile {
  createSyncAccessHandle(): Promise<SyncHandle>;
}
export interface SyncDirectory {
  getDirectoryHandle(name: string): Promise<SyncDirectory>;
  getFileHandle(name: string): Promise<SyncFile>;
}
interface OpenFile {
  readonly handle: SyncHandle;
  total: number;
}
type Reply = (message: FileResponse, transfer: Transferable[]) => void;
type Request<T extends FileRequest["type"]> = Extract<FileRequest, { type: T }>;

const LOCK_ATTEMPTS = 10;
const LOCK_WAIT_MS = 100;

/** An earlier page can hold a file for a moment longer than it lives. */
async function lockFile(file: SyncFile): Promise<SyncHandle> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await file.createSyncAccessHandle();
    } catch (error) {
      if (!isLocked(error) || attempt === LOCK_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS));
    }
  }
}

/** The worker's side: files being written through sync access handles. */
export class SyncFiles {
  readonly #open = new Map<number, OpenFile>();
  constructor(
    private readonly root: () => Promise<SyncDirectory>,
    private readonly reply: Reply,
  ) {}

  /** Never rejects; a failure closes the file and is sent back. */
  async receive(request: FileRequest): Promise<void> {
    const { id } = request;
    try {
      if (request.type === FileMessage.Open) {
        this.#open.set(id, { handle: await this.#create(request.path), total: 0 });
        this.reply({ type: FileMessage.Opened, id }, []);
        return;
      }
      const file = this.#open.get(id);
      if (!file) return;
      if (request.type === FileMessage.Bytes) this.#bytes(file, request);
      else if (request.type === FileMessage.Blob) await this.#blob(file, request);
      else if (request.type === FileMessage.Finish) await this.#finish(id, file);
      else throw new DOMException("The write was stopped.", "AbortError");
    } catch (error) {
      await this.#fail(id, error);
    }
  }
  async #create(path: readonly string[]): Promise<SyncHandle> {
    let directory = await this.root();
    for (const name of path.slice(0, -1)) directory = await directory.getDirectoryHandle(name);
    const handle = await lockFile(await directory.getFileHandle(path.at(-1) ?? ""));
    try {
      await handle.truncate(0);
      return handle;
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
  #bytes(file: OpenFile, { id, buffer, length }: Request<typeof FileMessage.Bytes>): void {
    this.#write(file, new Uint8Array(buffer, 0, length));
    this.reply({ type: FileMessage.Written, id, total: file.total, buffer }, [buffer]);
  }
  async #blob(file: OpenFile, { id, blob }: Request<typeof FileMessage.Blob>): Promise<void> {
    while (file.total < blob.size) {
      const chunk = await blob.slice(file.total, file.total + CHUNK_BYTES).arrayBuffer();
      // Stopped while reading; the file is closed by now.
      if (this.#open.get(id) !== file) return;
      this.#write(file, new Uint8Array(chunk));
      this.reply({ type: FileMessage.Written, id, total: file.total }, []);
    }
    await this.#finish(id, file);
  }
  #write(file: OpenFile, bytes: Uint8Array<ArrayBuffer>): void {
    for (let written = 0; written < bytes.byteLength;) {
      const count = file.handle.write(bytes.subarray(written), { at: file.total });
      if (!(count > 0)) throw new Error(`The browser stopped storing at ${file.total} bytes.`);
      written += count;
      file.total += count;
    }
  }
  async #finish(id: number, { handle, total }: OpenFile): Promise<void> {
    await handle.flush();
    const size = await handle.getSize();
    if (size !== total) throw new Error(`The browser stored ${size} of ${total} bytes.`);
    this.#open.delete(id);
    await handle.close();
    this.reply({ type: FileMessage.Done, id, total }, []);
  }
  async #fail(id: number, error: unknown): Promise<void> {
    const file = this.#open.get(id);
    this.#open.delete(id);
    try {
      await file?.handle.close();
    } catch {
      // The first failure says more.
    }
    this.reply({ type: FileMessage.Failed, id, error: describeError(error) }, []);
  }
}
