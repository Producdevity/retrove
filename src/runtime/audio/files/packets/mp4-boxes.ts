import { bytesView, fourText } from "../audio-file-format";
import type { ReadBytes } from "../audio-file-packets";
import { AudioFileError, AudioFileStatus } from "../types";

const HEADER_BYTES = 8;
const WIDE_HEADER_BYTES = 16;
const WORD_BYTES = 4;
const HALF_BYTES = 2;
/** Sizes that mean "in the next eight bytes" and "to the end". */
const WIDE_SIZE = 1;
const OPEN_SIZE = 0;
/** The header alone; the samples lie outside it. */
const MAX_MOVIE_BYTES = 0x4000000;
const MAX_BOXES = 4096;

export interface Box {
  readonly name: string;
  /** What follows the box's own header. */
  readonly body: Uint8Array;
}
interface BoxHeader {
  readonly name: string;
  readonly headerBytes: number;
  readonly size: number;
}

function boxHeader(bytes: Uint8Array, at: number, room: number): BoxHeader | undefined {
  if (at + HEADER_BYTES > bytes.length) return undefined;
  const view = bytesView(bytes),
    short = view.getUint32(at),
    wide = short === WIDE_SIZE && at + WIDE_HEADER_BYTES <= bytes.length,
    headerBytes = wide ? WIDE_HEADER_BYTES : HEADER_BYTES;
  const size = wide
    ? Number(view.getBigUint64(at + HEADER_BYTES))
    : short === OPEN_SIZE
      ? room
      : short;
  if (size < headerBytes || size > room) return undefined;
  return { name: fourText(bytes, at + WORD_BYTES), headerBytes, size };
}

/** The boxes inside `bytes`, up to the first one that does not fit. */
export function boxesIn(bytes: Uint8Array): Box[] {
  const boxes: Box[] = [];
  for (let at = 0; at < bytes.length;) {
    const header = boxHeader(bytes, at, bytes.length - at);
    if (!header) break;
    boxes.push({
      name: header.name,
      body: bytes.subarray(at + header.headerBytes, at + header.size),
    });
    at += header.size;
  }
  return boxes;
}

/** The body of the box that a path of names leads to. */
export function boxAt(bytes: Uint8Array, ...path: readonly string[]): Uint8Array | undefined {
  let body: Uint8Array | undefined = bytes;
  for (const name of path) body = body && boxesIn(body).find((box) => box.name === name)?.body;
  return body;
}

/**
 * The movie box of a file, which may lie before or after the samples. In a stream, which has an
 * infinite `size`, it has to come first.
 */
export async function movieBox(read: ReadBytes, size: number): Promise<Uint8Array> {
  for (let at = 0, boxes = 0; at < size && boxes < MAX_BOXES; boxes++) {
    const head = await read(at, Math.min(WIDE_HEADER_BYTES, size - at)),
      header = boxHeader(head, 0, size - at);
    if (!header) break;
    if (header.name === "mdat" && size === Infinity)
      throw new AudioFileError(AudioFileStatus.NotOptimized);
    if (header.name === "moov" && header.size <= MAX_MOVIE_BYTES)
      return read(at + header.headerBytes, header.size - header.headerBytes);
    at += header.size;
  }
  throw new AudioFileError(AudioFileStatus.Invalid);
}

/** A version and flags, then big-endian fields; reads past the end fail as a damaged file does. */
export class BoxFields {
  readonly #view: DataView;
  constructor(body: Uint8Array | undefined) {
    this.#view = bytesView(body ?? new Uint8Array());
  }
  #check(at: number, bytes: number): void {
    if (at + bytes > this.#view.byteLength) throw new AudioFileError(AudioFileStatus.Invalid);
  }
  get version(): number {
    this.#check(0, 1);
    return this.#view.getUint8(0);
  }
  word(at: number): number {
    this.#check(at, WORD_BYTES);
    return this.#view.getUint32(at);
  }
  half(at: number): number {
    this.#check(at, HALF_BYTES);
    return this.#view.getUint16(at);
  }
  wide(at: number): number {
    this.#check(at, HEADER_BYTES);
    return Number(this.#view.getBigInt64(at));
  }
  /** The number of `stride`-byte entries that `count` at `at` promises, if they are there. */
  entries(at: number, start: number, stride: number): number {
    const count = this.word(at);
    this.#check(start, count * stride);
    return count;
  }
}
