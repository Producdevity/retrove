import {
  ZStream,
  inflate as inflateNext,
  inflateEnd,
  inflateInit2,
} from "../../../../../web/vendor/pako-zlib.mjs";
import { joined } from "./join";

const CHUNK_BYTES = 0x8000;
const WINDOW_BITS = 15;
const Z_OK = 0;
const Z_STREAM_END = 1;
const Z_SYNC_FLUSH = 2;
const HEADER_BYTES = 2;

function run(bytes: Uint8Array, windowBits: number, limit: number): Uint8Array {
  const stream = new ZStream();
  if (inflateInit2(stream, windowBits) !== Z_OK) return new Uint8Array(0);
  stream.input = bytes;
  stream.next_in = 0;
  stream.avail_in = bytes.length;
  const parts: Uint8Array[] = [];
  for (let total = 0; total < limit;) {
    const output = new Uint8Array(CHUNK_BYTES);
    stream.output = output;
    stream.next_out = 0;
    stream.avail_out = output.length;
    const code = inflateNext(stream, Z_SYNC_FLUSH);
    if (stream.next_out) parts.push(output.subarray(0, stream.next_out));
    total += stream.next_out;
    if (code === Z_STREAM_END || code !== Z_OK || !stream.next_out) break;
  }
  inflateEnd(stream);
  return joined(parts);
}

/** Inflates zlib data; damaged data gives what stands before the damage. */
export function inflateBytes(bytes: Uint8Array, limit: number): Uint8Array {
  const whole = run(bytes, WINDOW_BITS, limit);
  if (whole.length || bytes.length <= HEADER_BYTES) return whole;
  return run(bytes.subarray(HEADER_BYTES), -WINDOW_BITS, limit);
}
