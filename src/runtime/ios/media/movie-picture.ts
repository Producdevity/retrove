import { parseHeader, type TrackTransform } from "../avfoundation/track-probe";

export interface Size {
  readonly width: number;
  readonly height: number;
}
/** The picture of a movie file, as its headers describe it. */
export interface MoviePicture {
  /** The size at which the movie is shown, with its rotation. */
  readonly size: Size;
  /** The part of each frame that belongs to the picture, before the rotation. */
  readonly frame: Size;
  readonly transform: TrackTransform;
}
interface Box {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

const HEADER_BYTES = 8;
const WIDE_HEADER_BYTES = 16;
const WIDE_SIZE = 1;
const TO_END_SIZE = 0;
const TYPE_OFFSET = 4;
/** One read serves the headers near each other; the tables of samples between them are skipped. */
const WINDOW_BYTES = 1024;
/** More boxes than any level of a movie has, so a damaged file ends the search. */
const MAX_BOXES = 1000;
const HANDLER_OFFSET = 8;
const VIDEO_HANDLER = "vide";
/** The size in the first video entry of a sample description. */
const Description = { Width: 40, Height: 42, Bytes: 44 } as const;
/** A track header of the longer version, without its box header. */
const TRACK_HEADER_BYTES = 96;

class HeaderReader {
  #start = 0;
  #bytes = new DataView(new ArrayBuffer(0));
  constructor(private readonly file: Blob) {}
  get size(): number {
    return this.file.size;
  }
  async read(start: number, length: number): Promise<DataView> {
    if (start < this.#start || start + length > this.#start + this.#bytes.byteLength) {
      const end = start + Math.max(length, WINDOW_BYTES);
      this.#bytes = new DataView(await this.file.slice(start, end).arrayBuffer());
      this.#start = start;
    }
    const offset = start - this.#start;
    return new DataView(
      this.#bytes.buffer,
      offset,
      Math.min(length, this.#bytes.byteLength - offset),
    );
  }
}

const typeAt = (view: DataView, at: number): string =>
  String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, TYPE_OFFSET));

/** The boxes with the wanted `types` in `parent`; only the headers of the others are read. */
async function children(
  reader: HeaderReader,
  parent: Pick<Box, "start" | "end">,
  ...types: string[]
): Promise<Box[]> {
  const found: Box[] = [];
  let at = parent.start;
  for (let count = 0; count < MAX_BOXES && at + HEADER_BYTES <= parent.end; count++) {
    const view = await reader.read(at, WIDE_HEADER_BYTES);
    let size = view.getUint32(0),
      header = HEADER_BYTES;
    if (size === WIDE_SIZE) {
      size = Number(view.getBigUint64(HEADER_BYTES));
      header = WIDE_HEADER_BYTES;
    } else if (size === TO_END_SIZE) size = parent.end - at;
    if (size < header || at + size > parent.end) break;
    const type = typeAt(view, TYPE_OFFSET);
    if (types.includes(type)) found.push({ type, start: at + header, end: at + size });
    if (found.length === types.length) break;
    at += size;
  }
  return found;
}
async function descend(
  reader: HeaderReader,
  from: Box,
  ...path: string[]
): Promise<Box | undefined> {
  let box: Box | undefined = from;
  for (const type of path) box = box && (await children(reader, box, type))[0];
  return box;
}

async function trackPicture(reader: HeaderReader, track: Box): Promise<MoviePicture | undefined> {
  const media = await descend(reader, track, "mdia"),
    handler = media && (await descend(reader, media, "hdlr"));
  if (!handler) return undefined;
  const kind = await reader.read(handler.start, HANDLER_OFFSET + TYPE_OFFSET);
  if (typeAt(kind, HANDLER_OFFSET) !== VIDEO_HANDLER) return undefined;
  const header = await descend(reader, track, "tkhd"),
    description = await descend(reader, media, "minf", "stbl", "stsd");
  if (!header || !description) return undefined;
  const entry = await reader.read(description.start, Description.Bytes),
    width = entry.getUint16(Description.Width),
    height = entry.getUint16(Description.Height);
  const length = Math.min(TRACK_HEADER_BYTES, header.end - header.start),
    shown = parseHeader(await reader.read(header.start, length), { start: 0, end: length }),
    { transform } = shown,
    size = { width: shown.width || width, height: shown.height || height };
  return {
    size: transform.a ? size : { width: size.height, height: size.width },
    // A track shown larger than its entry has stretched pixels, which the browser stretches too.
    frame: {
      width: Math.max(width, Math.ceil(shown.width)),
      height: Math.max(height, Math.ceil(shown.height)),
    },
    transform,
  };
}

/** Reads the headers of the first video track; nothing for a file that is not such a movie. */
export async function readPicture(file: Blob): Promise<MoviePicture | undefined> {
  try {
    const reader = new HeaderReader(file),
      [movie] = await children(reader, { start: 0, end: reader.size }, "moov");
    if (!movie) return undefined;
    let tracks = movie.start;
    for (;;) {
      const [track] = await children(reader, { start: tracks, end: movie.end }, "trak"),
        picture = track && (await trackPicture(reader, track));
      if (!track || picture) return picture;
      tracks = track.end;
    }
  } catch {
    return undefined;
  }
}
