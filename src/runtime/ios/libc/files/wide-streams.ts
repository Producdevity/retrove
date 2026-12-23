import { read32, write32 } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import { WORD_BYTES } from "./constants";
import { Errno, raise } from "./errno";
import type { Eventually } from "./eventually";
import type { FileSystem } from "./file-system";
import { readLineBytes } from "./stream-io-imports";
import { pushBack, readCharacter, watched, writeBytes, writeCharacter } from "./streams";

const BYTE_LIMIT = 0x100;
const END = -1;
const STANDARD_OUTPUT = 1;

/** The byte the C locale writes for a wide character; other characters have none. */
function encoded(character: number): number {
  if (character < 0 || character >= BYTE_LIMIT) raise(Errno.IllegalSequence);
  return character;
}
function orient(fs: FileSystem, pointer: number): void {
  fs.streamFor(pointer).orientation ??= 1;
}
function wideBytes(fs: FileSystem, address: number): Uint8Array {
  const bytes: number[] = [];
  for (let at = address; ; at += WORD_BYTES) {
    const character = read32(fs.cpu, at) | 0;
    if (!character) return Uint8Array.from(bytes);
    bytes.push(encoded(character));
  }
}

async function readWideLine(
  fs: FileSystem,
  destination: number,
  limit: number,
  pointer: number,
): Promise<number> {
  if (limit < 1) return 0;
  const bytes = fs.heap.alloc(limit);
  if (!bytes) raise(Errno.NoMemory);
  try {
    const count = await readLineBytes(fs, bytes, limit, pointer);
    if (!count && limit > 1) return 0;
    fs.cpu
      .read(bytes, count)
      .slice()
      .forEach((byte, index) => {
        write32(fs.cpu, destination + index * WORD_BYTES, byte);
      });
    write32(fs.cpu, destination + count * WORD_BYTES, 0);
    return destination;
  } finally {
    fs.heap.free(bytes);
  }
}

/** The wide-character stdio functions, one byte a character as in Darwin's C locale. */
export function wideStreamImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  const get = (pointer: number): Eventually<number> => {
    orient(fs, pointer);
    return readCharacter(fs, pointer);
  };
  const put = (character: number, pointer: number): Promise<number> => {
    orient(fs, pointer);
    return writeCharacter(fs, pointer, encoded(character));
  };
  const fgetwc = checked((a) => get(a(0)));
  const fputwc = checked((a) => put(a(0) | 0, a(1)));
  return {
    _fgetwc: fgetwc,
    _getwc: fgetwc,
    _getwchar: checked(() => get(fs.stdin)),
    _fputwc: fputwc,
    _putwc: fputwc,
    _putwchar: checked(async (a) => {
      const byte = encoded(a(0) | 0);
      return (await writeBytes(fs, STANDARD_OUTPUT, Uint8Array.of(byte))) === 1 ? byte : END;
    }),
    _ungetwc: checked((a) => {
      const character = a(0) | 0;
      return character === END ? END : pushBack(fs, a(1), encoded(character));
    }),
    _fgetws: checked((a) => {
      const pointer = a(Argument.Third),
        destination = a(0),
        limit = a(1) | 0;
      orient(fs, pointer);
      return watched(fs, pointer, fs.streamFor(pointer), () =>
        readWideLine(fs, destination, limit, pointer),
      );
    }, 0),
    _fputws: checked(async (a) => {
      orient(fs, a(1));
      const bytes = wideBytes(fs, a(0));
      if (!bytes.length) return 0;
      const { fd } = fs.streamFor(a(1));
      return (await writeBytes(fs, fd, bytes)) === bytes.length ? 0 : END;
    }),
  };
}
