import { ConversionStream, supportedMix } from "../../../audio/converter/stream";
import { decodeSamples, queueFormat } from "../../../audio/queue/audio-queue-format";
import type { QueueFormat } from "../../../audio/queue/audio-queue-format";
import type { MediaParts } from "../../media/media-functions";
import type { SampleBuffer } from "../../media/samples/sample-buffers";
import { earliestPresentation } from "../../media/samples/sample-timing";
import { AvError } from "../constants";
import { MediaFailure } from "../element";
import { ticksAt } from "../timeline/timeline";
import type { SoundTarget } from "./sound-targets";

const NON_INTERLEAVED = 32;
/** Sound that is late by more than this leaves a silence in the file. */
const GAP_SECONDS = 0.05;
const STEP_FRAMES = 0x4000;

const unusable = (): never => {
  throw new MediaFailure(AvError.InvalidSourceMedia, "The sample holds no sound that can be read");
};
/** The interleaved frames of a sample buffer. */
export function bufferFrames(
  { formats, blocks }: Pick<MediaParts, "formats" | "blocks">,
  buffer: SampleBuffer,
): { readonly format: QueueFormat; readonly samples: Float64Array } {
  const description = formats.get(buffer.format)?.audio?.description;
  if (!description || !buffer.data) return unusable();
  const format = queueFormat(description.bytes),
    planar = !!(format.flags & NON_INTERLEAVED),
    layout = planar ? { ...format, channels: 1, flags: format.flags & ~NON_INTERLEAVED } : format,
    bytes = blocks.read(buffer.data, 0, blocks.length(buffer.data)),
    decoded = bytes && decodeSamples(layout, bytes, null);
  if (!decoded) return unusable();
  if (!planar || format.channels === 1) return { format, samples: Float64Array.from(decoded) };
  const { channels } = format,
    frames = decoded.length / channels,
    samples = new Float64Array(decoded.length);
  for (let channel = 0; channel < channels; channel++)
    for (let frame = 0; frame < frames; frame++)
      samples[frame * channels + channel] = decoded[channel * frames + frame] ?? 0;
  return { format, samples };
}

/** Brings the sound of sample buffers to the format of a target and keeps it in step. */
export class SampleSound {
  #stream: ConversionStream | undefined;
  #shape = "";
  /** The next frame of the target on the app's clock. */
  #position: number | undefined;
  constructor(
    private readonly media: Pick<MediaParts, "formats" | "blocks">,
    readonly target: SoundTarget,
  ) {}
  async append(buffer: SampleBuffer): Promise<void> {
    const { target } = this,
      { format, samples } = bufferFrames(this.media, buffer),
      starts = ticksAt(earliestPresentation(buffer), Math.round(target.rate));
    this.#position ??= starts;
    const late = starts - this.#position;
    if (late > GAP_SECONDS * target.rate) await this.#write(this.#silence(late));
    if (!supportedMix(format.channels, target.channels)) unusable();
    const shape = `${format.rate}/${format.channels}`;
    if (!this.#stream || shape !== this.#shape) {
      this.#stream = new ConversionStream(
        format.rate,
        target.rate,
        format.channels,
        target.channels,
      );
      this.#shape = shape;
    }
    this.#stream.push(samples);
    for (;;) {
      const made = this.#stream.pull(STEP_FRAMES);
      if (!made.length) return;
      await this.#write(made);
    }
  }
  #silence = (frames: number): Float64Array => new Float64Array(frames * this.target.channels);
  async #write(samples: Float64Array): Promise<void> {
    const { target } = this,
      at = this.#position ?? 0;
    this.#position = at + samples.length / target.channels;
    await target.write(samples, at);
  }
}
