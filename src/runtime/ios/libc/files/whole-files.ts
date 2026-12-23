import { readStored } from "../../../storage/save-cache";
import type { Inode } from "../../../storage/records";
import type { SaveStores } from "../../../storage/stores";
import { CHUNK_BYTES, Mode, RANDOM_ACCESS_BYTES } from "./constants";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { dropLink } from "./namespace";
import { entryInode, storedInode } from "./stored";

/** Which file a path leads to, by whatever name, and which contents it has. */
export interface FileIdentity {
  readonly file: number | string;
  /** The path from the root, which stays the same when the app changes its directory. */
  readonly path: string;
  /** Changes when the contents do. */
  readonly version: string;
  readonly writable: boolean;
}
export interface FileReplacement {
  readonly file: number;
  /** Where it was opened. */
  readonly path: string;
  readonly bytes: Uint8Array;
  /** Added to `path`, the files that go away together with the old contents. */
  readonly without: readonly string[];
}
const versionOf = ({ size = 0, modified = 0 }: Inode): string => `${size}:${modified}`;

async function bundleFile(fs: FileSystem, path: string): Promise<Uint8Array> {
  const { ipa } = fs;
  if (!ipa.has(path))
    return fs.bundleIsDir(path) ? raise(Errno.IsDirectory) : fs.missingBundlePath(path);
  const large = (ipa.entries?.get(path)?.size ?? 0) >= RANDOM_ACCESS_BYTES;
  if (!ipa.assetBlob || !large) return ipa.read(path);
  return new Uint8Array(await (await ipa.assetBlob(path)).arrayBuffer());
}

/** Reads a file in one transaction, so that it never mixes two replacements. */
export async function readFile(fs: FileSystem, path: string): Promise<Uint8Array> {
  const { home, bundle } = fs.resolve(path);
  if (bundle !== undefined) return bundleFile(fs, bundle);
  if (!home) raise(Errno.IsDirectory);
  return fs.run("readonly", async (stores) => {
    const entry = (await stores.paths.get(home)) ?? raise(Errno.NoEntry);
    if (entry.dir) raise(Errno.IsDirectory);
    const id = entryInode(entry),
      { permissions = Mode.FileDefault, size = 0 } = await storedInode(stores.inodes, id);
    if (!(permissions & Mode.OwnerRead)) raise(Errno.Access);
    const bytes = new Uint8Array(size);
    await readStored(stores, { id, offset: 0, count: size }, (done, part) => bytes.set(part, done));
    return bytes;
  });
}

function savedPath(fs: FileSystem, path: string): string {
  const { home } = fs.resolve(path);
  if (home === undefined) raise(Errno.ReadOnly);
  return home || raise(Errno.IsDirectory);
}

/** The inode of a file that may be written, undefined for one that may be created. */
async function writableInode(
  fs: FileSystem,
  { paths, inodes }: SaveStores,
  home: string,
): Promise<number | undefined> {
  const entry = await paths.get(home);
  if (entry?.dir) raise(Errno.IsDirectory);
  if (!entry) {
    await fs.requireParent(paths, home);
    return undefined;
  }
  const id = entryInode(entry),
    { permissions = Mode.FileDefault } = await storedInode(inodes, id);
  return permissions & Mode.OwnerWrite ? id : raise(Errno.Access);
}

async function createInode({ paths, inodes }: SaveStores, home: string): Promise<number> {
  const inode = await inodes.add({ size: 0, refs: 0, linked: true, created: Date.now() });
  await paths.put(home, { inode });
  return inode;
}

/** Gives a file new contents in one transaction, so that a crash leaves the old or the new ones. */
export async function replaceFile(fs: FileSystem, path: string, bytes: Uint8Array): Promise<void> {
  const home = savedPath(fs, path);
  await fs.run("readwrite", async (stores) => {
    const id = (await writableInode(fs, stores, home)) ?? (await createInode(stores, home));
    await replaceContents(stores, id, await storedInode(stores.inodes, id), bytes);
  });
}
async function replaceContents(
  { inodes, chunks }: SaveStores,
  id: number,
  node: Inode,
  bytes: Uint8Array,
): Promise<Inode> {
  const changed = { ...node, size: bytes.length, modified: Date.now() };
  await chunks.deleteInode(id);
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES)
    await chunks.put([id, offset / CHUNK_BYTES], bytes.slice(offset, offset + CHUNK_BYTES));
  await inodes.put(id, changed);
  return changed;
}

/** Finds a file that can be read; `create` makes an empty one where there is none. */
export async function identifyFile(
  fs: FileSystem,
  path: string,
  create: boolean,
): Promise<FileIdentity> {
  const { home, bundle } = fs.resolve(path);
  if (bundle !== undefined) {
    if (fs.bundleIsDir(bundle)) raise(Errno.IsDirectory);
    if (!fs.ipa.has(bundle)) fs.missingBundlePath(bundle);
    return { file: bundle, path: `/${bundle}`, version: "", writable: false };
  }
  if (!home) raise(Errno.IsDirectory);
  const find = async (stores: SaveStores): Promise<FileIdentity | undefined> => {
    const entry = await stores.paths.get(home);
    if (!entry) return undefined;
    if (entry.dir) raise(Errno.IsDirectory);
    const file = entryInode(entry),
      node = await storedInode(stores.inodes, file),
      { permissions = Mode.FileDefault } = node;
    if (!(permissions & Mode.OwnerRead)) raise(Errno.Access);
    return {
      ...{ file, path: `/${home}`, version: versionOf(node) },
      writable: Boolean(permissions & Mode.OwnerWrite),
    };
  };
  const found = await fs.run("readonly", find);
  if (found) return found;
  if (!create) raise(Errno.NoEntry);
  return fs.run("readwrite", async (stores) => {
    if (!(await stores.paths.get(home))) {
      await fs.requireParent(stores.paths, home);
      await createInode(stores, home);
    }
    return (await find(stores)) ?? raise(Errno.NoEntry);
  });
}

/**
 * Gives files new contents, all of them in one transaction, wherever their paths lead by now.
 * Returns their new versions, undefined for a file that is no more.
 */
export async function replaceFiles(
  fs: FileSystem,
  files: readonly FileReplacement[],
): Promise<(string | undefined)[]> {
  return fs.run("readwrite", async (stores) => {
    const versions: (string | undefined)[] = [];
    for (const { file, path, bytes, without } of files) {
      const node = await stores.inodes.get(file);
      versions.push(node && versionOf(await replaceContents(stores, file, node, bytes)));
      if (!without.length) continue;
      const home = savedPath(fs, path);
      if ((await stores.paths.get(home))?.inode !== file) continue;
      for (const suffix of without) {
        const beside = await stores.paths.get(home + suffix);
        if (beside && !beside.dir) await dropLink(stores, home + suffix, beside);
      }
    }
    return versions;
  });
}
