import { Char, hexDigit, isSpace } from "./characters";
import { ByteList } from "./join";

const HEX_BITS = 4;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const Base85 = { First: 33, Radix: 85, Digits: 5, Bytes: 4, Zeros: 122 } as const;
const RUN_END = 128;
const RUN_LENGTH_BASE = 257;
const Lzw = { FirstBits: 9, MaxBits: 12, Clear: 256, End: 257, First: 258, Codes: 4096 } as const;

export function asciiHex(bytes: Uint8Array, limit: number): Uint8Array {
  const output = new ByteList(limit);
  let high = -1;
  for (const byte of bytes) {
    if (byte === Char.Greater) break;
    const digit = hexDigit(byte);
    if (digit < 0) continue;
    if (high < 0) high = digit;
    else {
      output.push((high << HEX_BITS) | digit);
      high = -1;
    }
  }
  if (high >= 0) output.push(high << HEX_BITS);
  return output.result();
}

export function ascii85(bytes: Uint8Array, limit: number): Uint8Array {
  const output = new ByteList(limit);
  let value = 0,
    count = 0;
  const flush = (size: number) => {
    for (let index = 0; index < size; index++)
      output.push((value >>> ((Base85.Bytes - 1 - index) * BYTE_BITS)) & BYTE_MASK);
    value = 0;
    count = 0;
  };
  for (const byte of bytes) {
    if (byte === Char.Tilde) break;
    if (isSpace(byte)) continue;
    if (byte === Base85.Zeros && !count) {
      flush(Base85.Bytes);
      continue;
    }
    const digit = byte - Base85.First;
    if (digit < 0 || digit >= Base85.Radix) continue;
    value = (value * Base85.Radix + digit) >>> 0;
    if (++count === Base85.Digits) flush(Base85.Bytes);
  }
  if (count > 1) {
    const kept = count - 1;
    for (; count < Base85.Digits; count++) value = (value * Base85.Radix + Base85.Radix - 1) >>> 0;
    flush(kept);
  }
  return output.result();
}

export function runLength(bytes: Uint8Array, limit: number): Uint8Array {
  const output = new ByteList(limit);
  for (let at = 0; at < bytes.length && !output.full;) {
    const length = bytes[at++] ?? RUN_END;
    if (length === RUN_END) break;
    if (length < RUN_END) {
      output.append(bytes.subarray(at, at + length + 1));
      at += length + 1;
    } else if (at < bytes.length)
      output.append(new Uint8Array(RUN_LENGTH_BASE - length).fill(bytes[at++] ?? 0));
  }
  return output.result();
}

/** LZW as PDF and TIFF pack it, most significant bit first; `early` widens codes one code sooner. */
export function lzw(bytes: Uint8Array, early: boolean, limit: number): Uint8Array {
  const output = new ByteList(limit),
    starts = new Uint32Array(Lzw.Codes),
    lengths = new Uint16Array(Lzw.Codes);
  let bits = 0,
    buffer = 0,
    width: number = Lzw.FirstBits,
    next: number = Lzw.First,
    previous = -1;
  for (const byte of bytes) {
    buffer = ((buffer << BYTE_BITS) | byte) & ((1 << (Lzw.MaxBits + BYTE_BITS)) - 1);
    bits += BYTE_BITS;
    if (bits < width) continue;
    bits -= width;
    const code = (buffer >>> bits) & ((1 << width) - 1);
    if (code === Lzw.End || output.full) break;
    if (code === Lzw.Clear) {
      width = Lzw.FirstBits;
      next = Lzw.First;
      previous = -1;
      continue;
    }
    if (code > next || (code === next && previous < 0)) break;
    const start = output.length;
    if (code < Lzw.Clear) output.push(code);
    else {
      // The code being defined right now is the last string with its own first byte again.
      const from = code === next ? previous : (starts[code] ?? 0),
        length = code === next ? start - previous + 1 : (lengths[code] ?? 0);
      for (let index = 0; index < length; index++) output.push(output.at(from + index));
    }
    if (previous >= 0 && next < Lzw.Codes) {
      starts[next] = previous;
      lengths[next] = start - previous + 1;
      next++;
    }
    previous = start;
    const reach = next + Number(early);
    while (width < Lzw.MaxBits && reach >= 1 << width) width++;
  }
  return output.result();
}
