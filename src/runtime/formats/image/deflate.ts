import { ZStream, deflate, deflateInit2 } from "../../../../web/vendor/pako-zlib.mjs";

const Z_OK = 0;
const Z_STREAM_END = 1;
const Z_FINISH = 4;
const Z_DEFLATED = 8;
const ZLIB_WINDOW_BITS = 15;
const MEM_LEVEL = 8;
const DEFAULT_STRATEGY = 0;
const DEFAULT_LEVEL = 6;
const CHUNK_BYTES = 65_536;

/** The zlib stream (RFC 1950) of `bytes`, as PNG's IDAT chunks hold it. */
export function zlibCompress(bytes: Uint8Array, level = DEFAULT_LEVEL): Uint8Array {
  const stream = new ZStream();
  if (
    deflateInit2(stream, level, Z_DEFLATED, ZLIB_WINDOW_BITS, MEM_LEVEL, DEFAULT_STRATEGY) !== Z_OK
  )
    throw new Error("Unable to start deflate");
  stream.input = bytes;
  stream.next_in = 0;
  stream.avail_in = bytes.length;
  const parts: Uint8Array[] = [];
  for (;;) {
    const output = new Uint8Array(CHUNK_BYTES);
    stream.output = output;
    stream.next_out = 0;
    stream.avail_out = output.length;
    const code = deflate(stream, Z_FINISH);
    parts.push(output.subarray(0, stream.next_out));
    if (code === Z_STREAM_END) break;
    if (code !== Z_OK && stream.avail_out) throw new Error("Deflate failed");
  }
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}
