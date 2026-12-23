import { bytesView, fourText } from "../../../audio/files/audio-file-format";
import { movieBox } from "../../../audio/files/packets/mp4-boxes";
import { ID3_HEADER_BYTES, id3Bytes } from "../../../audio/files/stream/stream-header";
import { blobReader } from "../container/blob-reader";
import { readId3 } from "./id3-tags";
import { readMovieTags } from "./movie-tags";
import type { Tag } from "./tags";

const FORM_BYTES = 12;
const CHUNK_BYTES = 8;
const MAX_CHUNKS = 256;
const SIZE_AT = 4;
const ALIGNMENT = 2;
/** Files made of chunks, by how they start and whether their sizes are little-endian. */
const FORMS: Readonly<Record<string, boolean>> = { FORM: false, RIFF: true };
const ID3_CHUNK = /^id3 $/i;

type Read = ReturnType<typeof blobReader>;

/** The ID3 tag that AIFF and WAVE files keep in a chunk. */
async function chunkTags(read: Read, size: number, little: boolean): Promise<Tag[]> {
  for (let at = FORM_BYTES, left = MAX_CHUNKS; at + CHUNK_BYTES <= size && left; left--) {
    const head = await read(at, CHUNK_BYTES),
      bytes = bytesView(head).getUint32(SIZE_AT, little),
      start = at + CHUNK_BYTES;
    if (ID3_CHUNK.test(fourText(head, 0)) && start + bytes <= size)
      return readId3(await read(start, bytes));
    at = start + bytes + (bytes % ALIGNMENT);
  }
  return [];
}

/** The metadata of a media file; empty for a file that has none or is damaged. */
export async function readTags(file: Blob): Promise<readonly Tag[]> {
  const read = blobReader(file),
    { size } = file,
    head = await read(0, Math.min(size, FORM_BYTES));
  if (head.length < FORM_BYTES) return [];
  const tagged = id3Bytes(head.subarray(0, ID3_HEADER_BYTES));
  if (tagged) return readId3(await read(0, Math.min(size, tagged)));
  const little = FORMS[fourText(head, 0)];
  if (little !== undefined) return chunkTags(read, size, little);
  return movieBox(read, size).then(readMovieTags, () => []);
}
