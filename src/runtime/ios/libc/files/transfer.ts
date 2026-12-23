import { Gauge, gauges } from "../../../diagnostics/gauges";
import {
  CHUNK_BYTES,
  CONSOLE_WRITE_LIMIT,
  FIRST_FILE_DESCRIPTOR,
  Open,
  Standard,
  Whence,
  ZERO,
} from "./constants";
import type { BlockSource } from "../../../storage/bundle-blocks";
import { Errno, raise } from "./errno";
import { after, type Eventually } from "./eventually";
import type { FileSystem } from "./file-system";
import { descriptorStat } from "./stat";
import { storedInode } from "./stored";
import type { LargeAsset, OpenFile, TransferResult } from "./types";

function savedInode(file: OpenFile): number {
  if (file.inode === undefined) throw new Error("Descriptor has no inode.");
  return file.inode;
}

function readAsset(
  fs: FileSystem,
  asset: LargeAsset,
  offset: number,
  pointer: number,
  count: number,
): Eventually<number> {
  const write = (done: number, bytes: Uint8Array): void => fs.cpu.write(pointer + done, bytes);
  const { source } = asset;
  const cached = source && fs.blocks.cached(asset.path, source.size, offset, count, write);
  if (cached !== undefined) return cached;
  return loadAsset(asset).then((loaded) =>
    fs.blocks.read(asset.path, loaded, offset, count, write),
  );
}
async function loadAsset(asset: LargeAsset): Promise<BlockSource> {
  const blob = await (asset.blob ??= asset.load());
  return (asset.source ??= {
    size: blob.size,
    slice(start, end) {
      gauges.add(Gauge.BundleReads, 1);
      gauges.add(Gauge.BundleReadBytes, end - start);
      return blob.slice(start, end);
    },
  });
}

function readBundle(
  fs: FileSystem,
  file: OpenFile,
  bundle: string,
  offset: number,
  pointer: number,
  n: number,
): Eventually<number> {
  if (file.asset) return readAsset(fs, file.asset, offset, pointer, n);
  const copy = (data: Uint8Array): number => {
    const bytes = data.subarray(offset, offset + n);
    if (bytes.length) fs.cpu.write(pointer, bytes);
    return bytes.length;
  };
  return file.data ? copy(file.data) : loadBundle(fs, file, bundle).then(copy);
}
async function loadBundle(fs: FileSystem, file: OpenFile, bundle: string): Promise<Uint8Array> {
  const data = await fs.ipa.read(bundle);
  if (!file.data) gauges.add(Gauge.FileCacheBytes, data.length);
  return (file.data ??= data);
}

/** Reads from a bundle or saved file at an explicit offset, leaving its position alone. */
export function readAt(
  fs: FileSystem,
  file: OpenFile,
  offset: number,
  pointer: number,
  n: number,
): Eventually<number> {
  if (file.mode === Open.WriteOnly) raise(Errno.BadDescriptor);
  if (file.directory) raise(Errno.IsDirectory);
  if (!n) return 0;
  if (file.bundle) return readBundle(fs, file, file.bundle, offset, pointer, n);
  return fs.readSaved(savedInode(file), offset, pointer, n);
}

export function readDescriptor(
  fs: FileSystem,
  fd: number,
  pointer: number,
  n: number,
): Eventually<TransferResult> {
  if (fd === Standard.Input && !fs.fds.has(fd) && !fs.closedStandard.has(Standard.Input)) return 0;
  const file = fs.fdFor(fd);
  if (file.device) return file.device.read(pointer, n);
  return after(readAt(fs, file, file.offset, pointer, n), (count) => {
    file.offset += count;
    return count;
  });
}

/** The last block of a restored file is as short as the file; a write needs all of it. */
function wholeBlock(stored: Uint8Array | undefined): Uint8Array {
  if (stored?.length === CHUNK_BYTES) return stored;
  const block = new Uint8Array(CHUNK_BYTES);
  if (stored) block.set(stored);
  return block;
}
/** Writes a saved file at an offset, or at its end when none is given, and returns the end position. */
export async function writeAt(
  fs: FileSystem,
  file: OpenFile,
  offset: number | undefined,
  pointer: number,
  n: number,
): Promise<number> {
  if (!file.mode) raise(Errno.BadDescriptor);
  const id = savedInode(file);
  return fs.run("readwrite", async ({ inodes, chunks }) => {
    const node = await storedInode(inodes, id);
    const start = offset ?? node.size ?? 0;
    if (!Number.isSafeInteger(start + n)) raise(Errno.TooBig);
    for (let done = 0; done < n;) {
      const pos = start + done,
        local = pos % CHUNK_BYTES;
      const count = Math.min(CHUNK_BYTES - local, n - done);
      const key: [number, number] = [id, Math.floor(pos / CHUNK_BYTES)];
      const bytes = fs.cpu.read(pointer + done, count);
      if (count === CHUNK_BYTES) await chunks.put(key, bytes);
      else {
        const block = wholeBlock(await chunks.get(key));
        block.set(bytes, local);
        await chunks.put(key, block);
      }
      done += count;
    }
    node.size = Math.max(node.size ?? 0, start + n);
    node.modified = Date.now();
    await inodes.put(id, node);
    return start + n;
  });
}

export async function writeDescriptor(
  fs: FileSystem,
  fd: number,
  pointer: number,
  n: number,
): Promise<TransferResult> {
  if (
    (fd === Standard.Output || fd === Standard.Error) &&
    !fs.fds.has(fd) &&
    !fs.closedStandard.has(fd)
  ) {
    fs.log(new TextDecoder().decode(fs.cpu.read(pointer, Math.min(n, CONSOLE_WRITE_LIMIT))));
    return n;
  }
  const file = fs.fdFor(fd);
  if (file.device) return file.device.write(pointer, n);
  if (!file.mode) raise(Errno.BadDescriptor);
  if (!n) return 0;
  file.offset = await writeAt(fs, file, file.append ? undefined : file.offset, pointer, n);
  return n;
}

export function seekDescriptor(
  fs: FileSystem,
  fd: number,
  distance: bigint,
  origin: number,
): Eventually<bigint> {
  if (fd < FIRST_FILE_DESCRIPTOR && !fs.fds.has(fd)) raise(Errno.IllegalSeek);
  const file = fs.fdFor(fd);
  if (origin > Whence.End) raise(Errno.Invalid);
  if (file.device) {
    if (!file.device.seek) raise(Errno.IllegalSeek);
    return file.device.seek(distance, origin);
  }
  const move = (start: number): bigint => {
    const pos = BigInt(start) + distance;
    if (pos < ZERO) raise(Errno.Invalid);
    if (pos > BigInt(Number.MAX_SAFE_INTEGER)) raise(Errno.Overflow);
    file.offset = Number(pos);
    return pos;
  };
  if (origin === Whence.End) return after(descriptorStat(fs, fd), ({ size }) => move(size ?? 0));
  return move(origin === Whence.Current ? file.offset : 0);
}

export async function closeDescriptor(fs: FileSystem, fd: number): Promise<number> {
  if (fs.isStandard(fd)) {
    fs.closedStandard.add(fd);
    return 0;
  }
  const file = fs.fdFor(fd);
  if (file.shares) {
    file.shares--;
    fs.fds.delete(fd);
    if (fd < FIRST_FILE_DESCRIPTOR) fs.closedStandard.add(fd);
    return 0;
  }
  fs.locks.delete(file);
  if (file.device) await file.device.close();
  if (file.asset && --file.asset.references === 0 && file.bundle)
    fs.largeAssets.delete(file.bundle);
  if (file.data) gauges.add(Gauge.FileCacheBytes, -file.data.length);
  const id = file.inode;
  if (id !== undefined) {
    await fs.run(
      "readwrite",
      async ({ inodes, chunks }) => {
        const node = await storedInode(inodes, id);
        node.refs--;
        if (!node.refs && !node.linked) {
          await inodes.delete(id);
          await chunks.deleteInode(id);
        } else await inodes.put(id, node);
      },
      "relaxed",
    );
  }
  fs.fds.delete(fd);
  if (fd < FIRST_FILE_DESCRIPTOR) fs.closedStandard.add(fd);
  return 0;
}

/** Standard I/O on a socket descriptor cannot be resumed from a stream. */
export function immediate(result: TransferResult): number {
  if (typeof result !== "number") raise(Errno.Invalid);
  return result;
}
