import { ExceptionName, GuestRaise } from "../exceptions";
import { Open, Whence } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import { DataField } from "../data";
import { IO_CHUNK_BYTES, type HostFiles } from "./host-files";

const CLASS = "NSFileHandle";
const NO_LIMIT = Number.MAX_SAFE_INTEGER;

class FileHandles {
  readonly #descriptors = new Map<number, number>();
  constructor(private readonly files: HostFiles) {}

  descriptor(self: number): number {
    const descriptor = this.#descriptors.get(self);
    if (descriptor === undefined)
      throw new GuestRaise(ExceptionName.FileHandleOperation, "NSFileHandle used after closeFile");
    return descriptor;
  }
  async open(path: number, flags: number): Promise<number> {
    const { host } = this.files;
    if (!path) return 0;
    const descriptor = await this.files.invoke("_open", host.utf8(path), flags);
    if (descriptor < 0) return 0;
    const handle = host.alloc(this.files.className(CLASS));
    this.#descriptors.set(handle, descriptor);
    return host.autorelease(handle);
  }
  async close(self: number): Promise<void> {
    const descriptor = this.#descriptors.get(self);
    if (descriptor === undefined) return;
    this.#descriptors.delete(self);
    await this.files.invoke("_close", descriptor);
  }
  /** Moves the file position and returns the new offset. */
  async seek(self: number, low: number, high: number, whence: number): Promise<bigint> {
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
    if (!data) return;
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
    await files.invoke("_fsync", handles.descriptor(self));
  });
  host.method(CLASS, false, "fileDescriptor", (self) => handles.descriptor(self));
  host.method(CLASS, false, "closeFile", (self) => handles.close(self));
  host.method(CLASS, false, "dealloc", async (self) => {
    await handles.close(self);
    host.destroy(self);
  });
}
