import { WORD_BYTES } from "../../abi/scalars";
import { write32 } from "../../../memory/guest-memory";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { pathStat } from "./stat";

/** Free space stays below 2 GiB because older apps read it as a signed 32-bit number. */
export const Volume = { Bytes: 16_000_000_000, FreeBytes: 2_000_000_000 } as const;
const BLOCK_BYTES = 4096;
const FILES = 1_000_000;
const PATH_BYTES = 1024;
const TYPE_NAME_BYTES = 16;
const TYPE_NAME = 72;
const MOUNTED_ON = TYPE_NAME + TYPE_NAME_BYTES;
const MOUNTED_FROM = MOUNTED_ON + PATH_BYTES;
const RESERVED_WORDS = 8;
/** struct statfs with 64-bit inodes, the only layout iOS has. */
const Field = {
  BlockSize: 0,
  TransferSize: 4,
  Blocks: 8,
  FreeBlocks: 16,
  AvailableBlocks: 24,
  Files: 32,
  FreeFiles: 40,
  TypeName: TYPE_NAME,
  MountedOn: MOUNTED_ON,
  MountedFrom: MOUNTED_FROM,
  Bytes: MOUNTED_FROM + PATH_BYTES + RESERVED_WORDS * WORD_BYTES,
} as const;

export function volumeBytes(): Uint8Array {
  const bytes = new Uint8Array(Field.Bytes),
    view = new DataView(bytes.buffer),
    encoder = new TextEncoder();
  const wide = (at: number, value: number) =>
    view.setBigUint64(at, BigInt(Math.floor(value)), true);
  view.setUint32(Field.BlockSize, BLOCK_BYTES, true);
  view.setUint32(Field.TransferSize, BLOCK_BYTES, true);
  wide(Field.Blocks, Volume.Bytes / BLOCK_BYTES);
  wide(Field.FreeBlocks, Volume.FreeBytes / BLOCK_BYTES);
  wide(Field.AvailableBlocks, Volume.FreeBytes / BLOCK_BYTES);
  wide(Field.Files, FILES);
  wide(Field.FreeFiles, FILES);
  bytes.set(encoder.encode("hfs"), Field.TypeName);
  bytes.set(encoder.encode("/private/var"), Field.MountedOn);
  bytes.set(encoder.encode("/dev/disk0s1s2"), Field.MountedFrom);
  return bytes;
}

export async function writeVolume(fs: FileSystem, path: number, output: number): Promise<number> {
  await pathStat(fs, fs.locate(path));
  fs.cpu.write(output, volumeBytes());
  return 0;
}

/** getmntinfo and getfsstat list the one volume statfs describes. */
export function mountImports(fs: FileSystem, checked: FileSystem["checked"]) {
  let shared = 0;
  return {
    _getmntinfo: checked((a) => {
      if (!shared) shared = fs.heap.alloc(Field.Bytes) || raise(Errno.NoMemory);
      fs.cpu.write(shared, volumeBytes());
      write32(fs.cpu, a(0), shared);
      return 1;
    }, 0),
    _getfsstat: checked((a) => {
      if (!a(0)) return 1;
      if ((a(1) | 0) < Field.Bytes) return 0;
      fs.cpu.write(a(0), volumeBytes());
      return 1;
    }),
  };
}

const VfsField = {
  BlockSize: 0,
  FragmentSize: 4,
  Blocks: 8,
  FreeBlocks: 12,
  AvailableBlocks: 16,
  Files: 20,
  FreeFiles: 24,
  AvailableFiles: 28,
  Identifier: 32,
  Flags: 36,
  NameMax: 40,
  Bytes: 44,
} as const;
const READ_ONLY_MOUNT = 1;
const NO_SETUID_MOUNT = 2;
const NAME_MAX = 255;
const VOLUME_IDENTIFIER = 0x1000002;

/** struct statvfs: Darwin keeps every count in 32 bits. */
export function statvfsBytes(readOnly: boolean): Uint8Array {
  const bytes = new Uint8Array(VfsField.Bytes),
    view = new DataView(bytes.buffer);
  const free = Math.floor(Volume.FreeBytes / BLOCK_BYTES);
  const fields: [number, number][] = [
    [VfsField.BlockSize, BLOCK_BYTES],
    [VfsField.FragmentSize, BLOCK_BYTES],
    [VfsField.Blocks, Math.floor(Volume.Bytes / BLOCK_BYTES)],
    [VfsField.FreeBlocks, free],
    [VfsField.AvailableBlocks, free],
    [VfsField.Files, FILES],
    [VfsField.FreeFiles, FILES],
    [VfsField.AvailableFiles, FILES],
    [VfsField.Identifier, VOLUME_IDENTIFIER],
    [VfsField.Flags, NO_SETUID_MOUNT | (readOnly ? READ_ONLY_MOUNT : 0)],
    [VfsField.NameMax, NAME_MAX],
  ];
  for (const [at, value] of fields) view.setUint32(at, value, true);
  return bytes;
}
