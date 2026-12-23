import type { Fields } from "./objects";

const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const TIFF = 2;
const FIRST_PNG = 10;
const WIDE = 16;
const DEFAULT_BITS = 8;
const Filter = { Sub: 1, Up: 2, Average: 3, Paeth: 4 } as const;

function paeth(left: number, up: number, corner: number): number {
  const estimate = left + up - corner;
  const toLeft = Math.abs(estimate - left),
    toUp = Math.abs(estimate - up),
    toCorner = Math.abs(estimate - corner);
  return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
}

/** Undoes the PNG row filters; a last row that is cut short keeps what it has. */
function pngRows(bytes: Uint8Array, rowBytes: number, step: number): Uint8Array {
  const rows = Math.ceil(bytes.length / (rowBytes + 1));
  const output = new Uint8Array(rows * rowBytes);
  for (let row = 0; row < rows; row++) {
    const from = row * (rowBytes + 1),
      to = row * rowBytes,
      filter = bytes[from] ?? 0;
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= step ? (output[to + x - step] ?? 0) : 0,
        up = row ? (output[to + x - rowBytes] ?? 0) : 0,
        corner = row && x >= step ? (output[to + x - rowBytes - step] ?? 0) : 0;
      const predicted =
        filter === Filter.Sub
          ? left
          : filter === Filter.Up
            ? up
            : filter === Filter.Average
              ? (left + up) >> 1
              : filter === Filter.Paeth
                ? paeth(left, up, corner)
                : 0;
      output[to + x] = (bytes[from + 1 + x] ?? 0) + predicted;
    }
  }
  return output;
}

/** Undoes TIFF's horizontal differencing. */
function tiffRows(bytes: Uint8Array, rowBytes: number, colors: number, bits: number): Uint8Array {
  const output = bytes.slice();
  for (let start = 0; start < output.length; start += rowBytes) {
    const end = Math.min(output.length, start + rowBytes);
    if (bits === BYTE_BITS)
      for (let at = start + colors; at < end; at++)
        output[at] = (output[at] ?? 0) + (output[at - colors] ?? 0);
    else if (bits === WIDE)
      for (let at = start + colors + colors; at + 1 < end; at += WIDE / BYTE_BITS) {
        const before = at - colors - colors;
        const sum =
          ((output[at] ?? 0) << BYTE_BITS) +
          (output[at + 1] ?? 0) +
          ((output[before] ?? 0) << BYTE_BITS) +
          (output[before + 1] ?? 0);
        output[at] = sum >> BYTE_BITS;
        output[at + 1] = sum & BYTE_MASK;
      }
    else tiffBits(output.subarray(start, end), colors, bits);
  }
  return output;
}
function tiffBits(row: Uint8Array, colors: number, bits: number): void {
  const mask = (1 << bits) - 1,
    previous = Array.from({ length: colors }, () => 0),
    samples = Math.floor((row.length * BYTE_BITS) / bits);
  for (let sample = 0; sample < samples; sample++) {
    const at = Math.floor((sample * bits) / BYTE_BITS),
      shift = BYTE_BITS - bits - ((sample * bits) % BYTE_BITS),
      color = sample % colors;
    const value = (((row[at] ?? 0) >> shift) + (previous[color] ?? 0)) & mask;
    previous[color] = value;
    row[at] = ((row[at] ?? 0) & ~(mask << shift)) | (value << shift);
  }
}

/** Undoes the predictor that /DecodeParms names for Flate and LZW data. */
export function unpredicted(bytes: Uint8Array, parameters: Fields | undefined): Uint8Array {
  const predictor = parameters?.number("Predictor") ?? 1;
  if (!parameters || predictor < TIFF) return bytes;
  const colors = Math.max(1, parameters.number("Colors") ?? 1),
    bits = Math.max(1, parameters.number("BitsPerComponent") ?? DEFAULT_BITS),
    columns = Math.max(1, parameters.number("Columns") ?? 1);
  const rowBytes = Math.ceil((colors * bits * columns) / BYTE_BITS);
  if (!Number.isSafeInteger(rowBytes) || rowBytes > bytes.length * BYTE_BITS + 1) return bytes;
  return predictor >= FIRST_PNG
    ? pngRows(bytes, rowBytes, Math.max(1, Math.ceil((colors * bits) / BYTE_BITS)))
    : tiffRows(bytes, rowBytes, colors, bits);
}
