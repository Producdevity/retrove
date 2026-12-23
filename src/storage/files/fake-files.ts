import { FileWriter, type FilePort } from "./file-writer";
import { FileMessage, isFileRequest, type FileResponse } from "./protocol";
import { SyncFiles, type SyncDirectory } from "./sync-files";

const missing = (): DOMException => new DOMException("missing", "NotFoundError");
const full = (): DOMException => new DOMException("full", "QuotaExceededError");

class FakeHandle {
  #open = true;
  constructor(
    private readonly disk: FakeDisk,
    private readonly path: string,
  ) {}
  #bytes(): Uint8Array {
    if (!this.#open) throw new DOMException("closed", "InvalidStateError");
    return this.disk.files.get(this.path) ?? new Uint8Array();
  }
  write(bytes: Uint8Array, { at }: { at: number }): number {
    const stored = this.#bytes();
    if (at + bytes.length > this.disk.quota) throw full();
    const taken = bytes.subarray(0, this.disk.maxWrite);
    const grown = new Uint8Array(Math.max(stored.length, at + taken.length));
    grown.set(stored);
    grown.set(taken, at);
    this.disk.files.set(this.path, grown);
    this.disk.sizes.push(taken.length);
    return taken.length;
  }
  truncate(size: number): void {
    this.disk.files.set(this.path, this.#bytes().slice(0, size));
  }
  getSize(): number {
    return this.#bytes().length;
  }
  flush(): void {
    this.#bytes();
    this.disk.flushes += 1;
  }
  close(): void {
    this.#open = false;
    this.disk.locks.delete(this.path);
  }
}

/** The origin private file system of one browser, with real locking and small limits for tests. */
export class FakeDisk {
  readonly files = new Map<string, Uint8Array<ArrayBuffer>>();
  readonly locks = new Set<string>();
  quota = Infinity;
  /** Safari names a locked file differently, and lets go of it when it is removed. */
  safari = false;
  /** The most a single write stores. */
  maxWrite = Infinity;
  flushes = 0;
  /** How many files were opened through createWritable. */
  streams = 0;
  readonly sizes: number[] = [];

  contents(path: string): number[] | undefined {
    const bytes = this.files.get(path);
    return bytes && [...bytes];
  }
  root = async (): Promise<ReturnType<FakeDisk["directory"]>> => this.directory("");
  directory(prefix: string) {
    return {
      getDirectoryHandle: async (name: string) => this.directory(`${prefix}${name}/`),
      getFileHandle: async (name: string, options?: { create?: boolean }) => {
        const path = prefix + name;
        if (!this.files.has(path)) {
          if (!options?.create) throw missing();
          this.files.set(path, new Uint8Array());
        }
        return this.#file(name, path);
      },
      removeEntry: async (name: string) => {
        if (this.locks.has(prefix + name) && !this.safari) throw this.#locked();
        if (!this.files.delete(prefix + name)) throw missing();
      },
    };
  }
  #locked(): DOMException {
    return this.safari
      ? new DOMException("The object is in an invalid state.", "InvalidStateError")
      : new DOMException("locked", "NoModificationAllowedError");
  }
  #file(name: string, path: string) {
    return {
      getFile: async () => new File([this.files.get(path) ?? new Uint8Array()], name),
      createWritable: async () => {
        if (this.locks.has(path)) throw this.#locked();
        return this.#stream(path);
      },
      createSyncAccessHandle: async () => {
        if (!this.files.has(path)) throw missing();
        if (this.locks.has(path)) throw this.#locked();
        this.locks.add(path);
        return new FakeHandle(this, path);
      },
    };
  }
  #stream(path: string): WritableStream<Uint8Array> {
    this.streams += 1;
    const bytes: number[] = [];
    return new WritableStream<Uint8Array>({
      write: (chunk) => {
        if (bytes.length + chunk.length > this.quota) throw full();
        bytes.push(...chunk);
      },
      close: () => {
        this.files.set(path, new Uint8Array(bytes));
      },
    });
  }
}

/** A worker without a thread: messages are cloned and delivered later, as between real ones. */
export function fakeWorker(root: () => Promise<SyncDirectory>, supported = true) {
  const state = {
    started: 0,
    terminated: 0,
    /** Whether the next worker to start says so. */
    answers: true,
    ready: (): void => undefined,
    stop: (_reason: string): void => undefined,
  };
  const connect = (): FilePort => {
    state.started += 1;
    let deliver: (data: unknown) => void = () => undefined;
    const send = (message: FileResponse, transfer: Transferable[]): void => {
      const copy: unknown = structuredClone(message, { transfer });
      setTimeout(() => deliver(copy));
    };
    const files = new SyncFiles(root, send);
    return {
      post(request, transfer) {
        const copy: unknown = structuredClone(request, { transfer });
        setTimeout(() => {
          if (isFileRequest(copy)) void files.receive(copy);
        });
      },
      listen(message, stopped) {
        deliver = message;
        state.stop = stopped;
        state.ready = () => send({ type: FileMessage.Ready, supported }, []);
        if (state.answers) state.ready();
      },
      terminate: () => {
        state.terminated += 1;
      },
    };
  };
  return { state, writer: new FileWriter(connect) };
}
/** A browser that has only createWritable. */
export const streamWriter = (): FileWriter => new FileWriter(() => undefined);
