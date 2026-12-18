import type { GuestMemory } from "../../../memory/guest-memory";

/** Where an NSOutputStream that does not write to a file puts its bytes. */
export interface Sink {
  readonly full: boolean;
  /** False when the bytes do not fit. */
  write(bytes: Uint8Array): boolean;
  /** Everything written so far, or undefined for a sink that holds none. */
  contents(): Uint8Array | undefined;
}

/** +outputStreamToMemory: grows without limit and answers NSStreamDataWrittenToMemoryStreamKey. */
export class MemorySink implements Sink {
  readonly full = false;
  #bytes = new Uint8Array(0);
  write(bytes: Uint8Array): boolean {
    const grown = new Uint8Array(this.#bytes.length + bytes.length);
    grown.set(this.#bytes);
    grown.set(bytes, this.#bytes.length);
    this.#bytes = grown;
    return true;
  }
  contents(): Uint8Array {
    return this.#bytes.slice();
  }
}

/** +outputStreamToBuffer:capacity: writes into the app's own buffer and refuses what exceeds it. */
export class BufferSink implements Sink {
  #used = 0;
  constructor(
    private readonly memory: GuestMemory,
    private readonly address: number,
    private readonly capacity: number,
  ) {}
  get full(): boolean {
    return this.#used >= this.capacity;
  }
  write(bytes: Uint8Array): boolean {
    if (bytes.length > this.capacity - this.#used) return false;
    this.memory.write(this.address + this.#used, bytes);
    this.#used += bytes.length;
    return true;
  }
  contents(): undefined {
    return undefined;
  }
}
