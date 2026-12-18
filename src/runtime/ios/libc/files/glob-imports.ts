import { read32, readString, write32 } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import { DIRENT_NAME_OFFSET } from "../file-metadata";
import { GlobFlag, GlobResult, globPaths, type GlobSource } from "../glob";
import type { GuestImport } from "../guest-imports";
import type { CallGuest } from "../system/types";
import { Mode, WORD_BYTES } from "./constants";
import { Errno, FileError } from "./errno";
import type { FileSystem } from "./file-system";
import { directoryEntries, pathStat } from "./stat";

/** struct glob_t as Darwin lays it out. */
const Field = {
  Count: 0,
  Matched: 4,
  Offset: 8,
  Flags: 12,
  Vector: 16,
  ErrorFunction: 20,
  CloseDirectory: 24,
  ReadDirectory: 28,
  OpenDirectory: 32,
  LinkStat: 36,
  Stat: 40,
} as const;
const STAT_MODE_OFFSET = 4;
const STAT_BYTES = 108;

function ownSource(fs: FileSystem): GlobSource {
  return {
    async list(directory) {
      try {
        const entries = await directoryEntries(fs, fs.resolve(directory));
        return entries.map((entry) => entry.name);
      } catch (error) {
        if (error instanceof FileError) return error.errno;
        throw error;
      }
    },
    async isDirectory(path) {
      try {
        const stat = await pathStat(fs, fs.resolve(path));
        return (stat.mode & Mode.TypeMask) === Mode.Directory;
      } catch (error) {
        if (error instanceof FileError) return undefined;
        throw error;
      }
    },
  };
}

/** GLOB_ALTDIRFUNC: the guest supplies opendir, readdir, closedir and lstat. */
function guestSource(fs: FileSystem, callGuest: CallGuest, table: number): GlobSource {
  const pointer = (field: number) => read32(fs.cpu, table + field);
  const withString = async <T>(text: string, use: (address: number) => Promise<T>): Promise<T> => {
    const address = fs.heap.string(text);
    try {
      return await use(address);
    } finally {
      fs.heap.free(address);
    }
  };
  return {
    list: (directory) =>
      withString(directory, async (address) => {
        const handle = await callGuest(pointer(Field.OpenDirectory), [address]);
        if (!handle) return Errno.NoEntry;
        const names: string[] = [];
        for (let entry = await callGuest(pointer(Field.ReadDirectory), [handle]); entry;) {
          names.push(readString(fs.cpu, entry + DIRENT_NAME_OFFSET));
          entry = await callGuest(pointer(Field.ReadDirectory), [handle]);
        }
        await callGuest(pointer(Field.CloseDirectory), [handle]);
        return names;
      }),
    isDirectory: (path) =>
      withString(path, async (address) => {
        const buffer = fs.heap.zero(STAT_BYTES);
        try {
          if (await callGuest(pointer(Field.LinkStat), [address, buffer])) return undefined;
          const mode = new DataView(fs.cpu.read(buffer, STAT_BYTES).buffer).getUint16(
            STAT_MODE_OFFSET,
            true,
          );
          return (mode & Mode.TypeMask) === Mode.Directory;
        } finally {
          fs.heap.free(buffer);
        }
      }),
  };
}

function storedPointers(fs: FileSystem, glob: number): number[] {
  const vector = read32(fs.cpu, glob + Field.Vector);
  const first = read32(fs.cpu, glob + Field.Offset);
  const count = read32(fs.cpu, glob + Field.Count);
  if (!vector) return [];
  return Array.from({ length: count }, (_, index) =>
    read32(fs.cpu, vector + (first + index) * WORD_BYTES),
  );
}

function releasePaths(fs: FileSystem, glob: number): void {
  const vector = read32(fs.cpu, glob + Field.Vector);
  if (!vector) return;
  storedPointers(fs, glob).forEach((pointer) => fs.heap.free(pointer));
  fs.heap.free(vector);
  write32(fs.cpu, glob + Field.Vector, 0);
  write32(fs.cpu, glob + Field.Count, 0);
}

function storePaths(fs: FileSystem, glob: number, kept: number[], added: string[]): boolean {
  const offset = read32(fs.cpu, glob + Field.Offset);
  const pointers = [...kept, ...added.map((path) => fs.heap.string(path))];
  const vector = fs.heap.zero((offset + pointers.length + 1) * WORD_BYTES);
  if (!vector) return false;
  pointers.forEach((pointer, index) =>
    write32(fs.cpu, vector + (offset + index) * WORD_BYTES, pointer),
  );
  write32(fs.cpu, glob + Field.Vector, vector);
  write32(fs.cpu, glob + Field.Count, pointers.length);
  write32(fs.cpu, glob + Field.Matched, added.length);
  return true;
}

async function runGlob(fs: FileSystem, callGuest: CallGuest | undefined, a: (n: number) => number) {
  const [pattern, flags, errfunc, glob] = [
    readString(fs.cpu, a(0)),
    a(1),
    a(Argument.Third),
    a(Argument.Fourth),
  ];
  if (!glob) return GlobResult.Aborted;
  if (flags & GlobFlag.AlternateDirectory && !callGuest) return GlobResult.Aborted;
  const appended = !!(flags & GlobFlag.Append);
  if (!appended) {
    const kept = flags & GlobFlag.DoOffsets ? read32(fs.cpu, glob + Field.Offset) : 0;
    write32(fs.cpu, glob + Field.Vector, 0);
    write32(fs.cpu, glob + Field.Offset, kept);
    write32(fs.cpu, glob + Field.Count, 0);
  }
  write32(fs.cpu, glob + Field.ErrorFunction, errfunc);
  const source =
    flags & GlobFlag.AlternateDirectory && callGuest
      ? guestSource(fs, callGuest, glob)
      : ownSource(fs);
  const previous = appended ? storedPointers(fs, glob) : [];
  const outcome = await globPaths(pattern, {
    flags,
    home: "/",
    source,
    failed: async (path, errno) => {
      if (!errfunc || !callGuest) return false;
      const address = fs.heap.string(path);
      try {
        return (await callGuest(errfunc, [address, errno])) !== 0;
      } finally {
        fs.heap.free(address);
      }
    },
  });
  write32(fs.cpu, glob + Field.Flags, flags | (outcome.magic ? GlobFlag.MagicChar : 0));
  if (outcome.status) return outcome.status;
  const oldVector = read32(fs.cpu, glob + Field.Vector);
  if (!storePaths(fs, glob, previous, outcome.paths)) return GlobResult.NoSpace;
  if (appended && oldVector) fs.heap.free(oldVector);
  return 0;
}

export function globImports(
  fs: FileSystem,
  callGuest: CallGuest | undefined,
): Record<string, GuestImport> {
  return {
    _glob: (a) => runGlob(fs, callGuest, a),
    _globfree: (a) => {
      if (a(0)) releasePaths(fs, a(0));
    },
  };
}
