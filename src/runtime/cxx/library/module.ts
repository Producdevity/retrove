/** One relocatable guest library: its ARM image and the tables that place it in memory. */
export interface LibraryModule {
  readonly bytes: Uint8Array;
  /** Bytes in memory, which zero-filled data takes past the image's end. */
  readonly size: number;
  /** Code and constants end and writable data starts at this page boundary. */
  readonly dataStart: number;
  readonly initializers: readonly number[];
  /** Offsets of words holding image offsets. */
  readonly rebases: readonly number[];
  /** Offsets of the words that hold an addend to each imported symbol's address. */
  readonly imports: ReadonlyMap<string, readonly number[]>;
  readonly exports: ReadonlyMap<string, number>;
}
export interface PackedLibrary {
  readonly image: string;
  readonly tables: string;
}

async function gunzip(base64: string): Promise<Uint8Array> {
  const packed = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function isOffsets(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((entry) => Number.isSafeInteger(entry));
}

/** Checks the generated tables once, so the loader can rely on their types. */
class Tables {
  readonly #values: Readonly<Record<string, unknown>>;
  constructor(json: string) {
    this.#values = Tables.#record(JSON.parse(json));
  }
  static #record(value: unknown): Readonly<Record<string, unknown>> {
    if (typeof value !== "object" || value === null) throw new Error("Invalid guest library table");
    return Object.fromEntries(Object.entries(value));
  }
  number(name: string): number {
    const value = this.#values[name];
    if (typeof value !== "number") throw new Error(`Invalid guest library ${name}`);
    return value;
  }
  offsets(name: string): number[] {
    const value = this.#values[name];
    if (!isOffsets(value)) throw new Error(`Invalid guest library ${name}`);
    return value;
  }
  map<Value>(name: string, check: (value: unknown) => value is Value): Map<string, Value> {
    const map = new Map<string, Value>();
    for (const [symbol, value] of Object.entries(Tables.#record(this.#values[name]))) {
      if (!check(value)) throw new Error(`Invalid guest library ${name}`);
      map.set(symbol, value);
    }
    return map;
  }
}

export async function unpackLibrary(packed: PackedLibrary): Promise<LibraryModule> {
  const [bytes, json] = await Promise.all([gunzip(packed.image), gunzip(packed.tables)]);
  const tables = new Tables(new TextDecoder().decode(json));
  let at = 0;
  return {
    bytes,
    size: tables.number("size"),
    dataStart: tables.number("dataStart"),
    initializers: tables.offsets("initializers"),
    // Each entry is the distance from the previous one, which compresses far better.
    rebases: tables.offsets("rebases").map((distance) => (at += distance)),
    imports: tables.map("imports", isOffsets),
    exports: tables.map("exports", (value) => typeof value === "number"),
  };
}
