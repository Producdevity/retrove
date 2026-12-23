import { LINEAR_PCM } from "../../../audio/files/audio-file-format";
import type { MediaParts } from "../../media/media-functions";
import type { ProcessingTaps, TapAudio } from "../../media/taps/processing-taps";
import { TapFlag } from "../../media/taps/processing-taps";
import type { SoundProcess } from "../sound/mixer";
import type { AvHost } from "../host";
import { ticks } from "../timeline/timeline";

/** Frames that the app's function gets at a time, as on a device. */
const TAP_FRAMES = 4096;
const SAMPLE_BYTES = Float32Array.BYTES_PER_ELEMENT;
const BITS_PER_BYTE = 8;
/** Packed 32-bit floats with a buffer for each channel. */
const PLANAR_FLOAT = 0x29;

interface TapFormat {
  readonly rate: number;
  readonly channels: number;
  /** The frame after the last one of the sound. */
  readonly end: number;
}

/** Sends the sound of a track through the app's MTAudioProcessingTap. */
class TapSound implements SoundProcess {
  #started = false;
  constructor(
    private readonly host: Pick<AvHost, "release">,
    private readonly taps: ProcessingTaps,
    private readonly tap: number,
    private readonly format: TapFormat,
  ) {}
  get afterVolume(): boolean {
    return this.taps.isPostEffects(this.tap);
  }
  async run(samples: Float64Array, start: number): Promise<Float64Array> {
    const { channels } = this.format,
      total = samples.length / channels,
      output = new Float64Array(samples.length);
    for (let at = 0; at < total; at += TAP_FRAMES) {
      const count = Math.min(TAP_FRAMES, total - at),
        piece = samples.subarray(at * channels, (at + count) * channels);
      this.#place(output, at, await this.#piece(piece, start + at));
    }
    return output;
  }
  async close(): Promise<void> {
    await this.taps.unprepare(this.tap);
    await this.host.release(this.tap);
  }

  async #piece(samples: Float64Array, start: number): Promise<TapAudio | undefined> {
    const { rate, channels, end } = this.format,
      total = samples.length / channels,
      flags =
        (this.#started ? 0 : TapFlag.StartOfStream) |
        (start + total >= end ? TapFlag.EndOfStream : 0);
    this.#started = true;
    let taken = 0;
    return this.taps.process(
      this.tap,
      total,
      (wanted) => {
        const first = taken,
          frames = Math.min(wanted, total - first);
        taken += frames;
        const buffers = Array.from({ length: channels }, (_, channel) => {
          const values = Float32Array.from(
            { length: frames },
            (__, frame) => samples[(first + frame) * channels + channel] ?? 0,
          );
          return new Uint8Array(values.buffer);
        });
        const range = { start: ticks(start + first, rate), duration: ticks(frames, rate) };
        return { buffers, frames, flags, range };
      },
      flags,
    );
  }
  #place(output: Float64Array, at: number, audio: TapAudio | undefined): void {
    const { channels } = this.format;
    audio?.buffers.forEach((bytes, channel) => {
      const values = new Float32Array(Uint8Array.from(bytes).buffer);
      values.forEach((value, frame) => (output[(at + frame) * channels + channel] = value));
    });
  }
}

/** The tap of a track, ready for sound of a format; undefined without one. */
export async function tapSound(
  host: Pick<AvHost, "retain" | "release">,
  media: MediaParts,
  tap: number,
  format: TapFormat,
): Promise<SoundProcess | undefined> {
  if (!tap) return undefined;
  const taps = await media.taps.get(),
    description = {
      format: LINEAR_PCM,
      rate: format.rate,
      flags: PLANAR_FLOAT,
      packetBytes: SAMPLE_BYTES,
      packetFrames: 1,
      frameBytes: SAMPLE_BYTES,
      channels: format.channels,
      bits: SAMPLE_BYTES * BITS_PER_BYTE,
    };
  if (!taps.exists(tap)) return undefined;
  host.retain(tap);
  if (await taps.prepare(tap, description, TAP_FRAMES))
    return new TapSound(host, taps, tap, format);
  await host.release(tap);
  return undefined;
}
