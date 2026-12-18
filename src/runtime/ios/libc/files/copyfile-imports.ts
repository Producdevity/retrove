import { write32 } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import { Mode, Open, WORD_BYTES } from "./constants";
import { setDescriptorMetadata } from "./descriptor-metadata";
import { Errno, FileError, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { makeDirectory, removePath, setMetadata } from "./namespace";
import { openFile } from "./open";
import { descriptorStat, pathStat } from "./stat";
import { closeDescriptor, immediate, readDescriptor, writeDescriptor } from "./transfer";

const Copy = {
  Acl: 1,
  Stat: 2,
  Xattr: 4,
  Data: 8,
  Recursive: 0x8000,
  Check: 0x10000,
  Exclusive: 0x20000,
  Move: 0x100000,
  Unlink: 0x200000,
} as const;
const COPIED = 8;
const STATE_BYTES = 16;
const COPY_BUFFER_BYTES = 8192;

type StateTable = Map<number, Map<number, number>>;

/** Streams every remaining byte of one descriptor into another and returns the count. */
async function copyBytes(fs: FileSystem, from: number, to: number): Promise<number> {
  const buffer = fs.heap.zero(COPY_BUFFER_BYTES);
  if (!buffer) raise(Errno.NoMemory);
  try {
    let total = 0;
    for (;;) {
      const count = immediate(await readDescriptor(fs, from, buffer, COPY_BUFFER_BYTES));
      if (!count) return total;
      const written = immediate(await writeDescriptor(fs, to, buffer, count));
      total += written;
      if (written < count) raise(Errno.NoSpace);
    }
  } finally {
    fs.heap.free(buffer);
  }
}

async function exists(fs: FileSystem, address: number): Promise<boolean> {
  try {
    await pathStat(fs, fs.locate(address));
    return true;
  } catch (error) {
    if (error instanceof FileError && error.errno === Errno.NoEntry) return false;
    throw error;
  }
}

function record(states: StateTable, state: number, copied: number): void {
  if (state) states.get(state)?.set(COPIED, copied);
}

async function copyPath(fs: FileSystem, states: StateTable, a: (n: number) => number) {
  const [from, to, state, flags] = [a(0), a(1), a(Argument.Third), a(Argument.Fourth)];
  if (!from || !to) raise(Errno.Fault);
  const source = await pathStat(fs, fs.locate(from));
  const directory = (source.mode & Mode.TypeMask) === Mode.Directory;
  if (flags & Copy.Check) return flags & (Copy.Stat | Copy.Data) & (directory ? Copy.Stat : -1);
  if (directory && flags & Copy.Recursive) raise(Errno.NotSupported);
  const present = await exists(fs, to);
  if (present && flags & Copy.Exclusive) raise(Errno.Exists);
  if (present && flags & Copy.Unlink) await removePath(fs, to, directory);
  let copied = 0;
  if (directory) {
    if (!present || flags & Copy.Unlink) await makeDirectory(fs, to);
  } else if (flags & Copy.Data || !present || flags & Copy.Unlink) {
    const input = await openFile(fs, from, Open.ReadOnly);
    try {
      const output = await openFile(fs, to, Open.WriteOnly | Open.Create | Open.Truncate);
      try {
        if (flags & Copy.Data) copied = await copyBytes(fs, input, output);
      } finally {
        await closeDescriptor(fs, output);
      }
    } finally {
      await closeDescriptor(fs, input);
    }
  }
  if (flags & Copy.Stat)
    await setMetadata(fs, to, {
      permissions: source.mode & Mode.Permissions,
      modified: source.modified ?? Date.now(),
    });
  record(states, state, copied);
  if (flags & Copy.Move) await removePath(fs, from, directory);
  return 0;
}

async function copyDescriptor(fs: FileSystem, states: StateTable, a: (n: number) => number) {
  const [from, to, state, flags] = [a(0), a(1), a(Argument.Third), a(Argument.Fourth)];
  const source = await descriptorStat(fs, from);
  await descriptorStat(fs, to);
  if (flags & Copy.Check) return flags & (Copy.Stat | Copy.Data);
  const copied = flags & Copy.Data ? await copyBytes(fs, from, to) : 0;
  if (flags & Copy.Stat)
    await setDescriptorMetadata(fs, to, {
      permissions: source.mode & Mode.Permissions,
      modified: source.modified ?? Date.now(),
    });
  record(states, state, copied);
  return 0;
}

export function copyfileImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  const states: StateTable = new Map();
  return {
    _copyfile: checked((a) => copyPath(fs, states, a)),
    _fcopyfile: checked((a) => copyDescriptor(fs, states, a)),
    _copyfile_state_alloc: () => {
      const state = fs.heap.zero(STATE_BYTES);
      if (state) states.set(state, new Map());
      return state;
    },
    _copyfile_state_free: (a) => {
      const state = a(0);
      if (state && states.delete(state)) fs.heap.free(state);
      return 0;
    },
    _copyfile_state_set: (a) => {
      const values = states.get(a(0));
      if (!values) return fs.fail(Errno.Invalid);
      values.set(a(1), a(Argument.Third));
      return 0;
    },
    _copyfile_state_get: (a) => {
      const values = states.get(a(0));
      if (!values || !a(Argument.Third)) return fs.fail(Errno.Invalid);
      write32(fs.cpu, a(Argument.Third), values.get(a(1)) ?? 0);
      if (a(1) === COPIED) write32(fs.cpu, a(Argument.Third) + WORD_BYTES, 0);
      return 0;
    },
  };
}
