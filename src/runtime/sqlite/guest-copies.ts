import type { SqliteHost } from "./connections";

/** Guest copies SQLite hands out by value stay valid for this many later copies. */
const LIVE_COPIES = 512;

/** Guest copies of engine-owned strings and blobs; the oldest are freed as new ones arrive. */
export class GuestCopies {
  readonly #live: number[] = [];
  constructor(private readonly host: Pick<SqliteHost, "allocate" | "writeBytes" | "free">) {}
  /** `terminator` zero bytes follow the data. */
  keep(bytes: Uint8Array, terminator = 1): number {
    const pointer = this.host.allocate(bytes.length + terminator);
    this.host.writeBytes(pointer, bytes);
    this.host.writeBytes(pointer + bytes.length, new Uint8Array(terminator));
    this.#live.push(pointer);
    if (this.#live.length > LIVE_COPIES) {
      const oldest = this.#live.shift();
      if (oldest) this.host.free(oldest);
    }
    return pointer;
  }
}
