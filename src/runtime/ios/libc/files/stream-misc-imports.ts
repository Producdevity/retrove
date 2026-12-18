import { readString, write32 } from "../../../memory/guest-memory";
import { GuestProcess } from "../../platform";
import type { GuestImport } from "../guest-imports";
import { Mode, Stream, WORD_BYTES } from "./constants";
import { Errno, FileError, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { setStreamStatus } from "./streams";
import { pathStat } from "./stat";
import { randomText, TEMPORARY_ATTEMPTS } from "./temporary-names";
import { immediate, writeDescriptor } from "./transfer";

const TERMINAL_PATH = "/dev/tty";
const TEMPORARY_SUFFIX_LENGTH = 6;
const DEFAULT_TEMPORARY_DIRECTORY = "/tmp";

async function putWord(fs: FileSystem, word: number, pointer: number): Promise<number> {
  const stream = fs.streamFor(pointer);
  const scratch = pointer + Stream.Scratch;
  write32(fs.cpu, scratch, word);
  try {
    return immediate(await writeDescriptor(fs, stream.fd, scratch, WORD_BYTES)) === WORD_BYTES
      ? 0
      : -1;
  } catch (error) {
    if (error instanceof FileError) {
      stream.error = true;
      setStreamStatus(fs, pointer, stream);
    }
    throw error;
  }
}

/** The first of TMPDIR, the caller's directory and /tmp that is a writable save directory. */
async function temporaryDirectory(fs: FileSystem, requested: string | undefined): Promise<string> {
  const candidates = [GuestProcess.Environment.TMPDIR, requested, DEFAULT_TEMPORARY_DIRECTORY];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const located = fs.resolve(candidate);
      const stat = await pathStat(fs, located);
      if (located.home !== undefined && stat.mode & Mode.Directory)
        return candidate.replace(/\/+$/, "");
    } catch (error) {
      if (!(error instanceof FileError)) throw error;
    }
  }
  return raise(Errno.NoEntry);
}

async function tempnam(fs: FileSystem, directory: number, prefix: number): Promise<number> {
  const base = await temporaryDirectory(fs, directory ? readString(fs.cpu, directory) : undefined);
  const stem = prefix ? readString(fs.cpu, prefix) : "";
  for (let attempt = 0; attempt < TEMPORARY_ATTEMPTS; attempt++) {
    const path = `${base}/${stem}${randomText(TEMPORARY_SUFFIX_LENGTH)}`;
    try {
      await pathStat(fs, fs.resolve(path));
    } catch (error) {
      if (!(error instanceof FileError) || error.errno !== Errno.NoEntry) throw error;
      const address = fs.heap.string(path);
      if (!address) raise(Errno.NoMemory);
      return address;
    }
  }
  return raise(Errno.Exists);
}

export function streamMiscImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  let terminal = 0;
  const copyTerminal = (destination: number): number => {
    fs.cpu.write(destination, new TextEncoder().encode(`${TERMINAL_PATH}\0`));
    return destination;
  };
  const validated: GuestImport = (a) => {
    fs.streamFor(a(0));
    return 0;
  };
  return {
    _putw: checked((a) => putWord(fs, a(0), a(1))),
    _fpurge: checked((a) => {
      const stream = fs.streamFor(a(0));
      delete stream.pushback;
      return 0;
    }),
    _fwide: checked((a) => {
      const stream = fs.streamFor(a(0)),
        mode = a(1) | 0;
      if (!stream.orientation && mode) stream.orientation = Math.sign(mode);
      return stream.orientation ?? 0;
    }),
    // Writes reach their descriptor immediately, so a caller-supplied buffer is never used.
    _setbuf: checked(validated),
    _setbuffer: checked(validated),
    _setlinebuf: checked(validated),
    _ctermid: (a) => copyTerminal(a(0) || (terminal ||= fs.heap.zero(TERMINAL_PATH.length + 1))),
    _ctermid_r: (a) => (a(0) ? copyTerminal(a(0)) : 0),
    _tempnam: checked((a) => tempnam(fs, a(0), a(1)), 0),
  };
}
