import { readString, write32 } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import { statBytes } from "../file-metadata";
import type { GuestImport } from "../guest-imports";
import type { CallGuest } from "../system/types";
import { Errno, FileError, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { Mode, WORD_BYTES } from "./constants";
import { directoryEntries, pathStat } from "./stat";

const Kind = {
  File: 0,
  Directory: 1,
  Unreadable: 2,
  DirectoryAfter: 3,
  NoStat: 4,
} as const;
const DEPTH_FIRST = 4;
const STAT_BYTES = 108;
const FTW_BYTES = WORD_BYTES + WORD_BYTES;

interface Walker {
  readonly fs: FileSystem;
  readonly callGuest: CallGuest;
  readonly callback: number;
  readonly flags: number;
  readonly extended: boolean;
  readonly stat: number;
  readonly position: number;
}

async function visit(walker: Walker, path: string, level: number): Promise<number> {
  const { fs } = walker;
  const located = fs.resolve(path);
  let mode: number | undefined;
  try {
    const stat = await pathStat(fs, located);
    fs.cpu.write(walker.stat, statBytes(stat));
    mode = stat.mode;
  } catch (error) {
    if (!(error instanceof FileError)) throw error;
    fs.cpu.write(walker.stat, new Uint8Array(STAT_BYTES));
    if (error.errno !== Errno.NoEntry && error.errno !== Errno.Access) throw error;
  }
  const directory = mode !== undefined && (mode & Mode.TypeMask) === Mode.Directory;
  const names = directory ? await childNames(walker, path) : [];
  const unreadable = directory && names === undefined;
  const name = path.replace(/\/+$/, "");
  const base = name.lastIndexOf("/") + 1;
  const report = async (kind: number): Promise<number> => {
    const pointer = fs.heap.string(path);
    try {
      write32(fs.cpu, walker.position, base);
      write32(fs.cpu, walker.position + WORD_BYTES, level);
      const args = [pointer, walker.stat, kind];
      if (walker.extended) args.push(walker.position);
      return (await walker.callGuest(walker.callback, args)) | 0;
    } finally {
      fs.heap.free(pointer);
    }
  };
  if (mode === undefined) return report(Kind.NoStat);
  if (!directory) return report(Kind.File);
  if (unreadable) return report(Kind.Unreadable);
  const depthFirst = walker.extended && walker.flags & DEPTH_FIRST;
  if (!depthFirst) {
    const stop = await report(Kind.Directory);
    if (stop) return stop;
  }
  for (const child of names ?? []) {
    const stop = await visit(walker, `${name}/${child}`, level + 1);
    if (stop) return stop;
  }
  return depthFirst ? report(Kind.DirectoryAfter) : 0;
}

async function childNames(walker: Walker, path: string): Promise<string[] | undefined> {
  try {
    const entries = await directoryEntries(walker.fs, walker.fs.resolve(path));
    return entries.map((entry) => entry.name).filter((name) => name !== "." && name !== "..");
  } catch (error) {
    if (error instanceof FileError) return undefined;
    throw error;
  }
}

async function walk(
  fs: FileSystem,
  callGuest: CallGuest,
  a: (n: number) => number,
  extended: boolean,
): Promise<number> {
  const [root, callback, limit] = [a(0), a(Argument.Second), a(Argument.Third) | 0];
  if (!root) raise(Errno.Fault);
  if (limit < 1) raise(Errno.Invalid);
  const scratch = fs.heap.zero(STAT_BYTES + FTW_BYTES);
  if (!scratch) raise(Errno.NoMemory);
  try {
    const walker: Walker = {
      fs,
      callGuest,
      callback,
      flags: extended ? a(Argument.Fourth) : 0,
      extended,
      stat: scratch,
      position: scratch + STAT_BYTES,
    };
    return await visit(walker, readString(fs.cpu, root), 0);
  } finally {
    fs.heap.free(scratch);
  }
}

export function walkImports(fs: FileSystem, callGuest: CallGuest): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  return {
    _ftw: checked((a) => walk(fs, callGuest, a, false)),
    _nftw: checked((a) => walk(fs, callGuest, a, true)),
  };
}
