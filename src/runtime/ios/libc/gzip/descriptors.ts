import { read32, type GuestMemory } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../objc/host";
import { Errno, type ErrnoAddress } from "../bsd-errno";
import type { FileImports } from "../files";
import { Open } from "../files/constants";
import type { GuestHeap } from "../guest-imports";
import { errorText } from "../system/errno-text";
import { ZCode, type Failure } from "./codes";
import type { GzSource } from "./reader";
import type { GzSink } from "./writer";

const FILE_MODE = 0o666;
const WORD_BITS = 32n;
const WORD_MASK = 0xffff_ffffn;
const FAILED = -1;

export const OpenFlags = {
  Read: Open.ReadOnly,
  Write: Open.WriteOnly | Open.Create | Open.Truncate,
  Append: Open.WriteOnly | Open.Create | Open.Append,
} as const;

export interface Descriptors {
  open(path: number, flags: number): Promise<number>;
  /** Moves the descriptor; the new offset, or -1. */
  seek(fd: number, offset: number, whence: number): Promise<number>;
  close(fd: number): Promise<boolean>;
  source(fd: number, start: number): GzSource;
  sink(fd: number): GzSink;
  failure(): Failure;
}

const words =
  (...values: number[]): GuestArguments =>
  (index) =>
    values[index] ?? 0;

/** The descriptor calls gz files make, over the libc file imports. */
export function fileDescriptors(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc" | "free">,
  errno: ErrnoAddress,
  files: FileImports,
): Descriptors {
  const call = async (name: string, ...values: number[]): Promise<number | bigint> => {
    const result = await files[name]?.(words(...values));
    return typeof result === "number" || typeof result === "bigint" ? result : FAILED;
  };
  const failure = (code = read32(cpu, errno())): Failure => ({
    code: ZCode.Errno,
    message: errorText(code),
  });
  const seek = async (fd: number, offset: number, whence: number): Promise<number> => {
    const low = Number(BigInt(offset) & WORD_MASK);
    const high = Number((BigInt(offset) >> WORD_BITS) & WORD_MASK);
    return Number(await call("_lseek", fd, low, high, whence));
  };
  return {
    open: async (path, flags) => Number(await call("_open", path, flags, FILE_MODE)),
    seek,
    close: async (fd) => Number(await call("_close", fd)) === 0,
    failure,
    source: (fd, start) => ({
      async read(count) {
        const buffer = heap.alloc(count);
        if (!buffer) return failure(Errno.NoMemory);
        try {
          const done = Number(await call("_read", fd, buffer, count));
          return done < 0 ? failure() : cpu.read(buffer, done).slice();
        } finally {
          heap.free(buffer);
        }
      },
      skip: async (distance) => (await seek(fd, distance, 1)) !== FAILED,
      rewind: async () => (await seek(fd, start, 0)) !== FAILED,
    }),
    sink: (fd) => ({
      async write(bytes) {
        const done = await files.writeBytes(fd, bytes);
        if (done === bytes.length) return undefined;
        return failure(done < 0 ? read32(cpu, errno()) : Errno.NoSpace);
      },
    }),
  };
}
