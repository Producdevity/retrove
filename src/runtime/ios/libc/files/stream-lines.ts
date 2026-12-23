import { read32, write32 } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import { BYTE_MASK, LINE_READ_BYTES, NEWLINE, Stream, WORD_BYTES, Whence } from "./constants";
import { Errno, raise } from "./errno";
import { after, type Eventually } from "./eventually";
import type { FileSystem } from "./file-system";
import { setStreamStatus, streamRead, watched } from "./streams";
import { seekDescriptor } from "./transfer";
import type { GuestStream } from "./types";

const MIN_LINE_CAPACITY = 128;

function concatenate(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** Reading ahead is only possible where the position can be wound back. */
function rewindable(fs: FileSystem, stream: GuestStream): boolean {
  const file = fs.fds.get(stream.fd);
  return file !== undefined && !file.device;
}

/** Reads up to and including `delimiter`; undefined at end of file when nothing was read. */
export async function readDelimited(
  fs: FileSystem,
  pointer: number,
  delimiter: number,
): Promise<Uint8Array | undefined> {
  const stream = fs.streamFor(pointer);
  const chunk = rewindable(fs, stream) ? LINE_READ_BYTES : 1;
  const buffer = fs.heap.alloc(chunk);
  if (!buffer) raise(Errno.NoMemory);
  const parts: Uint8Array[] = [];
  try {
    for (;;) {
      const count = await streamRead(fs, stream, buffer, chunk);
      if (!count) {
        stream.eof = true;
        break;
      }
      const bytes = fs.cpu.read(buffer, count).slice();
      const end = bytes.indexOf(delimiter);
      if (end < 0) {
        parts.push(bytes);
        continue;
      }
      parts.push(bytes.subarray(0, end + 1));
      if (end + 1 < count)
        await seekDescriptor(fs, stream.fd, BigInt(end + 1 - count), Whence.Current);
      break;
    }
  } finally {
    fs.heap.free(buffer);
    setStreamStatus(fs, pointer, stream);
  }
  const line = concatenate(parts);
  return line.length ? line : undefined;
}

/** getdelim: grows the caller's malloc'd buffer, which holds a NUL-terminated copy of the record. */
async function getDelimited(
  fs: FileSystem,
  lineAddress: number,
  capacityAddress: number,
  delimiter: number,
  stream: number,
): Promise<number> {
  if (!lineAddress || !capacityAddress) raise(Errno.Invalid);
  const line = await readDelimited(fs, stream, delimiter);
  if (!line) return -1;
  let buffer = read32(fs.cpu, lineAddress);
  const capacity = read32(fs.cpu, capacityAddress);
  if (!buffer || capacity < line.length + 1) {
    const grown = Math.max(line.length + 1, MIN_LINE_CAPACITY);
    const replacement = fs.heap.alloc(grown);
    if (!replacement) raise(Errno.NoMemory);
    if (buffer) fs.heap.free(buffer);
    buffer = replacement;
    write32(fs.cpu, lineAddress, buffer);
    write32(fs.cpu, capacityAddress, grown);
  }
  fs.cpu.write(buffer, line);
  fs.cpu.write(buffer + line.length, Uint8Array.of(0));
  return line.length;
}

/** fgetln returns the stream's own line buffer, valid until the next read. */
async function getLine(fs: FileSystem, pointer: number, lengthAddress: number): Promise<number> {
  const line = await readDelimited(fs, pointer, NEWLINE);
  if (!line) return 0;
  const stream = fs.streamFor(pointer);
  let buffer = stream.lineBuffer;
  if (!buffer || buffer.capacity < line.length) {
    const capacity = Math.max(line.length, MIN_LINE_CAPACITY);
    const replacement = fs.heap.alloc(capacity);
    if (!replacement) raise(Errno.NoMemory);
    if (buffer) fs.heap.free(buffer.pointer);
    buffer = { pointer: replacement, capacity };
    stream.lineBuffer = buffer;
  }
  fs.cpu.write(buffer.pointer, line);
  if (lengthAddress) write32(fs.cpu, lengthAddress, line.length);
  return buffer.pointer;
}

/** getw reads one native-endian int; -1 is also a valid value, as in C. */
function getWord(fs: FileSystem, pointer: number): Eventually<number> {
  const stream = fs.streamFor(pointer);
  const scratch = pointer + Stream.Scratch;
  return after(streamRead(fs, stream, scratch, WORD_BYTES), (count) => {
    if (count === WORD_BYTES) return read32(fs.cpu, scratch) | 0;
    stream.eof = true;
    setStreamStatus(fs, pointer, stream);
    return -1;
  });
}

export function lineImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  const delimited = (line: number, capacity: number, delimiter: number, stream: number) =>
    watched(fs, stream, fs.streamFor(stream), () =>
      getDelimited(fs, line, capacity, delimiter, stream),
    );
  return {
    _getline: checked((a) => delimited(a(0), a(1), NEWLINE, a(Argument.Third))),
    _getdelim: checked((a) =>
      delimited(a(0), a(1), a(Argument.Third) & BYTE_MASK, a(Argument.Fourth)),
    ),
    _fgetln: checked((a) => {
      const pointer = a(0),
        length = a(1);
      return watched(fs, pointer, fs.streamFor(pointer), () => getLine(fs, pointer, length));
    }, 0),
    _getw: checked((a) => {
      const pointer = a(0);
      return watched(fs, pointer, fs.streamFor(pointer), () => getWord(fs, pointer));
    }),
  };
}
