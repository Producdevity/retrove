import { BYTE_BITS, numbers } from "./bytes";
import type { FrameData } from "./gif-scan";

const MAX_CODES = 4096;
const MAX_CODE_BITS = 12;
/** First row and row spacing of each interlace pass. */
const INTERLACE_PASSES = ["0 8", "4 8", "2 4", "1 2"].map((pass) => numbers(pass));

/** Palette indices of one frame in stored row order; undefined when the data is damaged. */
export function lzwIndices(frame: FrameData): Uint8Array | undefined {
  const { codeSize, data } = frame;
  const total = frame.width * frame.height;
  if (codeSize < 1 || codeSize >= MAX_CODE_BITS) return undefined;
  const clear = 1 << codeSize,
    end = clear + 1;
  const prefix = new Uint16Array(MAX_CODES),
    suffix = new Uint8Array(MAX_CODES),
    length = new Uint16Array(MAX_CODES);
  for (let code = 0; code < clear; code++) {
    suffix[code] = code;
    length[code] = 1;
  }
  const output = new Uint8Array(total);
  let written = 0,
    size = codeSize + 1,
    next = end + 1,
    previous = -1,
    buffer = 0,
    bits = 0,
    at = 0;
  const emit = (code: number): void => {
    const run = length[code] ?? 1;
    let cursor = code;
    for (let index = run - 1; index >= 0; index--) {
      if (written + index < total) output[written + index] = suffix[cursor] ?? 0;
      cursor = prefix[cursor] ?? 0;
    }
    written += run;
  };
  const first = (code: number): number => {
    let cursor = code;
    while ((length[cursor] ?? 1) > 1) cursor = prefix[cursor] ?? 0;
    return suffix[cursor] ?? 0;
  };
  while (written < total) {
    while (bits < size && at < data.length) {
      buffer |= (data[at++] ?? 0) << bits;
      bits += BYTE_BITS;
    }
    if (bits < size) break;
    const code = buffer & ((1 << size) - 1);
    buffer >>>= size;
    bits -= size;
    if (code === clear) {
      size = codeSize + 1;
      next = end + 1;
      previous = -1;
      continue;
    }
    if (code === end) break;
    if (previous < 0) {
      if (code >= clear) return undefined;
      emit(code);
      previous = code;
      continue;
    }
    if (code > next) return undefined;
    const known = code < next;
    if (next < MAX_CODES) {
      prefix[next] = previous;
      suffix[next] = first(known ? code : previous);
      length[next] = (length[previous] ?? 1) + 1;
      next++;
      if (next === 1 << size && size < MAX_CODE_BITS) size++;
    } else if (!known) return undefined;
    emit(code);
    previous = code;
  }
  return output;
}

/** The screen row each stored row belongs to. */
export function rowOrder(frame: FrameData): number[] {
  if (!frame.interlaced) return Array.from({ length: frame.height }, (_, row) => row);
  return INTERLACE_PASSES.flatMap(([start = 0, step = 1]) =>
    Array.from(
      { length: Math.max(0, Math.ceil((frame.height - start) / step)) },
      (_, index) => start + index * step,
    ),
  );
}
