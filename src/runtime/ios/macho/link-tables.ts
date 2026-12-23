import { exportAddress } from "./exports";
import { requireFormat, requireRange, sub, type FileParts } from "./format";
import type { Binding } from "./fixups";
import type { MachOImage } from "./image";
import { findSlice, MAX_FAT_BYTES } from "./slice";
import {
  baseOf,
  exportTrie,
  HEADER_BYTES,
  linkRanges,
  readBindings,
  readHeader,
  readTables,
} from "./tables";

const NOTHING = new Uint8Array();

/** Reads a file from start to end and keeps only the parts it is asked for. */
class ForwardReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  /** What was read of the stream and not passed yet. */
  #chunks: Uint8Array[] = [];
  #bytes = 0;
  constructor(stream: ReadableStream<Uint8Array>) {
    this.#reader = stream.getReader();
  }
  async #more(): Promise<boolean> {
    const { done, value } = await this.#reader.read();
    if (done) return false;
    this.#chunks.push(value);
    this.#bytes += value.length;
    return true;
  }
  /** The next `size` bytes, fewer at the end of the file; they stay next. */
  async peek(size: number): Promise<Uint8Array> {
    while (this.#bytes < size && (await this.#more()));
    const bytes = new Uint8Array(Math.min(size, this.#bytes));
    let at = 0;
    for (const chunk of this.#chunks) {
      if (at >= bytes.length) break;
      bytes.set(chunk.subarray(0, bytes.length - at), at);
      at += chunk.length;
    }
    return bytes;
  }
  async skip(size: number): Promise<void> {
    for (let left = size; left > 0;) {
      const chunk = this.#chunks[0];
      if (!chunk) {
        requireFormat(await this.#more(), "truncated executable");
        continue;
      }
      const passed = Math.min(left, chunk.length);
      left -= passed;
      this.#bytes -= passed;
      if (passed < chunk.length) this.#chunks[0] = chunk.subarray(passed);
      else this.#chunks.shift();
    }
  }
  /** Passes the rest, whose checksum the archive compares at its end. */
  async finish(): Promise<void> {
    do this.#chunks = [];
    while (await this.#more());
  }
  async close(): Promise<void> {
    await this.#reader.cancel();
  }
}

export interface LinkTables extends Pick<MachOImage, "findExport"> {
  readonly imports: readonly Pick<Binding, "name" | "library">[];
}

/**
 * The imports and exports of an executable of `length` bytes. An executable can have hundreds of
 * megabytes, of which this keeps the load commands and the tables at the end.
 */
export async function readLinkTables(
  stream: ReadableStream<Uint8Array>,
  length: number,
): Promise<LinkTables> {
  const reader = new ForwardReader(stream);
  try {
    const slice = findSlice(await reader.peek(MAX_FAT_BYTES), length);
    await reader.skip(slice.offset);
    const { commandBytes } = readHeader(await reader.peek(HEADER_BYTES));
    const file = { length: slice.size };
    requireRange(file, HEADER_BYTES, commandBytes, "load commands");
    const head = await reader.peek(HEADER_BYTES + commandBytes);
    const { image, flags, state } = readTables(file, head, NOTHING);
    const parts = await keptParts(reader, file.length, linkRanges(state));
    const base = baseOf(image.segments)?.address ?? 0,
      exported = exportTrie(parts, state);
    // Relocations add to what the image has in their place, which nobody asks for here.
    const segments = image.segments.map((segment) => ({ ...segment, fileSize: 0 }));
    readBindings(parts, { ...image, segments }, state, flags, false);
    await reader.finish();
    return { imports: image.imports, findExport: (name) => exportAddress(exported, base, name) };
  } finally {
    await reader.close();
  }
}

/** Reads on to the first of the ranges and keeps the file from there to the end of the last. */
async function keptParts(
  reader: ForwardReader,
  length: number,
  ranges: readonly (readonly [at: number, size: number])[],
): Promise<FileParts> {
  for (const [at, size] of ranges) requireRange({ length }, at, size, "link table");
  const start = Math.min(length, ...ranges.map(([at]) => at)),
    end = Math.max(start, ...ranges.map(([at, size]) => at + size));
  await reader.skip(start);
  const bytes = await reader.peek(end - start);
  return {
    length,
    read: (at, size, what) => (size ? sub(bytes, at - start, size, what) : NOTHING),
  };
}
