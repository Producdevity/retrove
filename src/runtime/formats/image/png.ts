import { crc32 } from "../crc32";
import {
  ALPHA_OFFSET,
  ByteWriter,
  BYTE_MASK,
  RGBA_CHANNELS,
  RGB_CHANNELS,
  SHORT_BYTES,
  readUint16,
  readUint32,
  text as ascii,
  WORD_BYTES,
} from "./bytes";
import { zlibCompress } from "./deflate";
import { PNG_SIGNATURE } from "./sniff";
import { ColorModel, type ImageHeader } from "./types";

const SIGNATURE_BYTES = 8;
const CHUNK_OVERHEAD = 12;
const CHUNK_TYPE_BYTES = 4;
const IHDR_BYTES = 13;
const BIT_DEPTH = 8;
const GAMMA_SCALE = 100_000;
const CHROMATICITY_VALUES = 8;
const TIME_BYTES = 7;
/** PNG colour types. */
const ColorType = { Gray: 0, RGB: 2, Palette: 3, GrayAlpha: 4, RGBA: 6 } as const;
const Chunk = {
  Header: "IHDR",
  Data: "IDAT",
  End: "IEND",
  Gamma: "gAMA",
  Srgb: "sRGB",
  Chromaticities: "cHRM",
  Physical: "pHYs",
  Text: "tEXt",
  International: "iTXt",
  Time: "tIME",
  Transparency: "tRNS",
} as const;
const Filter = { None: 0, Sub: 1, Up: 2, Average: 3, Paeth: 4 } as const;
const FILTERS = [Filter.None, Filter.Sub, Filter.Up, Filter.Average, Filter.Paeth];
const METERS_PER_INCH = 0.0254;
const PHYSICAL_UNIT_METER = 1;
const TIME_PAD = 2;
/** The tEXt keywords ImageIO exposes in the PNG dictionary, and the key each becomes. */
export const PngTextKey = {
  Author: "Author",
  Description: "Description",
  Copyright: "Copyright",
  "Creation Time": "Creation Time",
  Software: "Software",
  Title: "Title",
} as const;

export interface PngInfo {
  readonly header: ImageHeader;
  readonly interlaced: boolean;
  readonly gamma?: number;
  readonly srgbIntent?: number;
  readonly pixelsPerMeter?: readonly [number, number];
  readonly chromaticities?: readonly number[];
  readonly text: Readonly<Record<string, string>>;
  readonly modified?: string;
}

interface Chunks {
  readonly type: string;
  readonly start: number;
  readonly length: number;
}
function* chunks(bytes: Uint8Array): Generator<Chunks> {
  let at = SIGNATURE_BYTES;
  while (at + CHUNK_OVERHEAD <= bytes.length) {
    const length = readUint32(bytes, at);
    const type = ascii(bytes, at + WORD_BYTES, CHUNK_TYPE_BYTES);
    yield { type, start: at + CHUNK_TYPE_BYTES + WORD_BYTES, length };
    at += CHUNK_OVERHEAD + length;
  }
}
const Time = { Year: 0, Month: 2, Day: 3, Hour: 4, Minute: 5, Second: 6 } as const;
const pad = (value: number | undefined): string => String(value ?? 0).padStart(TIME_PAD, "0");
function modificationTime(data: Uint8Array): string {
  const at = (field: number) => data[field];
  return `${readUint16(data, Time.Year)}:${pad(at(Time.Month))}:${pad(at(Time.Day))} ${pad(at(Time.Hour))}:${pad(at(Time.Minute))}:${pad(at(Time.Second))}`;
}

function textEntry(data: Uint8Array, international: boolean): [string, string] | undefined {
  const split = data.indexOf(0);
  if (split <= 0) return undefined;
  const keyword = ascii(data, 0, split);
  if (!international) return [keyword, ascii(data, split + 1, data.length - split - 1)];
  const compressed = data[split + 1];
  if (compressed) return undefined;
  const languageEnd = data.indexOf(0, split + SHORT_BYTES + 1);
  const translatedEnd = languageEnd < 0 ? -1 : data.indexOf(0, languageEnd + 1);
  if (translatedEnd < 0) return undefined;
  return [keyword, new TextDecoder().decode(data.subarray(translatedEnd + 1))];
}
function parseHeader(data: Uint8Array): { header: ImageHeader; interlaced: boolean } | undefined {
  if (data.length < IHDR_BYTES) return undefined;
  const type = data[IHDR_BYTES - WORD_BYTES] ?? 0;
  const width = readUint32(data, 0),
    height = readUint32(data, WORD_BYTES);
  if (!width || !height) return undefined;
  const gray = type === ColorType.Gray || type === ColorType.GrayAlpha;
  return {
    interlaced: Boolean(data[IHDR_BYTES - 1]),
    header: {
      width,
      height,
      depth: data[IHDR_BYTES - WORD_BYTES - 1] ?? BIT_DEPTH,
      colorModel: gray ? ColorModel.Gray : ColorModel.RGB,
      hasAlpha: type === ColorType.GrayAlpha || type === ColorType.RGBA,
      indexed: type === ColorType.Palette,
    },
  };
}

/** The header and ancillary chunks of a PNG, or undefined when it has no valid IHDR. */
export function parsePng(bytes: Uint8Array): PngInfo | undefined {
  let parsed: ReturnType<typeof parseHeader>;
  let gamma: number | undefined,
    intent: number | undefined,
    ppm: [number, number] | undefined,
    modified: string | undefined,
    transparent = false,
    chromaticities: number[] | undefined;
  const texts: Record<string, string> = {};
  for (const { type, start, length } of chunks(bytes)) {
    const data = bytes.subarray(start, start + length);
    if (type === Chunk.Header) parsed = parseHeader(data);
    else if (type === Chunk.Gamma) gamma = readUint32(data, 0) / GAMMA_SCALE;
    else if (type === Chunk.Srgb) intent = data[0] ?? 0;
    else if (type === Chunk.Transparency) transparent = true;
    else if (type === Chunk.Physical && data[IHDR_BYTES - WORD_BYTES - 1] === PHYSICAL_UNIT_METER)
      ppm = [readUint32(data, 0), readUint32(data, WORD_BYTES)];
    else if (type === Chunk.Chromaticities && length >= CHROMATICITY_VALUES * WORD_BYTES)
      chromaticities = Array.from(
        { length: CHROMATICITY_VALUES },
        (_, index) => readUint32(data, index * WORD_BYTES) / GAMMA_SCALE,
      );
    else if (type === Chunk.Time && length === TIME_BYTES) modified = modificationTime(data);
    else if (type === Chunk.Text || type === Chunk.International) {
      const entry = textEntry(data, type === Chunk.International);
      if (entry) texts[entry[0]] = entry[1];
    } else if (type === Chunk.Data) break;
  }
  if (!parsed) return undefined;
  const { header, interlaced } = parsed;
  const text: Record<string, string> = {};
  for (const [keyword, key] of Object.entries(PngTextKey)) {
    const value = texts[keyword];
    if (value !== undefined) text[key] = value;
  }
  return {
    header: transparent ? { ...header, hasAlpha: true } : header,
    interlaced,
    text,
    ...(gamma === undefined ? {} : { gamma }),
    ...(intent === undefined ? {} : { srgbIntent: intent }),
    ...(ppm ? { pixelsPerMeter: ppm } : {}),
    ...(chromaticities ? { chromaticities } : {}),
    ...(modified ? { modified } : {}),
  };
}

export interface PngEncoding {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  /** Whether to store the alpha channel. */
  readonly alpha: boolean;
  readonly dpi?: readonly [number, number];
  readonly text?: Readonly<Record<string, string>>;
  readonly gamma?: number;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const writer = new ByteWriter();
  writer.uint32(data.length);
  const body = new ByteWriter();
  body.ascii(type);
  body.bytes(data);
  const content = body.result();
  writer.bytes(content);
  writer.uint32(crc32(0, content));
  return writer.result();
}
function uint32Bytes(...values: number[]): Uint8Array {
  const writer = new ByteWriter();
  for (const value of values) writer.uint32(value);
  return writer.result();
}
const paeth = (left: number, up: number, upLeft: number): number => {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left),
    toUp = Math.abs(estimate - up),
    toUpLeft = Math.abs(estimate - upLeft);
  return toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
};
function predicted(filter: number, left: number, up: number, upLeft: number): number {
  switch (filter) {
    case Filter.Sub:
      return left;
    case Filter.Up:
      return up;
    case Filter.Average:
      return (left + up) >> 1;
    case Filter.Paeth:
      return paeth(left, up, upLeft);
    default:
      return 0;
  }
}
/** Each row filtered with whichever method leaves the smallest sum of magnitudes. */
function filteredRows(pixels: Uint8Array, rowBytes: number, bpp: number, rows: number): Uint8Array {
  const output = new Uint8Array((rowBytes + 1) * rows);
  const candidate = new Uint8Array(rowBytes);
  for (let y = 0; y < rows; y++) {
    let best = Number.POSITIVE_INFINITY,
      bestFilter: number = Filter.None;
    for (const filter of FILTERS) {
      let cost = 0;
      for (let x = 0; x < rowBytes; x++) {
        const at = y * rowBytes + x;
        const left = x >= bpp ? (pixels[at - bpp] ?? 0) : 0,
          up = y ? (pixels[at - rowBytes] ?? 0) : 0,
          upLeft = x >= bpp && y ? (pixels[at - rowBytes - bpp] ?? 0) : 0;
        const value = ((pixels[at] ?? 0) - predicted(filter, left, up, upLeft)) & BYTE_MASK;
        candidate[x] = value;
        cost += value < (BYTE_MASK + 1) / SHORT_BYTES ? value : BYTE_MASK + 1 - value;
      }
      if (cost < best) {
        best = cost;
        bestFilter = filter;
        output.set(candidate, y * (rowBytes + 1) + 1);
      }
    }
    output[y * (rowBytes + 1)] = bestFilter;
  }
  return output;
}

/** A non-interlaced 8-bit PNG: RGB, or RGBA when `alpha` is set. */
export function encodePng(options: PngEncoding): Uint8Array {
  const { width, height, rgba, alpha } = options;
  const channels = alpha ? RGBA_CHANNELS : RGB_CHANNELS;
  const pixels = new Uint8Array(width * height * channels);
  for (let index = 0; index < width * height; index++) {
    for (let channel = 0; channel < channels; channel++)
      pixels[index * channels + channel] = rgba[index * RGBA_CHANNELS + channel] ?? 0;
    if (alpha)
      pixels[index * channels + ALPHA_OFFSET] = rgba[index * RGBA_CHANNELS + ALPHA_OFFSET] ?? 0;
  }
  const header = new ByteWriter();
  header.uint32(width);
  header.uint32(height);
  header.bytes([BIT_DEPTH, alpha ? ColorType.RGBA : ColorType.RGB, 0, 0, 0]);
  const parts: Uint8Array[] = [
    Uint8Array.from(PNG_SIGNATURE),
    chunk(Chunk.Header, header.result()),
  ];
  if (options.gamma)
    parts.push(chunk(Chunk.Gamma, uint32Bytes(Math.round(options.gamma * GAMMA_SCALE))));
  if (options.dpi) {
    const [x, y] = options.dpi.map((dpi) => Math.round(dpi / METERS_PER_INCH));
    parts.push(
      chunk(Chunk.Physical, Uint8Array.from([...uint32Bytes(x ?? 0, y ?? 0), PHYSICAL_UNIT_METER])),
    );
  }
  for (const [keyword, value] of Object.entries(options.text ?? {})) {
    const body = new ByteWriter();
    body.ascii(keyword);
    body.byte(0);
    body.ascii(value);
    parts.push(chunk(Chunk.Text, body.result()));
  }
  const rows = filteredRows(pixels, width * channels, channels, height);
  parts.push(chunk(Chunk.Data, zlibCompress(rows)), chunk(Chunk.End, new Uint8Array(0)));
  const writer = new ByteWriter();
  for (const part of parts) writer.bytes(part);
  return writer.result();
}
