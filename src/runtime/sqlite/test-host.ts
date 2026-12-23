import initialize from "../../../web/vendor/sqlite3-node.mjs";
import { SqliteEngine } from "./engine";
import { UnreadableFile, type DatabaseStorage } from "./guest-files";
import { SharedDatabases } from "./shared/databases";
import { sqliteImports, type SqliteHost } from "./imports";
import type { SqliteImports } from "./statements";

export const engine = initialize({ print: () => undefined, printErr: () => undefined }).then(
  (module) => new SqliteEngine(module),
);
const MEMORY_BYTES = 0x10_0000;
const FIRST_ALLOCATION = 0x100;
const ALIGNMENT = 15;
const WORD = 4;
const UNIT_BYTES = 2;

type GuestFunction = (args: readonly number[]) => number;

/** Guest memory and a bump allocator. */
function memoryOf() {
  const memory = new Uint8Array(MEMORY_BYTES);
  const view = new DataView(memory.buffer);
  let next = FIRST_ALLOCATION;
  const allocate = (bytes: number) => {
    const pointer = next;
    next += (bytes + ALIGNMENT) & ~ALIGNMENT;
    return pointer;
  };
  const text = (value: string) => {
    const bytes = new TextEncoder().encode(value);
    const pointer = allocate(bytes.length + 1);
    memory.set(bytes, pointer);
    return pointer;
  };
  const wide = (value: string) => {
    const pointer = allocate(value.length * UNIT_BYTES + UNIT_BYTES);
    for (let index = 0; index < value.length; index++)
      view.setUint16(pointer + index * UNIT_BYTES, value.charCodeAt(index), true);
    return pointer;
  };
  const string = (pointer: number) =>
    new TextDecoder().decode(memory.slice(pointer, memory.indexOf(0, pointer)));
  const blob = (bytes: number[]) => {
    const pointer = allocate(bytes.length);
    memory.set(bytes, pointer);
    return pointer;
  };
  return { memory, view, allocate, text, wide, string, blob };
}

const ELSEWHERE = 0xf000;
interface Disk {
  full: boolean;
  unreadable: boolean;
  readOnly: boolean;
  writes: number;
  /** Runs before each write. */
  slow: () => Promise<void>;
}
/** Files by path, with numbers that stay the same however a file is called. */
function diskOf(files: Map<string, Uint8Array>, disk: Disk) {
  const numbers = new Map<string, number>(),
    versions = new Map<Uint8Array, string>();
  let last = 0;
  const at = (path: string): string => new URL(path, "file:///").pathname;
  const number = (path: string): number => {
    const known = numbers.get(path) ?? ++last;
    numbers.set(path, known);
    return known;
  };
  const version = (path: string): string => {
    const bytes = files.get(path);
    if (!bytes) return "";
    const known = versions.get(bytes) ?? String(++last);
    versions.set(bytes, known);
    return known;
  };
  const storage: DatabaseStorage = {
    async identify(name, create) {
      const path = at(name);
      if (disk.unreadable) throw new UnreadableFile("The disk does not answer");
      if (!files.has(path)) {
        if (!create || disk.readOnly) return undefined;
        files.set(path, new Uint8Array());
      }
      return { file: number(path), path, version: version(path), writable: !disk.readOnly };
    },
    read: async (name) => files.get(at(name)),
    async replace(changes) {
      await disk.slow();
      if (disk.full) throw new Error("The disk is full");
      return changes.map(({ file, bytes, path, without }) => {
        const [found] = [...numbers].find(([, each]) => each === file) ?? [];
        if (found === undefined || !files.has(found)) return undefined;
        disk.writes++;
        files.set(found, bytes);
        for (const suffix of without) files.delete(at(path) + suffix);
        return version(found);
      });
    },
  };
  const remove = (path: string): void => {
    files.delete(path);
    numbers.delete(path);
  };
  const rename = (from: string, to: string): void => {
    const bytes = files.get(from);
    if (!bytes) return;
    const moved = number(from);
    remove(from);
    files.set(to, bytes);
    numbers.set(to, moved);
  };
  return { storage, remove, rename };
}

/** A fake guest: memory, guest functions written in JS, and the libsqlite3 imports over them. */
export function guest(files: Map<string, Uint8Array>) {
  const mem = memoryOf();
  const { memory, view, allocate, text, string } = mem;
  const callbacks: number[][] = [];
  const functions = new Map<number, GuestFunction>();
  const warnings: { message: string; details: Record<string, unknown> }[] = [];
  const freed: number[] = [];
  const disk: Disk = {
    full: false,
    unreadable: false,
    readOnly: false,
    writes: 0,
    slow: async () => undefined,
  };
  const warn = (message: string, details: Record<string, unknown>) =>
    void warnings.push({ message, details });
  const inodes = diskOf(files, disk);
  const databases = new SharedDatabases({
    ...inodes.storage,
    engine: () => engine,
    wait: async (poll) => {
      while (poll() === undefined) await new Promise((resolve) => setTimeout(resolve, 0));
    },
    warn,
  });
  const host: SqliteHost = {
    read: (pointer) => view.getUint32(pointer, true),
    write: (pointer, value) => view.setUint32(pointer, value >>> 0, true),
    readBytes: (pointer, length) => memory.slice(pointer, pointer + length),
    writeBytes: (pointer, bytes) => memory.set(bytes, pointer),
    cString: (pointer) => memory.slice(pointer, memory.indexOf(0, pointer)),
    allocate,
    free: (pointer) => void freed.push(pointer),
    callGuestSync: (implementation, args) => functions.get(implementation)?.(args) ?? 0,
    callGuest: async (implementation, args) => {
      callbacks.push([...args]);
      return functions.get(implementation)?.(args) ?? 0;
    },
    databases,
    warn,
  };
  const imports: SqliteImports = sqliteImports(host);
  const word = (pointer: number) => view.getUint32(pointer, true);
  const call = async (name: string, ...values: number[]) => {
    const result = imports[name]?.((index) => values[index] ?? 0);
    // The arguments are in registers, which other threads change while the call waits.
    if (result instanceof Promise) values.fill(ELSEWHERE);
    return await result;
  };
  /** A call whose import answers synchronously, as a guest callback needs. */
  const sync = (name: string, ...values: number[]) => {
    const result = imports[name]?.((index) => values[index] ?? 0);
    if (result instanceof Promise) throw new Error(`${name} was asynchronous`);
    return Number(result);
  };
  const open = async (path = ":memory:") => {
    const slot = allocate(WORD);
    await call("_sqlite3_open", text(path), slot);
    return word(slot);
  };
  const exec = async (db: number, sql: string) =>
    await call("_sqlite3_exec", db, text(sql), 0, 0, 0);
  const prepare = async (db: number, sql: string) => {
    const slot = allocate(WORD);
    await call("_sqlite3_prepare_v2", db, text(sql), -1, slot, 0);
    return word(slot);
  };
  const scalar = async (db: number, sql: string) => {
    const statement = await prepare(db, sql);
    await call("_sqlite3_step", statement);
    const result = {
      integer: Number(await call("_sqlite3_column_int64", statement, 0)),
      text: string(Number(await call("_sqlite3_column_text", statement, 0))),
    };
    await call("_sqlite3_finalize", statement);
    return result;
  };
  return {
    ...mem,
    call,
    sync,
    word,
    open,
    exec,
    prepare,
    scalar,
    callbacks,
    functions,
    warnings,
    freed,
    disk,
    databases,
    remove: inodes.remove,
    rename: inodes.rename,
  };
}
