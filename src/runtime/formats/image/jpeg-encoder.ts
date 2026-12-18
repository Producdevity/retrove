import { ALPHA_OFFSET, BYTE_BITS, ByteWriter, OPAQUE, RGBA_CHANNELS, SHORT_BYTES } from "./bytes";
import {
  AC_CHROMA,
  AC_LUMA,
  BLOCK,
  BLOCK_SIZE,
  CHROMA_QUANT,
  DC_CHROMA,
  DC_LUMA,
  LUMA_QUANT,
  ZIGZAG,
  type HuffmanSpec,
} from "./jpeg-tables";
import { BitWriter, huffmanCodes, type CodeTable } from "./jpeg-bits";
import { TIFF_ORIENTATION_SEGMENT } from "./jpeg-exif";

const Marker = {
  Start: 0xffd8,
  End: 0xffd9,
  Jfif: 0xffe0,
  Exif: 0xffe1,
  Quant: 0xffdb,
  Frame: 0xffc0,
  Huffman: 0xffc4,
  Scan: 0xffda,
} as const;
const QUALITY_SCALE = 100;
const QUALITY_BREAK = 50;
const QUALITY_FACTOR = 5000;
const QUALITY_SLOPE = 2;
const QUALITY_MID = 200;
const MIN_QUANT = 1;
const MAX_QUANT = 255;
const ROUND_HALF = 50;
const LEVEL_SHIFT = 128;
const Luma = { r: 0.299, g: 0.587, b: 0.114 } as const;
const Cb = { r: -0.168_736, g: -0.331_264, b: 0.5 } as const;
const Cr = { r: 0.5, g: -0.418_688, b: -0.081_312 } as const;
const JFIF_VERSION_MAJOR = 1;
const JFIF_VERSION_MINOR = 2;
const DENSITY_DOTS_PER_INCH = 1;
const DENSITY_NONE = 0;
const COMPONENTS = 3;
const SUBSAMPLE = 2;
const DOUBLE = 2;
const TABLES_CHROMA = 0x11;
const BITS_PER_SAMPLE = 8;
const SAMPLING_2X2 = 0x22;
const SAMPLING_1X1 = 0x11;
const HUFFMAN_CLASS_AC = 0x10;
const MAX_ZERO_RUN = 15;
const ZERO_RUN_LIMIT = 16;
const END_OF_BLOCK = 0;
const ZERO_RUN_SYMBOL = 0xf0;
const MAX_QUALITY = 1;
const DEFAULT_DENSITY = 72;

export interface JpegEncoding {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  /** 0 to 1, as kCGImageDestinationLossyCompressionQuality. */
  readonly quality: number;
  /** Colour transparent pixels are composited over, as 0-255 RGB. */
  readonly background: readonly [number, number, number];
  readonly dpi?: readonly [number, number];
  readonly orientation?: number;
}

function scaledTable(base: readonly number[], quality: number): number[] {
  const percent = Math.max(1, Math.min(QUALITY_SCALE, Math.round(quality * QUALITY_SCALE)));
  const scale =
    percent < QUALITY_BREAK ? QUALITY_FACTOR / percent : QUALITY_MID - percent * QUALITY_SLOPE;
  return base.map((value) =>
    Math.max(
      MIN_QUANT,
      Math.min(MAX_QUANT, Math.floor((value * scale + ROUND_HALF) / QUALITY_SCALE)),
    ),
  );
}
const COSINE = Array.from({ length: BLOCK }, (_, x) =>
  Array.from(
    { length: BLOCK },
    (_, u) =>
      Math.cos(((DOUBLE * x + 1) * u * Math.PI) / (DOUBLE * BLOCK)) * (u === 0 ? Math.SQRT1_2 : 1),
  ),
);
function dct(block: Float64Array): Float64Array {
  const rows = new Float64Array(BLOCK_SIZE);
  for (let y = 0; y < BLOCK; y++)
    for (let u = 0; u < BLOCK; u++) {
      let sum = 0;
      for (let x = 0; x < BLOCK; x++) sum += (block[y * BLOCK + x] ?? 0) * (COSINE[x]?.[u] ?? 0);
      rows[y * BLOCK + u] = sum / Math.sqrt(BLOCK / SUBSAMPLE);
    }
  const output = new Float64Array(BLOCK_SIZE);
  for (let u = 0; u < BLOCK; u++)
    for (let v = 0; v < BLOCK; v++) {
      let sum = 0;
      for (let y = 0; y < BLOCK; y++) sum += (rows[y * BLOCK + u] ?? 0) * (COSINE[y]?.[v] ?? 0);
      output[v * BLOCK + u] = sum / Math.sqrt(BLOCK / SUBSAMPLE);
    }
  return output;
}

interface Planes {
  readonly y: Float64Array;
  readonly cb: Float64Array;
  readonly cr: Float64Array;
  readonly width: number;
  readonly height: number;
}
function planes(options: JpegEncoding): Planes {
  const { width, height, rgba, background } = options;
  const y = new Float64Array(width * height),
    cb = new Float64Array(width * height),
    cr = new Float64Array(width * height);
  for (let index = 0; index < width * height; index++) {
    const alpha = (rgba[index * RGBA_CHANNELS + ALPHA_OFFSET] ?? OPAQUE) / OPAQUE;
    const [r, g, b] = [0, 1, SHORT_BYTES].map((channel, position) => {
      const value = rgba[index * RGBA_CHANNELS + channel] ?? 0;
      return value * alpha + (background[position] ?? 0) * (1 - alpha);
    });
    const red = r ?? 0,
      green = g ?? 0,
      blue = b ?? 0;
    y[index] = Luma.r * red + Luma.g * green + Luma.b * blue - LEVEL_SHIFT;
    cb[index] = Cb.r * red + Cb.g * green + Cb.b * blue;
    cr[index] = Cr.r * red + Cr.g * green + Cr.b * blue;
  }
  return { y, cb, cr, width, height };
}
function sampleBlock(
  plane: Float64Array,
  width: number,
  height: number,
  left: number,
  top: number,
  step: number,
): Float64Array {
  const block = new Float64Array(BLOCK_SIZE);
  for (let row = 0; row < BLOCK; row++)
    for (let column = 0; column < BLOCK; column++) {
      let sum = 0;
      for (let dy = 0; dy < step; dy++)
        for (let dx = 0; dx < step; dx++) {
          const x = Math.min(width - 1, (left + column) * step + dx);
          const y = Math.min(height - 1, (top + row) * step + dy);
          sum += plane[y * width + x] ?? 0;
        }
      block[row * BLOCK + column] = sum / (step * step);
    }
  return block;
}

const bitLength = (value: number): number =>
  value === 0 ? 0 : Math.floor(Math.log2(Math.abs(value))) + 1;
function encodeBlock(
  out: BitWriter,
  block: Float64Array,
  quant: readonly number[],
  previousDc: number,
  dcTable: CodeTable,
  acTable: CodeTable,
): number {
  const coefficients = dct(block);
  const quantized = ZIGZAG.map((natural) =>
    Math.round((coefficients[natural] ?? 0) / (quant[natural] ?? 1)),
  );
  const dc = quantized[0] ?? 0;
  const difference = dc - previousDc;
  const size = bitLength(difference);
  out.code(dcTable, size);
  if (size) out.bits(difference < 0 ? difference - 1 : difference, size);
  let run = 0;
  for (let index = 1; index < BLOCK_SIZE; index++) {
    const value = quantized[index] ?? 0;
    if (value === 0) {
      run++;
      continue;
    }
    while (run > MAX_ZERO_RUN) {
      out.code(acTable, ZERO_RUN_SYMBOL);
      run -= ZERO_RUN_LIMIT;
    }
    const magnitude = bitLength(value);
    out.code(acTable, (run << (BYTE_BITS / SUBSAMPLE)) | magnitude);
    out.bits(value < 0 ? value - 1 : value, magnitude);
    run = 0;
  }
  if (run > 0) out.code(acTable, END_OF_BLOCK);
  return dc;
}

function segment(writer: ByteWriter, marker: number, body: ArrayLike<number>): void {
  writer.uint16(marker);
  writer.uint16(body.length + SHORT_BYTES);
  writer.bytes(body);
}
function header(writer: ByteWriter, options: JpegEncoding, quants: readonly number[][]): void {
  const [dx, dy] = options.dpi ?? [DEFAULT_DENSITY, DEFAULT_DENSITY];
  const jfif = new ByteWriter();
  jfif.ascii("JFIF\0");
  jfif.bytes([
    JFIF_VERSION_MAJOR,
    JFIF_VERSION_MINOR,
    options.dpi ? DENSITY_DOTS_PER_INCH : DENSITY_NONE,
  ]);
  jfif.uint16(Math.round(dx));
  jfif.uint16(Math.round(dy));
  jfif.bytes([0, 0]);
  segment(writer, Marker.Jfif, jfif.result());
  if (options.orientation && options.orientation !== 1)
    segment(writer, Marker.Exif, TIFF_ORIENTATION_SEGMENT(options.orientation));
  quants.forEach((table, id) =>
    segment(writer, Marker.Quant, [id, ...ZIGZAG.map((natural) => table[natural] ?? 1)]),
  );
  const frame = new ByteWriter();
  frame.byte(BITS_PER_SAMPLE);
  frame.uint16(options.height);
  frame.uint16(options.width);
  frame.byte(COMPONENTS);
  frame.bytes([1, SAMPLING_2X2, 0, SHORT_BYTES, SAMPLING_1X1, 1, COMPONENTS, SAMPLING_1X1, 1]);
  segment(writer, Marker.Frame, frame.result());
  const specs: readonly (readonly [number, HuffmanSpec])[] = [
    [0, DC_LUMA],
    [HUFFMAN_CLASS_AC, AC_LUMA],
    [1, DC_CHROMA],
    [HUFFMAN_CLASS_AC | 1, AC_CHROMA],
  ];
  for (const [id, spec] of specs)
    segment(writer, Marker.Huffman, [id, ...spec.counts, ...spec.symbols]);
  segment(writer, Marker.Scan, [
    COMPONENTS,
    1,
    0,
    SHORT_BYTES,
    TABLES_CHROMA,
    COMPONENTS,
    TABLES_CHROMA,
    0,
    BLOCK_SIZE - 1,
    0,
  ]);
}

/** A baseline, 4:2:0 JPEG with JFIF density and, when needed, an Exif orientation. */
export function encodeJpeg(options: JpegEncoding): Uint8Array {
  const quality = Math.min(MAX_QUALITY, Math.max(0, options.quality));
  const lumaQuant = scaledTable(LUMA_QUANT, quality),
    chromaQuant = scaledTable(CHROMA_QUANT, quality);
  const writer = new ByteWriter();
  writer.uint16(Marker.Start);
  header(writer, options, [lumaQuant, chromaQuant]);
  const { y, cb, cr, width, height } = planes(options);
  const dcLuma = huffmanCodes(DC_LUMA),
    acLuma = huffmanCodes(AC_LUMA),
    dcChroma = huffmanCodes(DC_CHROMA),
    acChroma = huffmanCodes(AC_CHROMA);
  const out = new BitWriter();
  const mcu = BLOCK * SUBSAMPLE;
  let [dcY, dcCb, dcCr] = [0, 0, 0];
  for (let top = 0; top < height; top += mcu)
    for (let left = 0; left < width; left += mcu) {
      for (const [dy, dx] of [
        [0, 0],
        [0, 1],
        [1, 0],
        [1, 1],
      ] as const)
        dcY = encodeBlock(
          out,
          sampleBlock(y, width, height, left + dx * BLOCK, top + dy * BLOCK, 1),
          lumaQuant,
          dcY,
          dcLuma,
          acLuma,
        );
      const chromaLeft = left / SUBSAMPLE,
        chromaTop = top / SUBSAMPLE;
      dcCb = encodeBlock(
        out,
        sampleBlock(cb, width, height, chromaLeft, chromaTop, SUBSAMPLE),
        chromaQuant,
        dcCb,
        dcChroma,
        acChroma,
      );
      dcCr = encodeBlock(
        out,
        sampleBlock(cr, width, height, chromaLeft, chromaTop, SUBSAMPLE),
        chromaQuant,
        dcCr,
        dcChroma,
        acChroma,
      );
    }
  writer.bytes(out.finish());
  writer.uint16(Marker.End);
  return writer.result();
}
