import type { SqliteEngine } from "../engine";
import type { DatabaseStorage } from "../guest-files";
import type { SharedDatabase } from "./shared-database";

/** Stores what connections commit: once for each change, whichever connection made it. */
export class Saves {
  /** Committed since they were last copied. */
  readonly #changed = new Set<SharedDatabase>();
  /** Those whose last write failed, which go along with the next one. */
  readonly #failed = new Set<SharedDatabase>();
  /** The copies the next write takes along. */
  readonly #copies = new Map<SharedDatabase, Uint8Array>();
  #writing: readonly SharedDatabase[] = [];
  #next: Promise<void> | undefined;
  /** The write under way, which a failure ends as well. */
  #current: Promise<void> | undefined;
  #image: ((database: SharedDatabase) => Uint8Array) | undefined;
  constructor(
    private readonly storage: Pick<DatabaseStorage, "replace">,
    private readonly done: (database: SharedDatabase) => void,
  ) {}
  start(engine: SqliteEngine, vfs: number): void {
    this.#image = (database) => database.image(engine, vfs);
  }
  /** Whether the stored file is behind. */
  has(database: SharedDatabase): boolean {
    return (
      this.#changed.has(database) ||
      this.#failed.has(database) ||
      this.#copies.has(database) ||
      this.#writing.includes(database)
    );
  }
  changed(database: SharedDatabase): void {
    if (database.saves) this.#changed.add(database);
  }
  /** Drops what a failed write left behind when the stored file is right after all. */
  forget(database: SharedDatabase): void {
    for (const set of [this.#changed, this.#failed, this.#copies]) set.delete(database);
  }
  /**
   * Copies what was committed and stores it; undefined when nothing was. This must come before
   * other connections go on, which may be in the middle of a change when they stop.
   */
  store(): Promise<void> | undefined {
    if (!this.#changed.size) return undefined;
    const behind = new Set([...this.#failed, ...this.#changed]);
    for (const database of behind) {
      const image = database.saves ? this.#image?.(database) : undefined;
      if (image) this.#copies.set(database, image);
    }
    this.#changed.clear();
    this.#failed.clear();
    return (this.#next ??= this.#write(this.#current));
  }
  /** Tries again what could not be written before; that it fails once more is no news. */
  retry(): Promise<void> | undefined {
    for (const database of this.#failed) this.#changed.add(database);
    return this.store()?.catch(() => undefined);
  }
  /** Ends with the writes under way. */
  async settled(): Promise<void> {
    await (this.#next ?? this.#current)?.catch(() => undefined);
  }
  #write(before: Promise<void> | undefined): Promise<void> {
    const written = Promise.resolve(before).then(() => {
      this.#next = undefined;
      const current = this.#replace([...this.#copies]);
      this.#copies.clear();
      return current;
    });
    const ended = written.then(
      () => undefined,
      () => undefined,
    );
    this.#current = ended;
    void ended.then(() => {
      if (this.#current === ended) this.#current = undefined;
    });
    return written;
  }
  async #replace(copies: readonly (readonly [SharedDatabase, Uint8Array])[]): Promise<void> {
    this.#writing = copies.map(([database]) => database);
    try {
      const versions = await this.storage.replace(
        copies.flatMap(([{ origin, leftovers }, bytes]) =>
          typeof origin.file === "number"
            ? [{ file: origin.file, path: origin.path, bytes, without: leftovers }]
            : [],
        ),
      );
      for (const [index, [database]] of copies.entries()) {
        const version = versions[index];
        database.gone = version === undefined;
        database.version = version ?? "";
        database.leftovers = [];
      }
    } catch (error) {
      for (const [database] of copies) this.#failed.add(database);
      throw error;
    } finally {
      this.#writing = [];
      for (const [database] of copies) this.done(database);
    }
  }
}
