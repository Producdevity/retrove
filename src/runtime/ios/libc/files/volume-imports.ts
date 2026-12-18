import { Argument } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { descriptorStat, pathStat } from "./stat";
import { statvfsBytes, volumeBytes } from "./volume";

const BUNDLE_VOLUME = 1;
/** Darwin `_PC_*` names mapped to what this file system reports; null means no limit. */
const LIMITS: Readonly<Record<number, number | null>> = {
  1: 32767,
  2: 1024,
  3: 1024,
  4: 255,
  5: 1024,
  6: 512,
  7: 1,
  8: 1,
  9: 255,
  10: 255,
  11: 1,
  12: 1,
  13: 1,
  14: 0,
  15: 1,
  16: 4096,
  17: null,
  18: 64,
  19: null,
  20: null,
  21: null,
  22: null,
  23: null,
  24: 1024,
  25: null,
  26: null,
};

function limit(name: number): number {
  const value = LIMITS[name];
  if (value === undefined) raise(Errno.Invalid);
  return value ?? -1;
}

function output(fs: FileSystem, address: number, bytes: Uint8Array): number {
  if (!address) raise(Errno.Fault);
  fs.cpu.write(address, bytes);
  return 0;
}

export function volumeImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  return {
    _statvfs: checked(async (a) => {
      const located = fs.locate(a(0));
      await pathStat(fs, located);
      return output(fs, a(1), statvfsBytes(located.bundle !== undefined));
    }),
    _fstatvfs: checked(async (a) => {
      const stat = await descriptorStat(fs, a(0));
      return output(fs, a(1), statvfsBytes(stat.device === BUNDLE_VOLUME));
    }),
    _fstatfs: checked(async (a) => {
      await descriptorStat(fs, a(0));
      return output(fs, a(1), volumeBytes());
    }),
    _pathconf: checked(async (a) => {
      await pathStat(fs, fs.locate(a(0)));
      return limit(a(Argument.Second));
    }),
    _fpathconf: checked(async (a) => {
      await descriptorStat(fs, a(0));
      return limit(a(Argument.Second));
    }),
  };
}
