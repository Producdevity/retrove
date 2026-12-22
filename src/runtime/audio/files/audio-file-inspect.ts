import { compressedFileType, decodedAudioFile, MAX_COMPRESSED_BYTES } from "./decoded";
import type { AudioDecode } from "./decoded";
import { parseAacConfig } from "../codecs/aac-config";
import { AAC } from "../codecs/mpeg-decoder";
import { AudioFileError, AudioFileStatus } from "./types";
import type { AudioFileRecord, ChunkPlace } from "./types";
import { aiffFormat, COMMON_BYTES, COMPRESSED_COMMON_BYTES } from "./aiff";
import {
  bytesView,
  cafFormat,
  formatList,
  fourText,
  tag,
  UNSUPPORTED_TYPE,
  waveFormat,
} from "./audio-file-format";
import type { StreamFormat } from "./audio-file-format";
import { fileProperties, packetLayout, packetTable } from "./audio-file-packets";
import type { PacketTable, ReadBytes } from "./audio-file-packets";
import { frameFile } from "./packets/frame-file";
import { mp4File } from "./packets/mp4-file";
import { aacFormats } from "./packets/packet-record";

const DECODE_RATE = 44100;
const MPEG4 = tag("m4af");
export const HEADER_BYTES = 12;
const CAF_CHUNK = 12;
const IFF_CHUNK = 8;
const CAF_HEADER = 8;
const CAF_DESC_BYTES = 32;
const WAVE_FMT_BYTES = 16;
const PAKT_HEADER = 24;
const PAKT_MAX = 0x4000000;
const PAKT_PACKETS_MAX = 0x1000000;
const COOKIE_MAX = 0x100000;
const NO_PACKETS = BigInt(0);
/** CAF sound data starts after an edit count, AIFF sound data after an offset and a block size. */
const DATA_SKIP = { caff: 4, WAVE: 0, AIFF: 8, AIFC: 8 } as const;
const SIZE_AT = 4;
const FORM_TYPE_AT = 8;
const PAKT_VALID_AT = 8;
const IFF_ALIGNMENT = 2;

/** The chunked containers this file reads, by their AudioFileTypeID text. */
export type Container = keyof typeof DATA_SKIP;
export interface ScanState {
  format: StreamFormat | undefined;
  dataAt: number | undefined;
  dataSize: number;
  cookie: Uint8Array | undefined;
  table: PacketTable | undefined;
  /** Every chunk but the sound data, for the user data calls. */
  chunks: ChunkPlace[];
}
interface Chunk {
  container: Container;
  name: string;
  at: number;
  size: number;
}

const isData = (container: Container, name: string): boolean =>
  name === (container === "AIFF" || container === "AIFC" ? "SSND" : "data");

function fail(code: number): never {
  throw new AudioFileError(code);
}
const browserDecode: AudioDecode = (bytes) =>
  new OfflineAudioContext(1, 1, DECODE_RATE).decodeAudioData(Uint8Array.from(bytes).buffer);

async function chunkFormat(chunk: Chunk, read: ReadBytes): Promise<StreamFormat | undefined> {
  const { container, name, at, size } = chunk;
  const head = async (bytes: number) => {
    if (size < bytes) fail(AudioFileStatus.Invalid);
    return bytesView(await read(at, bytes));
  };
  if (container === "caff")
    return name === "desc" ? cafFormat(await head(CAF_DESC_BYTES)) : undefined;
  if (container === "WAVE")
    return name === "fmt " ? waveFormat(await head(WAVE_FMT_BYTES)) : undefined;
  if (name !== "COMM") return undefined;
  return aiffFormat(await head(container === "AIFC" ? COMPRESSED_COMMON_BYTES : COMMON_BYTES));
}

async function scanChunk(state: ScanState, chunk: Chunk, read: ReadBytes): Promise<void> {
  const { container, name, at, size } = chunk,
    caf = container === "caff";
  state.format = (await chunkFormat(chunk, read)) ?? state.format;
  if (isData(container, name)) {
    const skip = DATA_SKIP[container];
    if (size < skip) fail(AudioFileStatus.Invalid);
    state.dataAt = at + skip;
    state.dataSize = size - skip;
  } else if (caf && name === "kuki") {
    if (size > COOKIE_MAX) fail(AudioFileStatus.Invalid);
    state.cookie = await read(at, size);
  } else if (caf && name === "pakt") {
    if (size < PAKT_HEADER || size > PAKT_MAX) fail(AudioFileStatus.Invalid);
    const header = bytesView(await read(at, PAKT_HEADER)),
      count = Number(header.getBigInt64(0)),
      valid = header.getBigInt64(PAKT_VALID_AT);
    if (count < 0 || count > PAKT_PACKETS_MAX || valid < NO_PACKETS) fail(AudioFileStatus.Invalid);
    state.table = packetTable(header, at + PAKT_HEADER, size - PAKT_HEADER, count, valid);
  }
}

/**
 * Reads the chunks of a file. A stream has an infinite `size` and ends the scan at its sound data,
 * because what follows has not arrived.
 */
export async function scanChunks(
  read: ReadBytes,
  size: number,
  container: Container,
): Promise<ScanState> {
  const state: ScanState = {
    format: undefined,
    dataAt: undefined,
    dataSize: 0,
    cookie: undefined,
    table: undefined,
    chunks: [],
  };
  const caf = container === "caff",
    little = container === "WAVE",
    headerBytes = caf ? CAF_CHUNK : IFF_CHUNK;
  let at = caf ? CAF_HEADER : HEADER_BYTES;
  while (at + headerBytes <= size) {
    const header = await read(at, headerBytes),
      view = bytesView(header),
      name = fourText(header, 0);
    at += header.length;
    let length = caf ? Number(view.getBigInt64(SIZE_AT)) : view.getUint32(SIZE_AT, little);
    if (caf && name === "data" && length === -1) length = size - at;
    if (length < 0 || length > size - at) fail(AudioFileStatus.Invalid);
    if (Number.isFinite(length) && !Number.isSafeInteger(length)) fail(AudioFileStatus.Invalid);
    await scanChunk(state, { container, name, at, size: length }, read);
    if (!isData(container, name)) state.chunks.push({ name: tag(name), at, size: length });
    if (size === Infinity && state.dataAt !== undefined) break;
    at += length + (!caf && length % IFF_ALIGNMENT === 1 ? 1 : 0);
  }
  return state;
}

/** The chunked container that `head`, the first 12 bytes of a file, starts. */
export function containerOf(head: Uint8Array): Container | undefined {
  const kind = fourText(head, 0),
    form = fourText(head, FORM_TYPE_AT);
  if (kind === "caff") return kind;
  if (kind === "RIFF" && form === "WAVE") return form;
  if (kind === "FORM" && (form === "AIFF" || form === "AIFC")) return form;
  return undefined;
}

async function inspectLinear(
  read: ReadBytes,
  size: number,
  container: Container,
): Promise<AudioFileRecord> {
  const { format, dataAt, dataSize, cookie, table, chunks } = await scanChunks(
    read,
    size,
    container,
  );
  if (
    !format ||
    dataAt === undefined ||
    !Number.isFinite(format.rate) ||
    format.rate <= 0 ||
    !format.channels
  )
    fail(AudioFileStatus.Invalid);
  const named = (name: number) => chunks.filter((chunk) => chunk.name === name),
    readChunk = (name: number, index: number) => {
      const chunk = named(name)[index];
      return Promise.resolve(chunk && read(chunk.at, chunk.size));
    };
  const layout = await packetLayout(read, format, table, dataSize),
    props = fileProperties(container, format, dataSize, dataAt, layout, table, cookie);
  const config = format.format === AAC && cookie ? parseAacConfig(cookie) : null;
  if (config) props.set(tag("flst"), formatList(aacFormats(config)));
  return {
    props,
    dataAt,
    dataSize,
    count: layout.count,
    packetBytes: format.packetBytes,
    ...(layout.offsets ? { offsets: layout.offsets } : {}),
    ...(layout.frames ? { frames: layout.frames } : {}),
    chunks: { count: (name) => named(name).length, read: readChunk },
    read,
  };
}

export async function inspectAudioFile(
  read: ReadBytes,
  size: number,
  decode: AudioDecode = browserDecode,
): Promise<AudioFileRecord> {
  if (size < HEADER_BYTES) fail(UNSUPPORTED_TYPE);
  const head = await read(0, HEADER_BYTES),
    container = containerOf(head);
  if (container) return inspectLinear(read, size, container);
  const type = compressedFileType(head);
  if (type === undefined) fail(UNSUPPORTED_TYPE);
  const packets = type === MPEG4 ? await mp4File(read, size, head) : await frameFile(read, size);
  if (packets) return packets;
  // Other codecs, such as Apple Lossless, play only where the browser decodes the whole file.
  if (size > MAX_COMPRESSED_BYTES) fail(UNSUPPORTED_TYPE);
  return decodedAudioFile(await read(0, size), type, decode);
}
