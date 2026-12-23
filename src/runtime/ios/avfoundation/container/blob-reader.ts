import type { ReadBytes } from "../../../audio/files/audio-file-packets";

/** Read ahead at once, because samples are small and follow one another. */
const WINDOW_BYTES = 0x40000;

/** Reads ranges of a file; those near each other share one read. */
export function blobReader(file: Blob): ReadBytes {
  let start = 0,
    window: Promise<Uint8Array> = Promise.resolve(new Uint8Array()),
    end = 0;
  return async (offset, length) => {
    if (offset < start || offset + length > end) {
      start = offset;
      end = Math.min(file.size, offset + Math.max(length, WINDOW_BYTES));
      window = file
        .slice(start, end)
        .arrayBuffer()
        .then((buffer) => new Uint8Array(buffer));
    }
    const at = offset - start;
    return (await window).subarray(at, at + length);
  };
}
