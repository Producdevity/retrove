import { Argument } from "../../objc/host";
import { i64 } from "../float-words";
import type { GuestImport } from "../guest-imports";
import { FAILED_OFFSET, MAX_TRANSFER_BYTES, UNIT, Whence, ZERO } from "./constants";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { setStreamStatus } from "./streams";
import { seekDescriptor } from "./transfer";

const POSITION_BYTES = 8;

async function seekStream(
  fs: FileSystem,
  pointer: number,
  distance: bigint,
  whence: number,
): Promise<number> {
  const stream = fs.streamFor(pointer);
  const unread = stream.pushback !== undefined && whence === Whence.Current ? UNIT : ZERO;
  await seekDescriptor(fs, stream.fd, distance - unread, whence);
  delete stream.pushback;
  stream.eof = false;
  setStreamStatus(fs, pointer, stream);
  return 0;
}

async function streamOffset(fs: FileSystem, pointer: number): Promise<bigint> {
  const stream = fs.streamFor(pointer),
    file = fs.fdFor(stream.fd);
  const unread = stream.pushback !== undefined ? UNIT : ZERO;
  if (file.device) {
    if (!file.device.seek) raise(Errno.IllegalSeek);
    return (await file.device.seek(ZERO, Whence.Current)) - unread;
  }
  return BigInt(file.offset) - unread;
}

function storePosition(fs: FileSystem, address: number, position: bigint): void {
  if (!address) raise(Errno.Fault);
  const bytes = new Uint8Array(POSITION_BYTES);
  new DataView(bytes.buffer).setBigInt64(0, position, true);
  fs.cpu.write(address, bytes);
}

function loadPosition(fs: FileSystem, address: number): bigint {
  if (!address) raise(Errno.Fault);
  const bytes = fs.cpu.read(address, POSITION_BYTES);
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigInt64(0, true);
}

/** fseek, fseeko, ftell, ftello, fgetpos and fsetpos; fpos_t is a 64-bit file offset. */
export function streamPositionImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  return {
    _fseek: checked((a) => seekStream(fs, a(0), BigInt(a(1) | 0), a(Argument.Third))),
    _fseeko: checked((a) => seekStream(fs, a(0), i64(a, 1), a(Argument.Fourth))),
    _ftell: checked(async (a) => {
      const position = await streamOffset(fs, a(0));
      if (position > BigInt(MAX_TRANSFER_BYTES)) raise(Errno.Overflow);
      return Number(position);
    }),
    _ftello: checked((a) => streamOffset(fs, a(0)), FAILED_OFFSET),
    _fgetpos: checked(async (a) => {
      storePosition(fs, a(1), await streamOffset(fs, a(0)));
      return 0;
    }),
    _fsetpos: checked((a) => seekStream(fs, a(0), loadPosition(fs, a(1)), Whence.Set)),
  };
}
