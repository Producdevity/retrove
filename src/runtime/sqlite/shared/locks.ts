import { SqliteCode } from "../engine";

/** The locks a connection takes on a database file: https://www.sqlite.org/lockingv3.html */
export const LockLevel = { None: 0, Shared: 1, Reserved: 2, Pending: 3, Exclusive: 4 } as const;

export interface LockHolder {
  level: number;
}
/** Who holds which lock on one file. */
export class FileLocks {
  #shared = 0;
  #reserved: LockHolder | undefined;
  /** The writer that waits for the readers to leave, and lets no new ones in. */
  #pending: LockHolder | undefined;
  /** `released` hears of every lock given up. */
  constructor(private readonly released: () => void) {}
  get reserved(): boolean {
    return this.#reserved !== undefined;
  }
  get exclusive(): boolean {
    return this.#pending?.level === LockLevel.Exclusive;
  }
  /** Whether nobody, or nobody but `holder`, uses the file. */
  free(holder?: LockHolder): boolean {
    return this.#shared === (holder?.level ? 1 : 0);
  }
  take(holder: LockHolder, level: number): number {
    if (holder.level >= level) return SqliteCode.Ok;
    if (level === LockLevel.Shared) {
      if (this.#pending) return SqliteCode.Busy;
      this.#shared++;
      holder.level = level;
      return SqliteCode.Ok;
    }
    if (this.#reserved && this.#reserved !== holder) return SqliteCode.Busy;
    this.#reserved = holder;
    holder.level = LockLevel.Reserved;
    if (level === LockLevel.Reserved) return SqliteCode.Ok;
    this.#pending = holder;
    holder.level = this.free(holder) ? LockLevel.Exclusive : LockLevel.Pending;
    return holder.level === LockLevel.Exclusive ? SqliteCode.Ok : SqliteCode.Busy;
  }
  /** Goes down to a shared lock or to none. */
  giveUp(holder: LockHolder, level: number): void {
    if (holder.level <= level) return;
    if (this.#reserved === holder) this.#reserved = undefined;
    if (this.#pending === holder) this.#pending = undefined;
    if (level === LockLevel.None) this.#shared--;
    holder.level = level;
    this.released();
  }
}
