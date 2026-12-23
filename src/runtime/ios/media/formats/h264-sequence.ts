import { BitReader, unescaped } from "./bit-reader";
import tables from "./h264-tables.json";

const BYTE_BITS = 8;
const SHORT_BITS = 16;
const MACROBLOCK = 16;
/** Profiles whose parameter sets describe the chroma format. */
const HIGH_PROFILES: readonly number[] = tables.chromaProfiles;
const FIELDS = 2;
const HALVED = 2;
const LEAST_DEPTH = 8;
const YUV_420 = 1;
const YUV_422 = 2;
const YUV_444 = 3;
const CROP_EDGES = 4;
const SCALING_LISTS = 8;
const SCALING_LISTS_444 = 12;
const SMALL_LISTS = 6;
const SMALL_LIST = 16;
const LARGE_LIST = 64;
const SCALE_START = 8;
const SCALE_RANGE = 256;
const EXTENDED_ASPECT = 255;
const VIDEO_FORMAT_BITS = 3;
/** Pixel aspect ratios by aspect_ratio_idc. */
const ASPECTS: readonly (readonly number[])[] = tables.aspects;

/** What an H.264 sequence parameter set says about its pictures. */
export interface Sequence {
  readonly width: number;
  readonly height: number;
  /** What the configuration record repeats for the profiles that say it. */
  readonly chroma: ChromaFormat | undefined;
  /** The horizontal and the vertical spacing of pixels. */
  readonly aspect: readonly number[] | undefined;
  readonly fullRange: boolean | undefined;
  /** The codes for color primaries, transfer function and matrix. */
  readonly colors: readonly [number, number, number] | undefined;
  readonly chromaLocations: readonly [top: number, bottom: number] | undefined;
}
interface ChromaFormat {
  readonly format: number;
  readonly lumaBits: number;
  readonly chromaBits: number;
  readonly separate: boolean;
}
type Usability = Pick<Sequence, "aspect" | "fullRange" | "colors" | "chromaLocations">;
const NO_USABILITY: Usability = {
  aspect: undefined,
  fullRange: undefined,
  colors: undefined,
  chromaLocations: undefined,
};

function skipScalingList(reader: BitReader, size: number): void {
  let [last, next] = [SCALE_START, SCALE_START];
  for (let index = 0; index < size; index++) {
    if (next) next = (last + reader.signed() + SCALE_RANGE) % SCALE_RANGE;
    if (next) last = next;
  }
}
/** Reads up to the end of the scaling lists. */
function highProfileChroma(reader: BitReader): ChromaFormat {
  const format = reader.unsigned(),
    separate = format === YUV_444 && reader.flag(),
    lumaBits = LEAST_DEPTH + reader.unsigned(),
    chromaBits = LEAST_DEPTH + reader.unsigned();
  reader.bit();
  if (reader.flag())
    for (let index = 0; index < (format === YUV_444 ? SCALING_LISTS_444 : SCALING_LISTS); index++)
      if (reader.flag()) skipScalingList(reader, index < SMALL_LISTS ? SMALL_LIST : LARGE_LIST);
  return { format, lumaBits, chromaBits, separate };
}
function skipPictureOrder(reader: BitReader): void {
  const type = reader.unsigned();
  if (type === 0) reader.unsigned();
  if (type !== 1) return;
  reader.bit();
  reader.signed();
  reader.signed();
  const count = reader.unsigned();
  for (let index = 0; index < count; index++) reader.signed();
}
function readUsability(reader: BitReader): Usability {
  let { aspect, fullRange, colors, chromaLocations } = NO_USABILITY;
  if (reader.flag()) {
    const code = reader.bits(BYTE_BITS);
    aspect =
      code === EXTENDED_ASPECT ? [reader.bits(SHORT_BITS), reader.bits(SHORT_BITS)] : ASPECTS[code];
  }
  if (reader.flag()) reader.bit();
  if (reader.flag()) {
    reader.bits(VIDEO_FORMAT_BITS);
    fullRange = reader.flag();
    if (reader.flag())
      colors = [reader.bits(BYTE_BITS), reader.bits(BYTE_BITS), reader.bits(BYTE_BITS)];
  }
  if (reader.flag()) chromaLocations = [reader.unsigned(), reader.unsigned()];
  return { aspect, fullRange, colors, chromaLocations };
}

/** Parses a sequence parameter set with its NAL header; undefined when it is damaged. */
export function parseSequence(unit: Uint8Array): Sequence | undefined {
  const reader = new BitReader(unescaped(unit.subarray(1)));
  try {
    const profile = reader.bits(BYTE_BITS);
    reader.bits(SHORT_BITS);
    reader.unsigned();
    const chroma = HIGH_PROFILES.includes(profile) ? highProfileChroma(reader) : undefined,
      // Separate colour planes are cropped like monochrome.
      sampling = chroma?.separate ? 0 : (chroma?.format ?? YUV_420);
    reader.unsigned();
    skipPictureOrder(reader);
    reader.unsigned();
    reader.bit();
    const columns = reader.unsigned() + 1,
      rows = reader.unsigned() + 1,
      fieldRows = reader.flag() ? 1 : FIELDS;
    if (fieldRows > 1) reader.bit();
    reader.bit();
    const cropped = reader.flag(),
      crop = Array.from({ length: cropped ? CROP_EDGES : 0 }, () => reader.unsigned()),
      [left = 0, right = 0, top = 0, bottom = 0] = crop;
    const unitWidth = sampling === YUV_420 || sampling === YUV_422 ? HALVED : 1,
      unitHeight = (sampling === YUV_420 ? HALVED : 1) * fieldRows,
      width = columns * MACROBLOCK - (left + right) * unitWidth,
      height = rows * fieldRows * MACROBLOCK - (top + bottom) * unitHeight;
    if (width <= 0 || height <= 0) return undefined;
    return { width, height, chroma, ...(reader.flag() ? readUsability(reader) : NO_USABILITY) };
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
