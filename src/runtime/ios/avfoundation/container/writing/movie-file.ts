import type { TrackTransform } from "../../track-probe";
import { IDENTITY_TRANSFORM } from "../../track-probe";
import type { MovieEdit } from "../movie";
import { quickTimeEntry } from "./aac-track";
import { box, fixed, fullBox, halves, joinBytes, matrix, text, words } from "./boxes";
import { sampleTables } from "./sample-tables";
import type { Chunk, SampleRun } from "./sample-tables";

/** How long the samples of one track stay together before those of another follow. */
const CHUNK_SECONDS = 0.5;
const TrackFlag = { Enabled: 1, InMovie: 2 } as const;
const SELF_CONTAINED = 1;
const VIDEO_FLAGS = 1;
const FULL_VOLUME = 0x100;
const EMPTY_EDIT = -1;
const LETTERS_AT = 0x60;
const LETTER_BITS = 5;
const UNDETERMINED = "und";
const LANGUAGE = /^[a-z]{3}$/;
const HEADER_BYTES = 8;
const RESERVED_WORDS = 6;
const HANDLER_WORDS = 3;
const zeros = (count: number): Uint8Array => words(...Array.from({ length: count }, () => 0));

/** The first box of a file, which says what kind it is. */
const Brands = {
  movie: ["qt  ", 0, "qt  "],
  mpeg4: ["mp42", 1, "isommp41mp42"],
  audio: ["M4A ", 0, "M4A mp42isom"],
  phone: ["3gp4", 0, "isom3gp4"],
} as const;
export type MovieKind = keyof typeof Brands;

export interface TrackShape {
  readonly handler: "vide" | "soun";
  /** Ticks of the media clock in a second. */
  readonly timescale: number;
  readonly width?: number;
  readonly height?: number;
  readonly transform?: TrackTransform;
  readonly volume?: number;
  readonly language?: string | undefined;
  /** Whether players use the track without being asked to. */
  readonly enabled?: boolean;
  /** Tracks with the same number stand in for one another; zero for none. */
  readonly group?: number;
}

/** Collects the samples of one track in decoding order. */
export class TrackFile {
  readonly chunks: Chunk[] = [];
  /** Sample descriptions, as whole boxes. */
  readonly descriptions: Uint8Array[] = [];
  edits: readonly MovieEdit[] = [];
  #end = 0;
  constructor(readonly shape: TrackShape) {}

  /** The end of the last sample in ticks of the media clock. */
  get duration(): number {
    return this.#end;
  }
  /** The number of a sample description, which is added unless the track has it. */
  describe(description: Uint8Array): number {
    const known = this.descriptions.findIndex(
      (other) =>
        other.length === description.length &&
        other.every((byte, index) => byte === description[index]),
    );
    return known < 0 ? this.descriptions.push(description) - 1 : known;
  }
  add(run: SampleRun): void {
    const last = this.chunks.at(-1),
      length = run.duration * run.count,
      joins =
        last &&
        last.runs[0]?.description === run.description &&
        last.duration < CHUNK_SECONDS * this.shape.timescale;
    if (joins) {
      last.runs.push(run);
      last.duration += length;
      last.bytes += run.bytes;
    } else this.chunks.push({ runs: [run], start: this.#end, duration: length, bytes: run.bytes });
    this.#end += length;
  }
  /** The length that is shown, in ticks of the movie clock. */
  shown(timescale: number): number {
    if (this.edits.length) return this.edits.reduce((total, { duration }) => total + duration, 0);
    return Math.round((this.#end * timescale) / this.shape.timescale);
  }
}

function languageCode(language = UNDETERMINED): number {
  const letters = LANGUAGE.test(language) ? language : UNDETERMINED;
  return Array.from(letters).reduce(
    (code, letter) => (code << LETTER_BITS) | (letter.charCodeAt(0) - LETTERS_AT),
    0,
  );
}
function editBox(edits: readonly MovieEdit[]): Uint8Array[] {
  if (!edits.length) return [];
  const entries = edits.map(({ start, duration, rate }) =>
    words(duration, start ?? EMPTY_EDIT, fixed(rate)),
  );
  return [box("edts", fullBox("elst", {}, words(edits.length), ...entries))];
}
interface Placement {
  readonly id: number;
  readonly kind: MovieKind;
  /** The movie clock. */
  readonly timescale: number;
  /** Where the chunks are in the file. */
  readonly places: readonly number[];
}
function trackBox(track: TrackFile, { id, kind, timescale, places }: Placement): Uint8Array {
  const { shape, chunks, edits } = track,
    descriptions = kind === "movie" ? track.descriptions.map(quickTimeEntry) : track.descriptions,
    sound = shape.handler === "soun",
    { width = 0, height = 0, transform = IDENTITY_TRANSFORM, volume = 1 } = shape,
    { enabled = true, group = 0 } = shape;
  return box(
    "trak",
    fullBox(
      "tkhd",
      { flags: TrackFlag.InMovie | (enabled ? TrackFlag.Enabled : 0) },
      words(0, 0, id, 0, track.shown(timescale), 0, 0),
      halves(0, group || Number(sound), sound ? Math.round(volume * FULL_VOLUME) : 0, 0),
      matrix(transform),
      words(fixed(width), fixed(height)),
    ),
    ...editBox(edits),
    box(
      "mdia",
      fullBox(
        "mdhd",
        {},
        words(0, 0, shape.timescale, track.duration),
        halves(languageCode(shape.language), 0),
      ),
      fullBox("hdlr", {}, words(0), text(shape.handler), zeros(HANDLER_WORDS), new Uint8Array(1)),
      box(
        "minf",
        sound
          ? fullBox("smhd", {}, words(0))
          : fullBox("vmhd", { flags: VIDEO_FLAGS }, words(0, 0)),
        box("dinf", fullBox("dref", {}, words(1), fullBox("url ", { flags: SELF_CONTAINED }))),
        box("stbl", ...sampleTables(chunks, places, descriptions)),
      ),
    ),
  );
}

function placesFrom(start: number, chunks: readonly Chunk[]): Map<Chunk, number> {
  const places = new Map<Chunk, number>();
  let at = start;
  for (const chunk of chunks) {
    places.set(chunk, at);
    at += chunk.bytes;
  }
  return places;
}

/** Puts tracks into a QuickTime or MPEG-4 file. */
export class MovieFile {
  readonly tracks: TrackFile[] = [];
  /** Boxes for the end of the movie box. */
  extra: readonly Uint8Array[] = [];
  constructor(
    private readonly kind: MovieKind,
    readonly timescale: number,
  ) {}
  addTrack(shape: TrackShape): TrackFile {
    const track = new TrackFile(shape);
    this.tracks.push(track);
    return track;
  }
  /** The file, whose samples of all tracks take turns; `streamed` puts what describes them first. */
  finish(type: string, streamed = false): Blob {
    const tracks = this.tracks.filter(({ chunks }) => chunks.length),
      [brand, version, compatible] = Brands[this.kind],
      header = box("ftyp", text(brand), words(version), text(compatible)),
      ordered = tracks
        .flatMap((track) =>
          track.chunks.map((chunk) => ({ chunk, time: chunk.start / track.shape.timescale })),
        )
        .sort((left, right) => left.time - right.time),
      size = ordered.reduce((total, { chunk }) => total + chunk.bytes, 0);
    const chunks = ordered.map(({ chunk }) => chunk),
      describe = (at: number) => Uint8Array.from(this.#movieBox(tracks, placesFrom(at, chunks))),
      data = Uint8Array.from(joinBytes([words(size + HEADER_BYTES), text("mdat")])),
      start = header.length + HEADER_BYTES,
      // The size of the description does not depend on the places in it.
      movie = describe(streamed ? start + describe(0).length : start),
      samples = chunks.flatMap(({ runs }) => runs.map((run) => run.data)),
      parts = streamed ? [movie, data, ...samples] : [data, ...samples, movie];
    return new Blob([Uint8Array.from(header), ...parts], { type });
  }
  #movieBox(tracks: readonly TrackFile[], places: ReadonlyMap<Chunk, number>): Uint8Array {
    const boxes = tracks.map((track, index) =>
      trackBox(track, {
        id: index + 1,
        kind: this.kind,
        timescale: this.timescale,
        places: track.chunks.map((chunk) => places.get(chunk) ?? 0),
      }),
    );
    const duration = Math.max(0, ...tracks.map((track) => track.shown(this.timescale)));
    return box(
      "moov",
      fullBox(
        "mvhd",
        {},
        words(0, 0, this.timescale, duration, fixed(1)),
        halves(FULL_VOLUME, 0),
        words(0, 0),
        matrix(IDENTITY_TRANSFORM),
        zeros(RESERVED_WORDS),
        words(tracks.length + 1),
      ),
      ...boxes,
      ...this.extra,
    );
  }
}
