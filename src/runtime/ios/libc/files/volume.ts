import { WORD_BYTES } from "../../abi/scalars";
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

export async function writeVolume(fs: FileSystem, path: number, output: number): Promise<number> {
  await pathStat(fs, fs.locate(path));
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
  fs.cpu.write(output, bytes);
  return 0;
}
