import { fourText } from "../../../audio/files/audio-file-format";
import type { ReadBytes } from "../../../audio/files/audio-file-packets";
import { boxAt, BoxFields, boxesIn, movieBox } from "../../../audio/files/packets/mp4-boxes";
import type { Box } from "../../../audio/files/packets/mp4-boxes";
import { blobReader } from "./blob-reader";
import { readSamples } from "./movie-samples";
import type { MovieSamples } from "./movie-samples";

const TIMESCALE_AT = { short: 12, wide: 20 } as const;
const TRACK_ID_AT = { short: 12, wide: 20 } as const;
const HANDLER_AT = 8;
const DESCRIPTIONS_AT = 8;
const DESCRIPTION_COUNT_AT = 4;
const Edits = { Count: 4, Entries: 8 } as const;
const EditEntry = {
  short: { duration: 0, start: 4, rate: 8, bytes: 12 },
  wide: { duration: 0, start: 8, rate: 16, bytes: 20 },
} as const;
const WORD_RANGE = 0x100000000;
const HALF_RANGE = 0x10000;

/** A part of the media in the order of an edit list. */
export interface MovieEdit {
  /** Ticks of the media clock, or undefined for an edit that shows nothing. */
  readonly start: number | undefined;
  /** Ticks of the movie clock; zero stands for the rest of the media. */
  readonly duration: number;
  /** Media seconds in a second; zero holds one picture. */
  readonly rate: number;
}
export interface MovieTrack {
  readonly id: number;
  /** The QuickTime handler type. */
  readonly mediaType: string;
  /** Ticks of the media clock in a second. */
  readonly timescale: number;
  /** The sample description that every sample uses: its code, and what follows its box header. */
  readonly description: Box;
  /** More than one when samples change between formats, which no reader here follows. */
  readonly descriptions: number;
  readonly edits: readonly MovieEdit[];
  /** Read from the tables when first needed, because sound can have one sample for each frame. */
  readonly samples: MovieSamples;
  /** The track box, for readers that look for more. */
  readonly box: Uint8Array;
}
export interface Movie {
  readonly timescale: number;
  readonly tracks: readonly MovieTrack[];
  readonly file: Blob;
  readonly read: ReadBytes;
  readonly box: Uint8Array;
}

const versioned = (fields: BoxFields, at: { readonly short: number; readonly wide: number }) =>
  fields.word(fields.version === 1 ? at.wide : at.short);

function readEdits(track: Uint8Array): MovieEdit[] {
  const box = boxAt(track, "edts", "elst");
  if (!box) return [];
  const fields = new BoxFields(box),
    wide = fields.version === 1,
    entry = wide ? EditEntry.wide : EditEntry.short,
    count = fields.entries(Edits.Count, Edits.Entries, entry.bytes);
  return Array.from({ length: count }, (_, index) => {
    const at = Edits.Entries + index * entry.bytes,
      start = wide ? fields.wide(at + entry.start) : fields.word(at + entry.start),
      empty = wide ? start < 0 : start === WORD_RANGE - 1;
    return {
      start: empty ? undefined : start,
      duration: wide ? fields.wide(at) : fields.word(at),
      rate: fields.word(at + entry.rate) / HALF_RANGE,
    };
  });
}

function readTrack(track: Uint8Array, fileBytes: number): MovieTrack | undefined {
  const tables = boxAt(track, "mdia", "minf", "stbl"),
    handler = boxAt(track, "mdia", "hdlr"),
    descriptions = tables && boxAt(tables, "stsd"),
    [description] = descriptions ? boxesIn(descriptions.subarray(DESCRIPTIONS_AT)) : [];
  if (!tables || !handler || !descriptions || !description) return undefined;
  let samples: MovieSamples | undefined;
  return {
    get samples() {
      return (samples ??= readSamples(tables, fileBytes));
    },
    id: versioned(new BoxFields(boxAt(track, "tkhd")), TRACK_ID_AT),
    mediaType: fourText(handler, HANDLER_AT),
    timescale: versioned(new BoxFields(boxAt(track, "mdia", "mdhd")), TIMESCALE_AT),
    description,
    descriptions: new BoxFields(descriptions).word(DESCRIPTION_COUNT_AT),
    edits: readEdits(track),
    box: track,
  };
}

/** The tracks and sample tables of a QuickTime or MPEG-4 file, or undefined for another file. */
export async function readMovie(file: Blob): Promise<Movie | undefined> {
  const read = blobReader(file);
  try {
    const box = await movieBox(read, file.size);
    const tracks = boxesIn(box)
      .filter(({ name }) => name === "trak")
      .flatMap(({ body }) => {
        try {
          return readTrack(body, file.size) ?? [];
        } catch {
          // A damaged track does not keep the others from being read.
          return [];
        }
      });
    return {
      timescale: versioned(new BoxFields(boxAt(box, "mvhd")), TIMESCALE_AT),
      tracks,
      file,
      read,
      box,
    };
  } catch {
    return undefined;
  }
}
