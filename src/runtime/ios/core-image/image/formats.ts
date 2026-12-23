import { areaOf, heightOf } from "./area";
import { blank, Channel, CHANNELS, picture, type Picture, type Raster } from "./raster";

const BYTE_MAXIMUM = 255;
const HALF_BASE = 2;
const { Red, Green, Blue, Alpha } = Channel;
/** The exponent and fraction of a 16-bit float. */
const Half = {
  Bytes: 2,
  Sign: 0x8000,
  Infinity: 0x7c00,
  FractionBits: 10,
  Fractions: 1024,
  Bias: 15,
  Maximum: 65504,
  Mask: 0x3ff,
  Exponents: 31,
} as const;

function halfBits(value: number): number {
  const sign = value < 0 || Object.is(value, -0) ? Half.Sign : 0,
    size = Math.abs(value);
  if (Number.isNaN(value)) return Half.Infinity | 1;
  if (size > Half.Maximum) return sign | Half.Infinity;
  const exponent = Math.max(Math.floor(Math.log2(size || Number.MIN_VALUE)), 1 - Half.Bias),
    steps = Math.round(size * HALF_BASE ** (Half.FractionBits - exponent));
  // A full fraction carries into the exponent by itself.
  return sign | (steps + (exponent + Half.Bias - 1) * Half.Fractions);
}
function halfValue(bits: number): number {
  const exponent = (bits >> Half.FractionBits) & Half.Exponents,
    fraction = bits & Half.Mask,
    sign = bits & Half.Sign ? -1 : 1;
  if (exponent === Half.Exponents) return fraction ? Number.NaN : sign * Infinity;
  if (!exponent) return sign * fraction * HALF_BASE ** (1 - Half.Bias - Half.FractionBits);
  return (
    sign * (Half.Fractions + fraction) * HALF_BASE ** (exponent - Half.Bias - Half.FractionBits)
  );
}

/** How one channel is stored. */
interface Sample {
  readonly bytes: number;
  read(view: DataView, at: number): number;
  write(view: DataView, at: number, value: number): void;
}
const byteSample: Sample = {
  bytes: 1,
  read: (view, at) => view.getUint8(at) / BYTE_MAXIMUM,
  write: (view, at, value) =>
    view.setUint8(at, Math.round(Math.min(1, Math.max(0, value)) * BYTE_MAXIMUM)),
};
const halfSample: Sample = {
  bytes: Half.Bytes,
  read: (view, at) => halfValue(view.getUint16(at, true)),
  write: (view, at, value) => view.setUint16(at, halfBits(value), true),
};
const floatSample: Sample = {
  bytes: Float32Array.BYTES_PER_ELEMENT,
  read: (view, at) => view.getFloat32(at, true),
  write: (view, at, value) => view.setFloat32(at, value, true),
};
export interface BitmapFormat {
  readonly sample: Sample;
  /** The channel each stored value is, in memory order. */
  readonly order: readonly number[];
}
const RGBA = [Red, Green, Blue, Alpha];
/** The pixel formats of iOS 7 by the number that each constant holds. */
export const FormatNumber = {
  kCIFormatRGBA8: 264,
  kCIFormatARGB8: 265,
  kCIFormatBGRA8: 266,
  kCIFormatRGBAh: 2056,
  kCIFormatRGBAf: 2312,
} as const;
const FORMATS = new Map<number, BitmapFormat>([
  [FormatNumber.kCIFormatRGBA8, { sample: byteSample, order: RGBA }],
  [FormatNumber.kCIFormatARGB8, { sample: byteSample, order: [Alpha, Red, Green, Blue] }],
  [FormatNumber.kCIFormatBGRA8, { sample: byteSample, order: [Blue, Green, Red, Alpha] }],
  [FormatNumber.kCIFormatRGBAh, { sample: halfSample, order: RGBA }],
  [FormatNumber.kCIFormatRGBAf, { sample: floatSample, order: RGBA }],
]);
export const bitmapFormat = (format: number): BitmapFormat | undefined => FORMATS.get(format);
export const pixelBytes = ({ sample }: BitmapFormat): number => sample.bytes * CHANNELS;

export interface Bitmap {
  readonly width: number;
  readonly height: number;
  readonly rowBytes: number;
  readonly format: BitmapFormat;
}
const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Premultiplied pixels in memory, the top row first; undefined when there are too few bytes. */
export function bitmapPicture(bytes: Uint8Array, bitmap: Bitmap): Picture | undefined {
  const { width, height, rowBytes, format } = bitmap,
    { sample, order } = format,
    size = pixelBytes(format);
  if (!(width > 0 && height > 0) || rowBytes < width * size) return undefined;
  if (bytes.length < rowBytes * (height - 1) + width * size) return undefined;
  const view = viewOf(bytes);
  return picture(areaOf(0, 0, width, height), (area) => {
    const raster = blank(area);
    let at = 0;
    for (let y = area.bottom; y < area.top; y++)
      for (let x = area.left; x < area.right; x++, at += CHANNELS) {
        const from = (height - 1 - y) * rowBytes + x * size;
        order.forEach((channel, index) => {
          raster.data[at + channel] = sample.read(view, from + index * sample.bytes);
        });
      }
    return raster;
  });
}
/** Stores one row of a raster, counted from the top, into `row`. */
export function writeRow(
  raster: Raster,
  line: number,
  format: BitmapFormat,
  row: Uint8Array,
): void {
  const { sample, order } = format,
    view = viewOf(row),
    from = (heightOf(raster.area) - 1 - line) * raster.width * CHANNELS;
  for (let x = 0; x < raster.width; x++)
    order.forEach((channel, index) => {
      const value = raster.data[from + x * CHANNELS + channel] ?? 0;
      sample.write(view, (x * CHANNELS + index) * sample.bytes, value);
    });
}
