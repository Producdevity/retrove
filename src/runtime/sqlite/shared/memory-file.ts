import { SqliteCode, type SqliteEngine } from "../engine";

/** Offsets into sqlite3_vfs and sqlite3_io_methods on a 32-bit machine. */
export const Vfs = {
  FileSize: 4,
  Name: 16,
  Open: 24,
  Delete: 28,
  Access: 32,
  Sleep: 60,
  Size: 88,
} as const;
export const Method = {
  Version: 0,
  Close: 4,
  Read: 8,
  Write: 12,
  Truncate: 16,
  Size: 24,
  Lock: 28,
  Unlock: 32,
  CheckReserved: 36,
  Control: 40,
  MapIndex: 52,
  LockIndex: 56,
  IndexBarrier: 60,
  UnmapIndex: 64,
  Bytes: 76,
} as const;
/** SQLITE_OPEN_* flags beyond those apps pass. */
export const FileKind = { Main: 0x100, MainJournal: 0x800, Log: 0x8_0000 } as const;
const OPEN_MAIN = 0x106;
const SIZE_LIMIT = 36;
/** What SQLite allows a database in memory by default. */
const LARGEST = 1_073_741_824n;
const INT64_BYTES = 8;
const PART_BYTES = 1_048_576;

/** SQLite's own store of files in memory, which every file with the same name shares. */
export class MemoryFiles {
  readonly vfs: number;
  constructor(readonly engine: SqliteEngine) {
    const name = engine.copyString(new TextEncoder().encode("memdb"));
    this.vfs = engine.number("sqlite3_vfs_find", name);
    engine.free(name);
    if (!this.vfs) throw new Error("SQLite lacks its memdb file system.");
  }
  open(name: number, file: number, flags: number, output: number): number {
    return this.engine.call(
      this.engine.word(this.vfs + Vfs.Open),
      this.vfs,
      name,
      file,
      flags,
      output,
    );
  }
}
/** The bytes of a database, kept in SQLite's memory for as long as this is open. */
export class MemoryFile {
  readonly #file: number;
  constructor(
    private readonly files: MemoryFiles,
    name: number,
  ) {
    const { engine, vfs } = files;
    this.#file = engine.allocate(engine.word(vfs + Vfs.FileSize));
    const code = files.open(name, this.#file, OPEN_MAIN, 0);
    if (code !== SqliteCode.Ok) throw new Error(`SQLite has no memory for a file (code ${code})`);
  }
  #call(method: number, ...args: (number | bigint)[]): void {
    const { engine } = this.files,
      code = engine.call(engine.word(engine.word(this.#file) + method), this.#file, ...args);
    if (code !== SqliteCode.Ok) throw new Error(`SQLite could not use its memory (code ${code})`);
  }
  #limit(size: bigint): void {
    const { engine } = this.files;
    engine.withBytes(new Uint8Array(BigInt64Array.of(size).buffer), (slot) =>
      this.#call(Method.Control, SIZE_LIMIT, slot),
    );
  }
  get size(): number {
    const { engine } = this.files;
    return engine.withBytes(new Uint8Array(INT64_BYTES), (slot) => {
      this.#call(Method.Size, slot);
      return engine.word(slot);
    });
  }
  read(): Uint8Array {
    const { engine } = this.files,
      bytes = new Uint8Array(this.size),
      part = engine.allocate(Math.min(bytes.length, PART_BYTES));
    try {
      for (let at = 0; at < bytes.length; at += PART_BYTES) {
        const count = Math.min(PART_BYTES, bytes.length - at);
        this.#call(Method.Read, part, count, BigInt(at));
        bytes.set(engine.view(part, count), at);
      }
      return bytes;
    } finally {
      engine.free(part);
    }
  }
  replace(bytes: Uint8Array): void {
    const { engine } = this.files,
      part = engine.allocate(Math.min(bytes.length, PART_BYTES));
    const write = (from: number, to: number): void => {
      engine.write(part, bytes.subarray(from, to));
      this.#call(Method.Write, part, to - from, BigInt(from));
    };
    try {
      this.#call(Method.Truncate, BigInt(0));
      // The first write makes room for all, which without a limit would be twice as much.
      this.#limit(BigInt(bytes.length));
      if (bytes.length) write(bytes.length - 1, bytes.length);
      for (let at = 0; at < bytes.length; at += PART_BYTES)
        write(at, Math.min(at + PART_BYTES, bytes.length));
    } finally {
      this.#limit(LARGEST);
      engine.free(part);
    }
  }
  close(): void {
    this.#call(Method.Close);
    this.files.engine.free(this.#file);
  }
}
