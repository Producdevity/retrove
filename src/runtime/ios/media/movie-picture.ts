import {
  IDENTITY_TRANSFORM,
  parseHeader,
  parseTransform,
  type TrackTransform,
} from "../avfoundation/track-probe";

export interface Size {
  readonly width: number;
  readonly height: number;
}
/** The picture of a movie file, as its headers describe it. */
export interface MoviePicture {
  /** The size at which the movie is shown, with its rotation. */
  readonly size: Size;
  /**
   * The part of each frame that belongs to the picture, before the rotation. Not known for pixels
   * that are not square: browsers stretch such frames, each in its own way.
   */
  readonly frame: Size | undefined;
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
/** Offsets in a sample description, for its first entry. */
const Description = { Entry: 8, Width: 40, Height: 42, Extensions: 94 } as const;
/** Where the matrix of a movie header is, by the version of the header. */
const MovieMatrix = { Short: 36, Wide: 48 } as const;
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

/** The size of the frames in a sample description, unless their pixels are stretched. */
async function describedFrame(
  reader: HeaderReader,
  { start, end }: Box,
): Promise<{ readonly frame: Size; readonly square: boolean }> {
  const entry = await reader.read(start, Description.Extensions),
    frame = {
      width: entry.getUint16(Description.Width),
      height: entry.getUint16(Description.Height),
    },
    entryEnd = Math.min(end, start + Description.Entry + entry.getUint32(Description.Entry)),
    extensions = { start: start + Description.Extensions, end: entryEnd },
    [aspect] = await children(reader, extensions, "pasp");
  if (!aspect) return { frame, square: true };
  const spacing = await reader.read(aspect.start, HEADER_BYTES);
  return { frame, square: spacing.getUint32(0) === spacing.getUint32(TYPE_OFFSET) };
}

/** The transform of a movie applied after that of its track. */
const combine = (track: TrackTransform, movie: TrackTransform): TrackTransform => ({
  a: track.a * movie.a + track.b * movie.c,
  b: track.a * movie.b + track.b * movie.d,
  c: track.c * movie.a + track.d * movie.c,
  d: track.c * movie.b + track.d * movie.d,
  tx: track.tx * movie.a + track.ty * movie.c + movie.tx,
  ty: track.tx * movie.b + track.ty * movie.d + movie.ty,
});

async function movieTransform(reader: HeaderReader, movie: Box): Promise<TrackTransform> {
  const header = await descend(reader, movie, "mvhd");
  if (!header) return IDENTITY_TRANSFORM;
  const view = await reader.read(header.start, header.end - header.start);
  return parseTransform(view, view.getUint8(0) === 1 ? MovieMatrix.Wide : MovieMatrix.Short);
}

async function trackPicture(
  reader: HeaderReader,
  track: Box,
  movie: TrackTransform,
): Promise<{ readonly picture: MoviePicture; readonly enabled: boolean } | undefined> {
  const media = await descend(reader, track, "mdia"),
    handler = media && (await descend(reader, media, "hdlr"));
  if (!handler) return undefined;
  const kind = await reader.read(handler.start, HANDLER_OFFSET + TYPE_OFFSET);
  if (typeAt(kind, HANDLER_OFFSET) !== VIDEO_HANDLER) return undefined;
  const header = await descend(reader, track, "tkhd"),
    description = await descend(reader, media, "minf", "stbl", "stsd");
  if (!header || !description) return undefined;
  const { frame, square } = await describedFrame(reader, description),
    length = Math.min(TRACK_HEADER_BYTES, header.end - header.start),
    shown = parseHeader(await reader.read(header.start, length), { start: 0, end: length }),
    transform = combine(shown.transform, movie),
    size = { width: shown.width || frame.width, height: shown.height || frame.height },
    unscaled = Math.abs(size.width - frame.width) < 1 && Math.abs(size.height - frame.height) < 1;
  const picture = {
    size: transform.a ? size : { width: size.height, height: size.width },
    frame: square && unscaled ? frame : undefined,
    transform,
  };
  return { picture, enabled: shown.enabled };
}

/**
 * Reads the headers of the video track that is shown: the first enabled one, or else the first.
 * Nothing for a file that is not such a movie.
 */
export async function readPicture(file: Blob): Promise<MoviePicture | undefined> {
  try {
    const reader = new HeaderReader(file),
      [movie] = await children(reader, { start: 0, end: reader.size }, "moov");
    if (!movie) return undefined;
    const transform = await movieTransform(reader, movie);
    let first: MoviePicture | undefined,
      tracks = movie.start;
    for (;;) {
      const [track] = await children(reader, { start: tracks, end: movie.end }, "trak"),
        video = track && (await trackPicture(reader, track, transform));
      if (!track) return first;
      if (video?.enabled) return video.picture;
      first ??= video?.picture;
      tracks = track.end;
    }
  } catch {
    return undefined;
  }
}
