import { readCStringBytes } from "../../../memory/guest-memory";
import { Argument, type GuestArguments } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import {
  BYTE_MASK,
  LINE_READ_BYTES,
  MAX_TRANSFER_BYTES,
  NEWLINE,
  Standard,
  Whence,
} from "./constants";
import { Errno, raise } from "./errno";
import { after, type Eventually } from "./eventually";
import type { FileSystem } from "./file-system";
import {
  readCharacter,
  setStreamStatus,
  streamRead,
  watched,
  writeBytes,
  writeCharacter,
} from "./streams";
import { immediate, seekDescriptor, writeDescriptor } from "./transfer";

function transfer(fs: FileSystem, doWrite: boolean): GuestImport {
  return fs.checked((a) => {
    const pointer = a(Argument.Fourth),
      stream = fs.streamFor(pointer),
      bytes = a(1) * a(Argument.Third);
    if (!bytes) return 0;
    if (!Number.isSafeInteger(bytes) || bytes > MAX_TRANSFER_BYTES) raise(Errno.Invalid);
    const buffer = a(0),
      size = a(1);
    return watched(fs, pointer, stream, () =>
      after(
        doWrite
          ? writeDescriptor(fs, stream.fd, buffer, bytes).then(immediate)
          : streamRead(fs, stream, buffer, bytes),
        (count) => {
          if (!doWrite && count < bytes) stream.eof = true;
          setStreamStatus(fs, pointer, stream);
          return Math.floor(count / size);
        },
      ),
    );
  }, 0);
}

/** Reads up to `limit - 1` bytes and at most one line; returns the count, 0 at end of file. */
export function readLineBytes(
  fs: FileSystem,
  destination: number,
  limit: number,
  pointer: number,
  used = 0,
): Eventually<number> {
  const stream = fs.streamFor(pointer);
  let filled = used;
  while (filled < limit - 1) {
    const at = destination + filled;
    const read = streamRead(fs, stream, at, Math.min(LINE_READ_BYTES, limit - 1 - filled));
    if (read instanceof Promise)
      return read.then((n) => {
        const end = takeLine(fs, pointer, at, n);
        if (end === undefined) return readLineBytes(fs, destination, limit, pointer, filled + n);
        return after(end, (line) => filled + line);
      });
    const end = takeLine(fs, pointer, at, read);
    if (end !== undefined) return after(end, (line) => filled + line);
    filled += read;
  }
  return filled;
}
/** How much of `n` bytes just read ends the line, giving the rest back; undefined when it goes on. */
function takeLine(
  fs: FileSystem,
  pointer: number,
  at: number,
  n: number,
): Eventually<number> | undefined {
  const stream = fs.streamFor(pointer);
  if (!n) {
    stream.eof = true;
    setStreamStatus(fs, pointer, stream);
    return 0;
  }
  const line = fs.cpu.read(at, n).indexOf(NEWLINE) + 1;
  if (!line) return undefined;
  if (line === n) return line;
  return after(seekDescriptor(fs, stream.fd, BigInt(line - n), Whence.Current), () => line);
}

function readLine(fs: FileSystem, a: GuestArguments): Eventually<number> {
  const destination = a(0),
    limit = a(1) | 0;
  if (!destination || limit < 1) return 0;
  const pointer = a(Argument.Third);
  return watched(fs, pointer, fs.streamFor(pointer), () =>
    after(readLineBytes(fs, destination, limit, pointer), (used) => {
      if (!used && limit > 1) return 0;
      fs.cpu.write(destination + used, Uint8Array.of(0));
      return destination;
    }),
  );
}

export function streamIoImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  const putchar: GuestImport = async (a) => {
    const ch = a(0) & BYTE_MASK;
    return (await writeBytes(fs, Standard.Output, Uint8Array.of(ch))) === 1 ? ch : -1;
  };
  const getc = checked((a) => readCharacter(fs, a(0)));
  const putc = checked((a) => writeCharacter(fs, a(1), a(0)));
  const getchar = checked(() => readCharacter(fs, fs.stdin));
  return {
    _fread: transfer(fs, false),
    _fwrite: transfer(fs, true),
    _putchar: putchar,
    _putchar_unlocked: putchar,
    _getchar: getchar,
    _getchar_unlocked: getchar,
    _fgetc: getc,
    _getc_unlocked: getc,
    ___srget: getc,
    _putc: putc,
    _putc_unlocked: putc,
    ___swbuf: putc,
    _puts: async (a) => {
      const source = readCStringBytes(fs.cpu, a(0)),
        bytes = new Uint8Array(source.length + 1);
      bytes.set(source);
      bytes[source.length] = NEWLINE;
      return (await writeBytes(fs, Standard.Output, bytes)) === bytes.length ? 0 : -1;
    },
    _fputs: checked(async (a) => {
      const pointer = a(0),
        count = readCStringBytes(fs.cpu, pointer).length;
      const written = immediate(await writeDescriptor(fs, fs.streamFor(a(1)).fd, pointer, count));
      return written === count ? 0 : -1;
    }),
    _fputc: putc,
    _getc: getc,
    _fgets: checked((a) => readLine(fs, a), 0),
  };
}
