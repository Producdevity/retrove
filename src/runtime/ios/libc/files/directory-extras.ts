import { read32, write32 } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import { DIRENT_BYTES, DIRENT_NAME_OFFSET, direntBytes } from "../file-metadata";
import type { GuestImport } from "../guest-imports";
import type { CallGuest } from "../system/types";
import { WORD_BYTES } from "./constants";
import { nextRecord } from "./directory-imports";
import { Errno, FileError, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { directoryEntries } from "./stat";

function direntName(fs: FileSystem, entry: number): Uint8Array {
  const bytes = fs.cpu.read(entry + DIRENT_NAME_OFFSET, DIRENT_BYTES - DIRENT_NAME_OFFSET);
  const end = bytes.indexOf(0);
  return end < 0 ? bytes : bytes.subarray(0, end);
}

/** strcoll in the C locale: unsigned byte order. */
const MIN_SORTABLE = 2;

export function compareNames(left: Uint8Array, right: Uint8Array): number {
  const common = Math.min(left.length, right.length);
  for (let index = 0; index < common; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference;
  }
  return left.length - right.length;
}

async function rewind(fs: FileSystem, handle: number): Promise<void> {
  const directory = fs.directoryStreams.get(handle);
  if (!directory) raise(Errno.BadDescriptor);
  directory.entries = await directoryEntries(fs, directory.located);
  directory.position = 0;
}

function readRecord(fs: FileSystem, handle: number, entry: number, result: number): number {
  const record = nextRecord(fs, handle);
  if (record) fs.cpu.write(entry, record);
  write32(fs.cpu, result, record ? entry : 0);
  return 0;
}

/** Stable merge sort whose comparison is a guest call over two pointer slots. */
async function sortEntries(
  fs: FileSystem,
  callGuest: CallGuest,
  compare: number,
  items: number[],
): Promise<number[]> {
  if (items.length < MIN_SORTABLE) return items;
  const slots = fs.heap.zero(WORD_BYTES + WORD_BYTES);
  if (!slots) raise(Errno.NoMemory);
  const second = slots + WORD_BYTES;
  const order = async (left: number, right: number): Promise<number> => {
    write32(fs.cpu, slots, left);
    write32(fs.cpu, second, right);
    return (await callGuest(compare, [slots, second])) | 0;
  };
  const merge = async (list: number[]): Promise<number[]> => {
    if (list.length < MIN_SORTABLE) return list;
    const middle = list.length >> 1;
    const [left, right] = [await merge(list.slice(0, middle)), await merge(list.slice(middle))];
    const merged: number[] = [];
    let l = 0,
      r = 0;
    while (l < left.length && r < right.length) {
      const [a, b] = [left[l] ?? 0, right[r] ?? 0];
      if ((await order(a, b)) <= 0) {
        merged.push(a);
        l++;
      } else {
        merged.push(b);
        r++;
      }
    }
    return [...merged, ...left.slice(l), ...right.slice(r)];
  };
  try {
    return await merge(items);
  } finally {
    fs.heap.free(slots);
  }
}

async function scanDirectory(fs: FileSystem, callGuest: CallGuest, a: (n: number) => number) {
  if (!a(0) || !a(Argument.Second)) raise(Errno.Fault);
  const entries = await directoryEntries(fs, fs.locate(a(0)));
  const select = a(Argument.Third),
    compare = a(Argument.Fourth);
  const chosen: number[] = [];
  const release = () => chosen.forEach((pointer) => fs.heap.free(pointer));
  try {
    for (const [index, entry] of entries.entries()) {
      const record = direntBytes(entry, index + 1);
      if (!record) raise(Errno.NameTooLong);
      const pointer = fs.heap.zero(DIRENT_BYTES);
      if (!pointer) raise(Errno.NoMemory);
      fs.cpu.write(pointer, record);
      if (!select || (await callGuest(select, [pointer]))) chosen.push(pointer);
      else fs.heap.free(pointer);
    }
    const ordered = compare ? await sortEntries(fs, callGuest, compare, chosen) : chosen;
    const list = fs.heap.zero(Math.max(ordered.length, 1) * WORD_BYTES);
    if (!list) raise(Errno.NoMemory);
    ordered.forEach((pointer, index) => write32(fs.cpu, list + index * WORD_BYTES, pointer));
    write32(fs.cpu, a(Argument.Second), list);
    return ordered.length;
  } catch (error) {
    release();
    throw error;
  }
}

export function directoryExtraImports(
  fs: FileSystem,
  callGuest: CallGuest | undefined,
): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  const imports: Record<string, GuestImport> = {
    _rewinddir: checked(async (a) => {
      await rewind(fs, a(0));
      return undefined;
    }),
    _telldir: checked((a) => fs.directoryStreams.get(a(0))?.position ?? raise(Errno.BadDescriptor)),
    _seekdir: checked((a) => {
      const directory = fs.directoryStreams.get(a(0));
      if (!directory) raise(Errno.BadDescriptor);
      directory.position = Math.min(a(1), directory.entries.length);
      return undefined;
    }),
    _readdir_r: (a) => {
      try {
        return readRecord(fs, a(0), a(1), a(Argument.Third));
      } catch (error) {
        if (error instanceof FileError) return error.errno;
        throw error;
      }
    },
    _alphasort: (a) =>
      compareNames(direntName(fs, read32(fs.cpu, a(0))), direntName(fs, read32(fs.cpu, a(1)))),
  };
  if (callGuest) imports._scandir = checked((a) => scanDirectory(fs, callGuest, a));
  return imports;
}
