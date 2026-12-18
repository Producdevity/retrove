export interface TrackInfo {
  readonly id: number;
  /** The QuickTime handler type: "vide", "soun" and so on. */
  readonly mediaType: string;
  readonly enabled: boolean;
  readonly width: number;
  readonly height: number;
  readonly timescale: number;
  /** Seconds of media; 0 when the container does not say. */
  readonly duration: number;
  /** Frames per second of a video track, from its sample table. */
  readonly frameRate: number;
}

const HEADER_BYTES = 8;
const WIDE_HEADER_BYTES = 16;
const WIDE_SIZE = 1;
const TO_END_SIZE = 0;
const MAX_MOVIE_BYTES = 0x4000000;
const FIXED_POINT_ONE = 0x10000;
const TKHD_ENABLED = 1;
const WIDE_RADIX = 0x100000000;
const WORD_BYTES = 4;
const ENTRY_BYTES = 8;
/** Field offsets from the start of a box body, by box version. */
const TKHD = [
  { id: 12, width: 76, height: 80 },
  { id: 20, width: 88, height: 92 },
] as const;
const MDHD_TIMESCALE = { short: 12, wide: 20 } as const;
const TYPE_LENGTH = 4;
const Offset = { HdlrType: 8, SttsCount: 4, SttsEntries: 8, FlagsMask: 0xffffff } as const;

interface Box {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

const text = (view: DataView, at: number): string =>
  String.fromCharCode(
    ...Array.from({ length: TYPE_LENGTH }, (_, index) => view.getUint8(at + index)),
  );

function boxes(view: DataView, start: number, end: number): Box[] {
  const found: Box[] = [];
  for (let at = start; at + HEADER_BYTES <= end;) {
    let size = view.getUint32(at);
    let header = HEADER_BYTES;
    if (size === WIDE_SIZE && at + WIDE_HEADER_BYTES <= end) {
      size = Number(view.getBigUint64(at + HEADER_BYTES));
      header = WIDE_HEADER_BYTES;
    } else if (size === TO_END_SIZE) size = end - at;
    if (size < header || at + size > end) break;
    found.push({ type: text(view, at + WORD_BYTES), start: at + header, end: at + size });
    at += size;
  }
  return found;
}

const child = (view: DataView, parent: Box, type: string): Box | undefined =>
  boxes(view, parent.start, parent.end).find((box) => box.type === type);

function wide(view: DataView, at: number): number {
  return view.getUint32(at) * WIDE_RADIX + view.getUint32(at + WORD_BYTES);
}

function parseHeader(
  view: DataView,
  box: Box,
): Pick<TrackInfo, "id" | "enabled" | "width" | "height"> {
  const layout = TKHD[view.getUint8(box.start) === 1 ? 1 : 0];
  const flags = view.getUint32(box.start) & Offset.FlagsMask;
  return {
    id: view.getUint32(box.start + layout.id),
    enabled: (flags & TKHD_ENABLED) !== 0,
    width: view.getUint32(box.start + layout.width) / FIXED_POINT_ONE,
    height: view.getUint32(box.start + layout.height) / FIXED_POINT_ONE,
  };
}

function frameRate(view: DataView, media: Box, seconds: number): number {
  const minf = child(view, media, "minf");
  const stbl = minf && child(view, minf, "stbl");
  const stts = stbl && child(view, stbl, "stts");
  if (!stts || seconds <= 0) return 0;
  const entries = view.getUint32(stts.start + Offset.SttsCount);
  let samples = 0;
  for (let index = 0; index < entries; index++) {
    const at = stts.start + Offset.SttsEntries + index * ENTRY_BYTES;
    if (at + ENTRY_BYTES > stts.end) break;
    samples += view.getUint32(at);
  }
  return samples / seconds;
}

function parseTrack(view: DataView, trak: Box): TrackInfo | undefined {
  const tkhd = child(view, trak, "tkhd");
  const mdia = child(view, trak, "mdia");
  const mdhd = mdia && child(view, mdia, "mdhd");
  const hdlr = mdia && child(view, mdia, "hdlr");
  if (!tkhd || !mdia || !mdhd || !hdlr) return undefined;
  const version = view.getUint8(mdhd.start);
  const at = mdhd.start + MDHD_TIMESCALE[version === 1 ? "wide" : "short"];
  const timescale = view.getUint32(at);
  const units = version === 1 ? wide(view, at + WORD_BYTES) : view.getUint32(at + WORD_BYTES);
  const duration = timescale ? units / timescale : 0;
  const mediaType = text(view, hdlr.start + Offset.HdlrType);
  return {
    ...parseHeader(view, tkhd),
    mediaType,
    timescale,
    duration,
    frameRate: mediaType === "vide" ? frameRate(view, mdia, duration) : 0,
  };
}

/** The tracks a QuickTime or MP4 movie box lists, in file order. */
export function parseMovieTracks(movie: ArrayBuffer): TrackInfo[] {
  const view = new DataView(movie);
  const moov = boxes(view, 0, view.byteLength).find((box) => box.type === "moov");
  if (!moov) return [];
  return boxes(view, moov.start, moov.end)
    .filter((box) => box.type === "trak")
    .flatMap((trak) => parseTrack(view, trak) ?? []);
}

/** Reads the movie box out of a QuickTime or MP4 file without loading its media data. */
export async function probeTracks(file: Blob): Promise<TrackInfo[]> {
  for (let at = 0; at + HEADER_BYTES <= file.size;) {
    const header = new DataView(await file.slice(at, at + WIDE_HEADER_BYTES).arrayBuffer());
    if (header.byteLength < HEADER_BYTES) break;
    let size = header.getUint32(0);
    if (size === WIDE_SIZE && header.byteLength >= WIDE_HEADER_BYTES)
      size = Number(header.getBigUint64(HEADER_BYTES));
    else if (size === TO_END_SIZE) size = file.size - at;
    if (size < HEADER_BYTES) break;
    if (text(header, WORD_BYTES) === "moov") {
      if (size > MAX_MOVIE_BYTES) return [];
      return parseMovieTracks(await file.slice(at, at + size).arrayBuffer());
    }
    at += size;
  }
  return [];
}
