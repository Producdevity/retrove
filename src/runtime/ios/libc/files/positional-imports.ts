import { read32 } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import { i64 } from "../float-words";
import type { GuestImport } from "../guest-imports";
import { MAX_TRANSFER_BYTES, Mode, WORD_BYTES, ZERO } from "./constants";
import { savedFile, truncateInode } from "./descriptor-metadata";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { entryInode } from "./stored";
import { immediate, readAt, readDescriptor, writeAt, writeDescriptor } from "./transfer";
import type { OpenFile } from "./types";

const IOV_MAX = 1024;
const IOVEC_BYTES = WORD_BYTES + WORD_BYTES;
const Vector = { Descriptor: 0, Segments: 1, Count: 2 } as const;

function seekable(fs: FileSystem, fd: number, offset: bigint): { file: OpenFile; at: number } {
  if (fs.isStandard(fd)) raise(Errno.IllegalSeek);
  const file = fs.fdFor(fd);
  if (file.device) raise(Errno.IllegalSeek);
  if (offset < ZERO) raise(Errno.Invalid);
  if (offset > BigInt(Number.MAX_SAFE_INTEGER)) raise(Errno.Overflow);
  return { file, at: Number(offset) };
}

function segments(fs: FileSystem, address: number, count: number) {
  if (count < 1 || count > IOV_MAX) raise(Errno.Invalid);
  const list = Array.from({ length: count }, (_, index) => ({
    base: read32(fs.cpu, address + index * IOVEC_BYTES),
    length: read32(fs.cpu, address + index * IOVEC_BYTES + WORD_BYTES),
  }));
  const total = list.reduce((sum, { length }) => sum + length, 0);
  if (total > MAX_TRANSFER_BYTES) raise(Errno.Invalid);
  return list;
}

/** readv and writev stop at the first short transfer. */
async function vectorTransfer(fs: FileSystem, a: (n: number) => number, write: boolean) {
  const fd = a(Vector.Descriptor);
  let done = 0;
  for (const { base, length } of segments(fs, a(Vector.Segments), a(Vector.Count) | 0)) {
    const moved = immediate(await (write ? writeDescriptor : readDescriptor)(fs, fd, base, length));
    done += moved;
    if (moved < length) break;
  }
  return done;
}

async function truncatePath(fs: FileSystem, path: number, length: bigint): Promise<number> {
  const located = fs.locate(path);
  if (length < ZERO) raise(Errno.Invalid);
  if (located.bundle !== undefined) raise(Errno.ReadOnly);
  const home = located.home;
  const item = await fs.run("readonly", ({ paths }) => paths.get(home));
  if (!item) raise(Errno.NoEntry);
  if (item.dir) raise(Errno.IsDirectory);
  const id = entryInode(item);
  const stat = await fs.run("readonly", ({ inodes }) => inodes.get(id));
  if (stat && !((stat.permissions ?? Mode.FileDefault) & Mode.OwnerWrite)) raise(Errno.Access);
  return truncateInode(fs, id, Number(length));
}

/** pread, pwrite, readv, writev, ftruncate and truncate. */
export function positionalImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  return {
    _pread: fs.systemCall((a) => {
      const { file, at } = seekable(fs, a(0), i64(a, Argument.Fourth));
      return readAt(fs, file, at, a(1), a(Argument.Third));
    }),
    _pwrite: fs.systemCall(async (a) => {
      const { file, at } = seekable(fs, a(0), i64(a, Argument.Fourth));
      const count = a(Argument.Third);
      if (!count) return 0;
      await writeAt(fs, file, at, a(1), count);
      return count;
    }),
    _readv: fs.systemCall((a) => vectorTransfer(fs, a, false)),
    _writev: fs.systemCall((a) => vectorTransfer(fs, a, true)),
    _ftruncate: checked((a) => {
      const file = fs.fdFor(a(0)),
        length = i64(a, 1);
      if (file.device || !file.mode) raise(Errno.Invalid);
      if (length < ZERO) raise(Errno.Invalid);
      return truncateInode(fs, savedFile(file), Number(length));
    }),
    _truncate: checked((a) => truncatePath(fs, a(0), i64(a, 1))),
  };
}
