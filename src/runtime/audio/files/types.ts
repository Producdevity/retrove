import type { GuestArguments } from "../../ios/objc/host";
export const AudioFileStatus = {
  Parameter: -50,
  Memory: -108,
  NotOpen: -38,
  EndOfFile: -39,
  Position: -40,
  NotFound: -43,
  IO: -36,
  Invalid: 0x6474613f,
  Operation: 0x6f703f3f,
  Permissions: 0x70726d3f,
  NotOptimized: 0x6f70746d,
} as const;
export const AUDIO_READ_CHUNK_BYTES = 65536;
export interface AudioSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
  close?(): Promise<void>;
}
export interface ChunkPlace {
  readonly name: number;
  readonly at: number;
  readonly size: number;
}
/** The chunks of a file that are not its sound data, by four-character code. */
export interface FileChunks {
  count(name: number): number;
  read(name: number, index: number): Promise<Uint8Array | undefined>;
}
/** What a file opened for writing adds to its record. */
export interface FileWriter {
  writeBytes(offset: number, bytes: Uint8Array): Promise<void>;
  writePackets(first: number, bytes: Uint8Array, packets: readonly PacketBytes[]): Promise<void>;
  optimize(): Promise<void>;
  /** Writes what is still pending, so that the bytes in the file match the record. */
  flush(): Promise<void>;
  setProperty(id: number, value: Uint8Array): number;
  setChunk(name: number, index: number, data: Uint8Array | null): number;
}
export interface PacketBytes {
  readonly bytes: number;
  readonly frames: number;
}
export interface AudioFileRecord {
  props: ReadonlyMap<number, Uint8Array>;
  dataAt: number;
  dataSize: number;
  count: number;
  packetBytes: number;
  /** Where each packet of varying size starts, and the last one ends, with nothing between them. */
  offsets?: ArrayLike<number> | undefined;
  /** Where each packet starts in the file, when something does lie between them. */
  starts?: ArrayLike<number> | undefined;
  frames?: ArrayLike<number> | undefined;
  read(offset: number, length: number): Promise<Uint8Array>;
  close?: () => Promise<void>;
  /** Absent for formats without chunks. */
  chunks?: FileChunks;
  writer?: FileWriter;
}
export type AudioFileImport = (args: GuestArguments) => number | Promise<number>;
export class AudioFileError extends Error {
  constructor(readonly osStatus: number) {
    super("AudioFile OSStatus " + osStatus);
  }
}
export function audioStatus(error: unknown): number | undefined {
  return typeof error === "object" &&
    error !== null &&
    "osStatus" in error &&
    typeof error.osStatus === "number"
    ? error.osStatus
    : undefined;
}
