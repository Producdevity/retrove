import { readString, write32 } from "../../../memory/guest-memory";
import { UnmappedAccess } from "../../../memory/unmapped-access";
import {
  BYTE_MASK,
  Open,
  STANDARD_STREAM_SYMBOLS,
  Standard,
  Stream,
  WORD_BYTES,
} from "./constants";
import { Errno, FileError, raise } from "./errno";
import { after, recover, type Eventually } from "./eventually";
import type { FileSystem } from "./file-system";
import { closeDescriptor, immediate, readDescriptor, writeDescriptor } from "./transfer";
import type { GuestStream } from "./types";

const StatusField = { Flags: 0, Descriptor: 2 } as const;
const STREAM_ACCESS_FLAGS = [Stream.ReadFlag, Stream.WriteFlag, Stream.ReadWriteFlag] as const;
const STREAM_MODE = /^[rwa](?:b?\+?|\+b)$/;
const OPEN_FLAGS_BY_MODE: Readonly<Record<string, number>> = {
  r: Open.ReadOnly,
  w: Open.Create | Open.Truncate,
  a: Open.Create | Open.Append,
};

export function setStreamStatus(fs: FileSystem, pointer: number, stream: GuestStream): void {
  const flags =
    stream.flags | (stream.eof ? Stream.EofFlag : 0) | (stream.error ? Stream.ErrorFlag : 0);
  const bytes = new Uint8Array(WORD_BYTES),
    view = new DataView(bytes.buffer);
  view.setUint16(StatusField.Flags, flags, true);
  view.setInt16(StatusField.Descriptor, stream.fd, true);
  fs.cpu.write(pointer + Stream.Status, bytes);
}

export function installStandardStreams(fs: FileSystem, data: Map<string, number>): void {
  for (const [fd, symbol] of STANDARD_STREAM_SYMBOLS.entries()) {
    const pointer = fs.heap.zero(Stream.Bytes),
      slot = fs.heap.zero(WORD_BYTES);
    if (!pointer || !slot) throw Error("Guest heap exhausted creating standard streams");
    const stream: GuestStream = {
      fd,
      flags: fd === Standard.Input ? Stream.ReadFlag : Stream.WriteFlag,
      eof: false,
      error: false,
    };
    fs.streams.set(pointer, stream);
    setStreamStatus(fs, pointer, stream);
    if (fd === Standard.Input) fs.stdin = pointer;
    write32(fs.cpu, slot, pointer);
    data.set(symbol, slot);
  }
}

export function streamRead(
  fs: FileSystem,
  stream: GuestStream,
  destination: number,
  count: number,
): Eventually<number> {
  if (!count) return 0;
  let copied = 0;
  if (stream.pushback !== undefined) {
    fs.cpu.write(destination, Uint8Array.of(stream.pushback));
    delete stream.pushback;
    copied = 1;
  }
  return after(
    readDescriptor(fs, stream.fd, destination + copied, count - copied),
    (result) => copied + immediate(result),
  );
}

export function streamMode(fs: FileSystem, address: number): { access: number; flags: number } {
  const mode = readString(fs.cpu, address);
  if (!STREAM_MODE.test(mode)) raise(Errno.Invalid);
  const access = mode.includes("+")
    ? Open.ReadWrite
    : mode.startsWith("r")
      ? Open.ReadOnly
      : Open.WriteOnly;
  return { access, flags: access | (OPEN_FLAGS_BY_MODE[mode.slice(0, 1)] ?? 0) };
}

export async function newStream(
  fs: FileSystem,
  fd: number,
  access: number,
  pointer: number = fs.heap.zero(Stream.Bytes),
): Promise<number> {
  if (!pointer) {
    await closeDescriptor(fs, fd);
    raise(Errno.NoMemory);
  }
  const stream: GuestStream = {
    fd,
    flags: STREAM_ACCESS_FLAGS[access] ?? 0,
    eof: false,
    error: false,
  };
  fs.streams.set(pointer, stream);
  setStreamStatus(fs, pointer, stream);
  return pointer;
}

export async function writeBytes(fs: FileSystem, fd: number, bytes: Uint8Array): Promise<number> {
  if (
    (fd === Standard.Output || fd === Standard.Error) &&
    !fs.fds.has(fd) &&
    !fs.closedStandard.has(fd)
  ) {
    fs.log(new TextDecoder().decode(bytes));
    return bytes.length;
  }
  const pointer = fs.heap.alloc(bytes.length);
  if (!pointer) {
    fs.setErrno(Errno.NoMemory);
    return -1;
  }
  try {
    fs.cpu.write(pointer, bytes);
    return immediate(await writeDescriptor(fs, fd, pointer, bytes.length));
  } catch (error) {
    if (error instanceof FileError) {
      fs.setErrno(error.errno);
      return -1;
    }
    throw error;
  } finally {
    fs.heap.free(pointer);
  }
}

/** Reads one byte, or -1 at end of file; a failed read leaves the stream's error flag set. */
export function readCharacter(fs: FileSystem, pointer: number): Eventually<number> {
  const stream = fs.streamFor(pointer);
  const scratch = pointer + Stream.Scratch;
  return watched(fs, pointer, stream, () =>
    after(streamRead(fs, stream, scratch, 1), (count) => {
      if (!count) stream.eof = true;
      setStreamStatus(fs, pointer, stream);
      return count ? (fs.cpu.read(scratch, 1)[0] ?? 0) : -1;
    }),
  );
}
/**
 * Runs one stream call. A failure leaves the stream's error flag set; after a bad pointer nothing
 * was read or written, so that the app's handler can repair it and the call be made again.
 */
export function watched<T>(
  fs: FileSystem,
  pointer: number,
  stream: GuestStream,
  work: () => Eventually<T>,
): Eventually<T> {
  const file = fs.fds.get(stream.fd),
    offset = file?.offset ?? 0,
    { pushback, eof } = stream;
  return recover(work, (error) => {
    if (error instanceof FileError) stream.error = true;
    else if (error instanceof UnmappedAccess) {
      if (file) file.offset = offset;
      if (pushback !== undefined) stream.pushback = pushback;
      stream.eof = eof;
    } else throw error;
    setStreamStatus(fs, pointer, stream);
    throw error;
  });
}

/** Puts one byte back in front of a stream; -1 when one waits there already. */
export function pushBack(fs: FileSystem, pointer: number, byte: number): number {
  const stream = fs.streamFor(pointer);
  if (stream.pushback !== undefined) return -1;
  stream.pushback = byte;
  stream.eof = false;
  setStreamStatus(fs, pointer, stream);
  return byte;
}

/** Writes one byte; returns it, or -1 when the write fell short. */
export async function writeCharacter(
  fs: FileSystem,
  pointer: number,
  character: number,
): Promise<number> {
  const stream = fs.streamFor(pointer),
    ch = character & BYTE_MASK;
  fs.cpu.write(pointer + Stream.Scratch, Uint8Array.of(ch));
  return watched(fs, pointer, stream, async () => {
    const written = immediate(await writeDescriptor(fs, stream.fd, pointer + Stream.Scratch, 1));
    return written === 1 ? ch : -1;
  });
}
