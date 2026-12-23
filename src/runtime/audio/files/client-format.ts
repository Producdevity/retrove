import { pcmCodec, queueFormat, validFormat } from "../queue/audio-queue-format";
import type { PcmCodec, QueueFormat } from "../queue/audio-queue-format";
import { parseStream } from "../units/audio-stream";
import type { ClientStream } from "./extended-conversion";
import type { SampleReader } from "./sample-reader";
import type { AudioFileRecord } from "./types";

export const ExtendedStatus = {
  InvalidProperty: -66561,
  InvalidPropertySize: -66562,
  NonPCMClientFormat: -66563,
  InvalidOperationOrder: -66565,
  InvalidDataFormat: -66566,
  InvalidSeek: -66568,
} as const;
export const BufferList = { First: 4, Stride: 12, ByteSize: 4, Data: 8 } as const;
const NON_INTERLEAVED = 32;

export interface ClientFormat {
  readonly description: Uint8Array;
  readonly format: QueueFormat;
  readonly codec: PcmCodec;
  readonly planar: boolean;
}
/** Where the frames of a file open for writing go. */
export interface ExtendedOutput {
  /** File frames written. */
  readonly frames: number;
  /** Takes a new client format, or returns why it cannot be converted to the file's. */
  setClient(client: ClientFormat): number;
  finish(): Promise<void>;
}
export interface ExtendedFile {
  readonly record: AudioFileRecord;
  readonly reader: SampleReader | undefined;
  readonly stream: ClientStream | undefined;
  readonly output?: ExtendedOutput;
  /** The app opened the audio file and closes it. */
  readonly wrapped?: boolean;
  client: ClientFormat | undefined;
}
/** The open ExtAudioFileRefs. */
export interface ExtendedRegistry {
  add(file: ExtendedFile): number;
  find(handle: number): ExtendedFile | undefined;
}

/** Fixed-point samples such as the 8.24 ones of audio units, which pcmCodec leaves out. */
function fixedCodec(description: Uint8Array): PcmCodec | undefined {
  const format = parseStream(description);
  if (!format) return undefined;
  return {
    get: (view, at) => format.sample(view, at),
    set: (view, at, value) => format.store(view, at, value),
  };
}
export function clientFormat(description: Uint8Array): ClientFormat | undefined {
  const format = queueFormat(description),
    planar = (format.flags & NON_INTERLEAVED) !== 0;
  const codec =
    pcmCodec({
      ...format,
      flags: format.flags & ~NON_INTERLEAVED,
      channels: planar ? 1 : format.channels,
    }) ?? fixedCodec(description);
  return codec && validFormat(format) ? { description, format, codec, planar } : undefined;
}
