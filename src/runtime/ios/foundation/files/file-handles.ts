import { ExceptionName, GuestRaise } from "../exceptions";
import { Open, Whence } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import { DataField } from "../data";
import { installHandleSources } from "./file-handle-sources";
import { IO_CHUNK_BYTES, type HostFiles } from "./host-files";

const CLASS = "NSFileHandle";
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
  async read(self: number, limit: number): Promise<number> {
    const { host } = this.files;
    const descriptor = this.descriptor(self),
      chunks: Uint8Array[] = [];
    let total = 0;
    if (descriptor === NULL_DEVICE) return this.#data(chunks, total);
    const buffer = host.heap.alloc(IO_CHUNK_BYTES);
    try {
      while (total < limit) {
        const wanted = Math.min(IO_CHUNK_BYTES, limit - total);
        const count = await this.files.invoke("_read", descriptor, buffer, wanted);
        if (count < 0)
          throw new GuestRaise(ExceptionName.FileHandleOperation, "NSFileHandle read failed");
        if (!count) break;
        chunks.push(host.cpu.read(buffer, count).slice());
        total += count;
      }
    } finally {
      host.heap.free(buffer);
    }
    return this.#data(chunks, total);
  }
  #data(chunks: readonly Uint8Array[], total: number): number {
    const { host } = this.files;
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
  async write(self: number, data: number): Promise<void> {
    const { host } = this.files;
    const descriptor = this.descriptor(self);
    if (!data || descriptor === NULL_DEVICE) return;
    const source = host.read(data + DataField.Bytes),
      length = host.read(data + DataField.Length);
    for (let at = 0; at < length;) {
      const count = await this.files.invoke("_write", descriptor, source + at, length - at);
      if (count <= 0)
        throw new GuestRaise(ExceptionName.FileHandleOperation, "NSFileHandle write failed");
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
  for (const selector of ["readDataToEndOfFile", "availableData"])
    host.method(CLASS, false, selector, (self) => handles.read(self, NO_LIMIT));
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
  host.method(CLASS, false, "closeFile", (self) => handles.close(self));
  host.method(CLASS, false, "dealloc", async (self) => {
    await handles.close(self);
    host.destroy(self);
  });
}
