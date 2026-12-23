import { bytesView } from "../../../audio/files/audio-file-format";
import { parseSequence } from "./h264-sequence";
import type { Sequence } from "./h264-sequence";
import tables from "./h264-tables.json";

const UNIT_TYPE_MASK = 0x1f;
const UnitType = { Sequence: 7, Picture: 8, SequenceExtension: 13 } as const;
const SEQUENCE_COUNT_MASK = 0x1f;
const LENGTH_SIZE_MASK = 3;
/** Offsets in an AVCDecoderConfigurationRecord. */
const RecordAt = { Version: 0, LengthSize: 4, SequenceCount: 5, Sequences: 6 } as const;
const RECORD_VERSION = 1;
/** The profile, its constraints and the level follow the NAL header of a sequence. */
const PROFILE_END = 4;
const Reserved = { LengthSize: 0xfc, SequenceCount: 0xe0, Chroma: 0xfc, Depth: 0xf8 } as const;
const EXTENSION_HEADER = 3;
const LEAST_DEPTH = 8;
const SHORT_BYTES = 2;
const MAX_SEQUENCES = 31;
const MAX_UNIT = 0xffff;
/** Profiles whose record goes on after the picture parameter sets. */
const EXTENDED_PROFILES: readonly number[] = tables.extendedProfiles;

/** The contents of an avcC atom. */
export interface AvcConfiguration {
  /** Bytes of the length in front of each NAL unit of a sample. */
  readonly lengthSize: number;
  readonly sets: readonly { readonly offset: number; readonly length: number }[];
}

function sized(unit: Uint8Array): number[] {
  const bytes = new Uint8Array(SHORT_BYTES);
  bytesView(bytes).setUint16(0, unit.length);
  return [...bytes, ...unit];
}

/** The avcC atom for parameter sets, with the first sequence; undefined for unusable sets. */
export function buildConfiguration(
  units: readonly Uint8Array[],
  lengthSize: number,
): { readonly record: Uint8Array; readonly sequence: Sequence } | undefined {
  const ofType = (type: number) =>
    units.filter(([header = 0]) => (header & UNIT_TYPE_MASK) === type);
  const sequences = ofType(UnitType.Sequence),
    pictures = ofType(UnitType.Picture),
    extensions = ofType(UnitType.SequenceExtension),
    [first] = sequences,
    sequence = first && parseSequence(first);
  if (!sequence || !pictures.length || sequences.length > MAX_SEQUENCES) return undefined;
  if (sequences.length + pictures.length + extensions.length !== units.length) return undefined;
  if (units.some(({ length }) => length > MAX_UNIT)) return undefined;
  const { chroma } = sequence;
  const tail =
    chroma && EXTENDED_PROFILES.includes(first[1] ?? 0)
      ? [
          Reserved.Chroma | chroma.format,
          Reserved.Depth | (chroma.lumaBits - LEAST_DEPTH),
          Reserved.Depth | (chroma.chromaBits - LEAST_DEPTH),
          extensions.length,
          ...extensions.flatMap(sized),
        ]
      : [];
  return {
    sequence,
    record: Uint8Array.from([
      RECORD_VERSION,
      ...first.subarray(1, PROFILE_END),
      Reserved.LengthSize | (lengthSize - 1),
      Reserved.SequenceCount | sequences.length,
      ...sequences.flatMap(sized),
      pictures.length,
      ...pictures.flatMap(sized),
      ...tail,
    ]),
  };
}

/** Finds the parameter sets in an avcC atom; undefined when it is damaged. */
export function readConfiguration(record: Uint8Array): AvcConfiguration | undefined {
  const view = bytesView(record),
    sets: { offset: number; length: number }[] = [];
  let at: number = RecordAt.Sequences;
  const read = (count: number) => {
    for (let index = 0; index < count; index++) {
      const length = view.getUint16(at),
        offset = at + SHORT_BYTES;
      if (offset + length > record.length) throw new RangeError("The avcC atom is too short.");
      sets.push({ offset, length });
      at = offset + length;
    }
  };
  try {
    if (view.getUint8(RecordAt.Version) !== RECORD_VERSION) return undefined;
    const lengthSize = (view.getUint8(RecordAt.LengthSize) & LENGTH_SIZE_MASK) + 1;
    read(view.getUint8(RecordAt.SequenceCount) & SEQUENCE_COUNT_MASK);
    read(view.getUint8(at++));
    at += EXTENSION_HEADER;
    if (at < record.length) read(view.getUint8(at++));
    return { lengthSize, sets };
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
