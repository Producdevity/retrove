import { ExceptionName, GuestRaise } from "../exceptions";
import { Open, Whence } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import { DataField } from "../data";
import type { HostWait } from "../../libc/guest-imports";
import type { DescriptorDevice } from "../../libc/files/types";
import { runTransfer } from "./device-transfers";
import { installHandleActivities } from "./file-handle-activities";
import { installHandleSources } from "./file-handle-sources";
import { installHandleWatches } from "./file-handle-watches";
import { installPipes } from "./pipes";
import { IO_CHUNK_BYTES, type HostFiles } from "./host-files";

const CLASS = "NSFileHandle";
const READ_FAILED = "NSFileHandle read failed";
const WRITE_FAILED = "NSFileHandle write failed";
const NO_LIMIT = Number.MAX_SAFE_INTEGER;
/** The descriptor of fileHandleWithNullDevice, which reads nothing and discards writes. */
export const NULL_DEVICE = -1;

interface Handle {
  readonly descriptor: number;
  /** Whether closing or deallocating the handle closes the descriptor. */
  readonly owned: boolean;
}

export class FileHandles {
  readonly #handles = new Map<number, Handle>();
  constructor(private readonly files: HostFiles) {}

  descriptor(self: number): number {
    const handle = this.#handles.get(self);
    if (handle === undefined)
      throw new GuestRaise(ExceptionName.FileHandleOperation, "NSFileHandle used after closeFile");
    return handle.descriptor;
  }
  adopt(self: number, descriptor: number, owned: boolean): number {
    this.#handles.set(self, { descriptor, owned });
    return self;
  }
  /** An autoreleased handle for `path`, or the negative errno when it cannot be opened. */
  async openPath(path: number, flags: number): Promise<number> {
    const descriptor = await this.files.invoke("_open", path, flags);
    if (descriptor < 0) return -this.files.errno();
    const { host } = this.files;
    return host.autorelease(this.adopt(host.alloc(this.files.className(CLASS)), descriptor, true));
  }
  async open(path: number, flags: number): Promise<number> {
    if (!path) return 0;
    return Math.max(0, await this.openPath(this.files.host.utf8(path), flags));
  }
  async close(self: number): Promise<void> {
    const handle = this.#handles.get(self);
    if (handle === undefined) return;
    this.#handles.delete(self);
    if (handle.owned && handle.descriptor !== NULL_DEVICE)
      await this.files.invoke("_close", handle.descriptor);
  }
  /** Moves the file position and returns the new offset. */
  async seek(self: number, low: number, high: number, whence: number): Promise<bigint> {
    if (this.descriptor(self) === NULL_DEVICE) return BigInt(0);
    const offset = await this.files.invoke("_lseek", this.descriptor(self), low, high, whence);
    if (offset < 0)
      throw new GuestRaise(ExceptionName.FileHandleOperation, "NSFileHandle seek failed");
    return BigInt(offset);
  }
  /** The pipe or socket behind the handle; files have none. */
  device(self: number): DescriptorDevice | undefined {
    const descriptor = this.descriptor(self);
    return descriptor === NULL_DEVICE ? undefined : this.files.host.sys.device?.(descriptor);
  }
  readable(self: number): boolean {
    return this.device(self)?.readable?.() ?? true;
  }
  writable(self: number): boolean {
    return this.device(self)?.writable?.() ?? true;
  }
  /** Up to `limit` bytes; from a pipe or socket, `once` takes what has arrived. */
  async read(self: number, limit: number, once = false): Promise<number | HostWait> {
    const { host } = this.files;
    const device = this.device(self);
    if (!device) return this.data(await this.#readFile(this.descriptor(self), limit));
    const chunks: Uint8Array[] = [];
    const buffer = host.heap.alloc(IO_CHUNK_BYTES);
    let left = limit;
    try {
      const result = await runTransfer({
        step: () => device.read(buffer, Math.min(IO_CHUNK_BYTES, left)),
        moved: (count) => {
          if (count) chunks.push(host.cpu.read(buffer, count).slice());
          left -= count;
          return count > 0 && left > 0 && !once;
        },
        finish: () => {
          host.heap.free(buffer);
          return this.data(chunks);
        },
        failure: READ_FAILED,
      });
      return result;
    } catch (error) {
      host.heap.free(buffer);
      throw error;
    }
  }
  /** What a ready handle holds: the rest of a file, or the bytes that reached a device. */
  async available(self: number): Promise<Uint8Array> {
    const data = await this.read(self, NO_LIMIT, true);
    if (typeof data !== "number") throw new Error("NSFileHandle read before data was available");
    const { read, cpu } = this.files.host;
    return cpu.read(read(data + DataField.Bytes), read(data + DataField.Length)).slice();
  }
  /** An autoreleased handle for the next connection a listening socket holds. */
  async accept(self: number): Promise<number> {
    const { host } = this.files;
    const descriptor = await this.files.invoke("_accept", this.descriptor(self));
    if (descriptor < 0)
      throw new GuestRaise(ExceptionName.FileHandleOperation, "NSFileHandle accept failed");
    return host.autorelease(this.adopt(host.alloc(this.files.className(CLASS)), descriptor, true));
  }
  async #readFile(descriptor: number, limit: number): Promise<Uint8Array[]> {
    const { host } = this.files;
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (descriptor === NULL_DEVICE) return chunks;
    const buffer = host.heap.alloc(IO_CHUNK_BYTES);
    try {
      while (total < limit) {
        const wanted = Math.min(IO_CHUNK_BYTES, limit - total);
        const count = await this.files.invoke("_read", descriptor, buffer, wanted);
        if (count < 0) throw new GuestRaise(ExceptionName.FileHandleOperation, READ_FAILED);
        if (!count) break;
        chunks.push(host.cpu.read(buffer, count).slice());
        total += count;
      }
    } finally {
      host.heap.free(buffer);
    }
    return chunks;
  }
  data(chunks: readonly Uint8Array[]): number {
    const { host } = this.files;
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const pointer = host.heap.alloc(Math.max(1, total));
    try {
      let at = pointer;
      for (const chunk of chunks) {
        host.cpu.write(at, chunk);
        at += chunk.length;
      }
      return host.autorelease(host.dataFrom(pointer, total));
    } finally {
      host.heap.free(pointer);
    }
  }
  async write(self: number, data: number): Promise<void | HostWait> {
    const { host } = this.files;
    const descriptor = this.descriptor(self);
    if (!data || descriptor === NULL_DEVICE) return;
    const source = host.read(data + DataField.Bytes),
      length = host.read(data + DataField.Length);
    const device = this.device(self);
    let at = 0;
    if (device) {
      const result = await runTransfer({
        step: () => device.write(source + at, length - at),
        moved: (count) => (at += count) < length,
        finish: () => 0,
        failure: WRITE_FAILED,
      });
      return typeof result === "number" ? undefined : result;
    }
    while (at < length) {
      const count = await this.files.invoke("_write", descriptor, source + at, length - at);
      if (count <= 0) throw new GuestRaise(ExceptionName.FileHandleOperation, WRITE_FAILED);
      at += count;
    }
  }
}

export function installFileHandles(files: HostFiles): void {
  const { host } = files;
  const handles = new FileHandles(files);
  host.hostClass(CLASS, "NSObject");
  for (const [selector, flags] of [
    ["fileHandleForReadingAtPath:", Open.ReadOnly],
    ["fileHandleForWritingAtPath:", Open.WriteOnly],
    ["fileHandleForUpdatingAtPath:", Open.ReadWrite],
  ] as const)
    host.method(CLASS, true, selector, (_, args) => handles.open(args(Argument.First), flags));
  installHandleSources(files, handles);
  installPipes(files, handles);
  const activities = installHandleActivities(files, handles),
    watches = installHandleWatches(files, handles);
  const close = async (self: number) => {
    await activities.cancel(self);
    await watches.clear(self);
    await handles.close(self);
  };
  host.method(CLASS, false, "readDataToEndOfFile", (self) => handles.read(self, NO_LIMIT));
  host.method(CLASS, false, "availableData", (self) => handles.read(self, NO_LIMIT, true));
  host.method(CLASS, false, "readDataOfLength:", (self, args) =>
    handles.read(self, args(Argument.First)),
  );
  host.method(CLASS, false, "writeData:", (self, args) =>
    handles.write(self, args(Argument.First)),
  );
  host.method(CLASS, false, "seekToFileOffset:", async (self, args) => {
    await handles.seek(self, args(Argument.First), args(Argument.Second), Whence.Set);
  });
  host.method(CLASS, false, "offsetInFile", (self) => handles.seek(self, 0, 0, Whence.Current));
  host.method(CLASS, false, "seekToEndOfFile", (self) => handles.seek(self, 0, 0, Whence.End));
  host.method(CLASS, false, "synchronizeFile", async (self) => {
    const descriptor = handles.descriptor(self);
    if (descriptor !== NULL_DEVICE) await files.invoke("_fsync", descriptor);
  });
  host.method(CLASS, false, "truncateFileAtOffset:", async (self, args) => {
    const descriptor = handles.descriptor(self);
    if (descriptor === NULL_DEVICE) return;
    const [low, high] = [args(Argument.First), args(Argument.Second)];
    if ((await files.invoke("_ftruncate", descriptor, low, high)) < 0)
      throw new GuestRaise(ExceptionName.FileHandleOperation, "NSFileHandle truncate failed");
    await handles.seek(self, low, high, Whence.Set);
  });
  host.method(CLASS, false, "fileDescriptor", (self) => handles.descriptor(self));
  host.method(CLASS, false, "closeFile", close);
  host.method(CLASS, false, "dealloc", async (self) => {
    await close(self);
    host.destroy(self);
  });
}
