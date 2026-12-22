import type { GuestMemory } from "../../../memory/guest-memory";
import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestCall, GuestHeap } from "../../guest-host";
import { openDescriptor, type AudioFileIO, readRange, seekTo } from "../source";
import { AUDIO_READ_CHUNK_BYTES, AudioFileError, AudioFileStatus } from "../types";

/** Darwin open flags. */
const OpenFlag = { ReadWrite: 2, Create: 0x200, Truncate: 0x400, Exclusive: 0x800 } as const;
const WORD_BITS = 32;
const WORD_MASK = 0xffffffffn;

/** Where the bytes of a writable audio file are kept. */
export interface AudioStorage {
  read(offset: number, length: number): Promise<Uint8Array>;
  write(offset: number, bytes: Uint8Array): Promise<void>;
  resize(length: number): Promise<void>;
  close(): Promise<void>;
}

/** The low and high words of a 64-bit file position. */
export const words = (value: number): [number, number] => [
  Number(BigInt(value) & WORD_MASK),
  Number(BigInt(value) >> BigInt(WORD_BITS)),
];

/** Creates or empties the file at a URL; an existing file needs `erase`. */
export async function urlStorage(
  io: AudioFileIO,
  url: number,
  erase: boolean,
): Promise<AudioStorage> {
  const fd = await openDescriptor(
    io,
    url,
    OpenFlag.ReadWrite | OpenFlag.Create | (erase ? OpenFlag.Truncate : OpenFlag.Exclusive),
  );
  return {
    read: (offset, length) =>
      length ? readRange(io, fd, offset, length) : Promise.resolve(new Uint8Array()),
    async write(offset, bytes) {
      if (!bytes.length) return;
      await seekTo(io, fd, offset);
      const buffer = io.allocate(bytes.length);
      if (!buffer) throw new AudioFileError(AudioFileStatus.Memory);
      try {
        io.write(buffer, bytes);
        for (let at = 0; at < bytes.length;) {
          const done = await io.invoke("_write", [fd, buffer + at, bytes.length - at]);
          if (typeof done !== "number" || done <= 0) throw new AudioFileError(AudioFileStatus.IO);
          at += done;
        }
      } finally {
        io.free(buffer);
      }
    },
    async resize(length) {
      if ((await io.invoke("_ftruncate", [fd, ...words(length)])) !== 0)
        throw new AudioFileError(AudioFileStatus.IO);
    },
    async close() {
      await io.invoke("_close", [fd]);
    },
  };
}

export interface StorageProcs {
  readonly client: number;
  readonly read: number;
  readonly write: number;
  readonly resize: number;
}

/** A file the app keeps itself, behind AudioFile_ReadProc, _WriteProc and _SetSizeProc. */
export function callbackStorage(
  cpu: GuestMemory,
  heap: GuestHeap,
  guest: GuestCall,
  procs: StorageProcs,
): AudioStorage {
  const count = Uint32Array.BYTES_PER_ELEMENT;
  /** Moves `length` bytes in chunks through a guest buffer that follows the actual count. */
  async function transfer(
    proc: number,
    offset: number,
    length: number,
    before: (data: number, at: number, size: number) => void,
    after: (data: number, at: number, size: number) => void,
  ): Promise<void> {
    for (let at = 0; at < length;) {
      const wanted = Math.min(length - at, AUDIO_READ_CHUNK_BYTES),
        scratch = heap.alloc(wanted + count);
      if (!scratch) throw new AudioFileError(AudioFileStatus.Memory);
      try {
        write32(cpu, scratch, 0);
        before(scratch + count, at, wanted);
        const args = [procs.client, ...words(offset + at), wanted, scratch + count, scratch],
          status = Number(await guest(proc, args)) | 0,
          done = read32(cpu, scratch);
        if (status) throw new AudioFileError(status);
        if (!done || done > wanted) throw new AudioFileError(AudioFileStatus.Invalid);
        after(scratch + count, at, done);
        at += done;
      } finally {
        heap.free(scratch);
      }
    }
  }
  const nothing = () => undefined;
  return {
    async read(offset, length) {
      const output = new Uint8Array(length);
      await transfer(procs.read, offset, length, nothing, (data, at, size) =>
        output.set(cpu.read(data, size), at),
      );
      return output;
    },
    write: (offset, bytes) =>
      transfer(
        procs.write,
        offset,
        bytes.length,
        (data, at, size) => cpu.write(data, bytes.subarray(at, at + size)),
        nothing,
      ),
    async resize(length) {
      const status = Number(await guest(procs.resize, [procs.client, ...words(length)])) | 0;
      if (status) throw new AudioFileError(status);
    },
    close: () => Promise.resolve(),
  };
}
