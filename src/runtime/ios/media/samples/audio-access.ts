import { readDescription } from "../../../audio/files/audio-file-format";
import type { StreamFormat } from "../../../audio/files/audio-file-format";
import type { SampleParts } from "./creation-functions";
import { SampleStatus } from "./sample-buffers";
import type { SampleBuffer } from "./sample-buffers";

/** A sample buffer that holds audio, with its format. */
export interface Audio {
  readonly buffer: SampleBuffer;
  readonly format: StreamFormat;
}

/** The audio in a sample buffer, or the error that the audio functions report without it. */
export function audioOf({ samples, formats }: SampleParts, pointer: number): Audio | number {
  const buffer = samples.get(pointer);
  if (!buffer) return samples.absence(pointer);
  const description = formats.get(buffer.format)?.audio?.description;
  if (!description) return SampleStatus.InvalidMediaTypeForOperation;
  return { buffer, format: readDescription(description.bytes) };
}
/** The audio of a buffer whose bytes can be read. */
export function readableAudio(parts: SampleParts, pointer: number): Audio | number {
  const audio = audioOf(parts, pointer);
  if (typeof audio === "number") return audio;
  return audio.buffer.data && parts.samples.isReady(pointer) ? audio : SampleStatus.BufferNotReady;
}
