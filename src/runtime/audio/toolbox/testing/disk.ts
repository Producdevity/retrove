import type { AudioFileIO } from "../../files/source";
import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";

const OpenFlag = { Create: 0x200, Truncate: 0x400, Exclusive: 0x800 } as const;
const Errno = { Missing: 2, Exists: 17 } as const;
const SIZE_AT = 60;
const FAILED = -1;
const FIRST_DESCRIPTOR = 3;
const Transfer = { Data: 1, Count: 2 } as const;

/** Files by path behind the calls that audio files make. A "URL" is the address of its path. */
export function memoryDisk(
  cpu: GuestMemory,
  heap: { alloc(bytes: number): number; free(at: number): void; text(value: string): number },
  readText: (at: number) => string,
) {
  const files = new Map<string, Uint8Array>(),
    open = new Map<number, { path: string; at: number }>();
  let next = FIRST_DESCRIPTOR,
    errno = 0;
  const invoke: AudioFileIO["invoke"] = async (name, args) => {
    const [first = 0] = args,
      file = open.get(first),
      data = file && (files.get(file.path) ?? new Uint8Array());
    if (name === "_open") {
      const path = readText(first),
        flags = args[1] ?? 0;
      const problem = files.has(path)
        ? flags & OpenFlag.Exclusive && Errno.Exists
        : !(flags & OpenFlag.Create) && Errno.Missing;
      if (problem) {
        errno = problem;
        return FAILED;
      }
      if (!files.has(path) || flags & OpenFlag.Truncate) files.set(path, new Uint8Array());
      open.set(next, { path, at: 0 });
      return next++;
    }
    if (!file || !data) return FAILED;
    const pointer = args[Transfer.Data] ?? 0,
      count = args[Transfer.Count] ?? 0;
    switch (name) {
      case "_close":
        open.delete(first);
        return 0;
      case "_fstat":
        write32(cpu, pointer + SIZE_AT, data.length);
        write32(cpu, pointer + SIZE_AT + Uint32Array.BYTES_PER_ELEMENT, 0);
        return 0;
      case "_lseek":
        file.at = pointer;
        return BigInt(pointer);
      case "_read": {
        const bytes = data.slice(file.at, file.at + count);
        cpu.write(pointer, bytes);
        file.at += bytes.length;
        return bytes.length;
      }
      case "_ftruncate":
        files.set(file.path, data.slice(0, pointer));
        return 0;
      case "_write": {
        const grown = new Uint8Array(Math.max(data.length, file.at + count));
        grown.set(data);
        grown.set(cpu.read(pointer, count), file.at);
        files.set(file.path, grown);
        file.at += count;
        return count;
      }
    }
  };
  const io: AudioFileIO = {
    path: async (url) => readText(url),
    errno: () => errno,
    allocate: (bytes) => heap.alloc(bytes),
    free: (at) => heap.free(at),
    string: (value) => heap.text(value),
    read: (at, size) => cpu.read(at, size),
    write: (at, bytes) => cpu.write(at, bytes),
    word: (at) => read32(cpu, at),
    invoke,
  };
  return { files, open, io };
}
