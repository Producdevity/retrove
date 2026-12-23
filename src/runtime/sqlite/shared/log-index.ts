import { SqliteCode, type SqliteEngine } from "../engine";

/** What xShmLock is asked for. */
const Request = { Unlock: 1, Shared: 4, Exclusive: 8 } as const;
const SLOTS = 8;
/** The slot a connection locks to write. */
const WRITER = 0;
/** Stands for the runtime itself among the connections. */
const RUNTIME = -1;
/** Where the index of a write-ahead log counts its commits. */
const CHANGES_OFFSET = 8;

interface Slot {
  readonly sharers: Set<number>;
  owner: number | undefined;
}
/** The index of a write-ahead log, which connections share in memory, and its locks. */
export class LogIndex {
  readonly #regions: number[] = [];
  readonly #slots = Array.from({ length: SLOTS }, (): Slot => ({
    sharers: new Set(),
    owner: undefined,
  }));
  readonly #users = new Set<number>();
  #changes: number | undefined;
  constructor(
    private readonly engine: SqliteEngine,
    private readonly released: () => void,
  ) {}
  /** Whether the log grew since this was last asked; a connection may keep that to itself. */
  changed(): boolean {
    const [first] = this.#regions,
      before = this.#changes;
    this.#changes = first && this.engine.word(first + CHANGES_OFFSET);
    return this.#changes === undefined || this.#changes !== before;
  }
  get writing(): boolean {
    return this.#slots[WRITER]?.owner !== undefined;
  }
  holdWriters(): () => void {
    this.lock(RUNTIME, WRITER, 1, Request.Exclusive);
    return () => void this.lock(RUNTIME, WRITER, 1, Request.Exclusive | Request.Unlock);
  }
  /** The address of a region, or 0 when there is none yet and none is to be made. */
  region(user: number, index: number, size: number, extend: boolean): number {
    this.#users.add(user);
    while (extend && this.#regions.length <= index) {
      const region = this.engine.allocate(size);
      this.engine.write(region, new Uint8Array(size));
      this.#regions.push(region);
    }
    return this.#regions[index] ?? 0;
  }
  lock(user: number, first: number, count: number, request: number): number {
    const slots = this.#slots.slice(first, first + count);
    if (request & Request.Unlock) {
      for (const slot of slots) {
        if (request & Request.Shared) slot.sharers.delete(user);
        else if (slot.owner === user) slot.owner = undefined;
      }
      this.released();
      return SqliteCode.Ok;
    }
    const exclusive = (request & Request.Exclusive) !== 0;
    const taken = slots.some(
      ({ owner, sharers }) =>
        (owner !== undefined && owner !== user) ||
        (exclusive && sharers.size > (sharers.has(user) ? 1 : 0)),
    );
    if (taken) return SqliteCode.Busy;
    for (const slot of slots)
      if (exclusive) slot.owner = user;
      else slot.sharers.add(user);
    return SqliteCode.Ok;
  }
  /** Forgets a connection; the index goes with the last one. */
  leave(user: number): void {
    if (!this.#users.delete(user)) return;
    for (const slot of this.#slots) {
      slot.sharers.delete(user);
      if (slot.owner === user) slot.owner = undefined;
    }
    this.released();
    if (this.#users.size) return;
    for (const region of this.#regions.splice(0)) this.engine.free(region);
    this.#changes = undefined;
  }
}
