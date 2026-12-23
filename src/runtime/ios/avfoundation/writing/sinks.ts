import { fileHeader, fileTrailer, checkFormat } from "../../../audio/files/write/container";
import type { Container } from "../../../audio/files/audio-file-inspect";
import type { MediaParts } from "../../media/media-functions";
import type { SampleBuffer } from "../../media/samples/sample-buffers";
import { earliestPresentation } from "../../media/samples/sample-timing";
import type { Time } from "../../media/time/rational";
import { TrackFile } from "../container/writing/movie-file";
import type { TrackShape } from "../container/writing/movie-file";
import { TimedSamples } from "../container/writing/timed-samples";
import type { PcmOutput } from "../settings/pcm";
import type { PictureSettings } from "../settings/picture-settings";
import type { SoundSettings } from "../settings/sound-settings";
import { AacTarget } from "./aac-target";
import { FrameScaler } from "./buffer-pictures";
import { microseconds, PictureEncoder } from "./picture-encoder";
import { SampleSound } from "./sample-sound";
import { PcmTarget } from "./sound-targets";
import type { SoundTarget } from "./sound-targets";

/** How a track is described apart from its samples. */
export interface TrackLook {
  readonly video: boolean;
  /** The media clock that the app asks for, or zero. */
  readonly timescale: number;
  shape(): Omit<TrackShape, "timescale">;
}
/** Takes the sample buffers of one input. */
export interface InputSink {
  /** The track so far; undefined before the first sample or for a file without tracks. */
  readonly samples: TimedSamples | undefined;
  readonly ready: boolean;
  append(buffer: SampleBuffer): Promise<void>;
  finish(): Promise<void>;
  close(): void;
}

/** Encodes the pixel buffers of samples. */
export class PictureSink implements InputSink {
  readonly #scaler: FrameScaler;
  private constructor(
    private readonly media: MediaParts,
    settings: PictureSettings,
    readonly samples: TimedSamples,
    private readonly encoder: PictureEncoder,
  ) {
    this.#scaler = new FrameScaler(settings);
  }
  static async open(
    media: MediaParts,
    settings: PictureSettings,
    shape: TrackShape,
    drained: () => void,
  ): Promise<PictureSink> {
    const { width, height } = settings,
      samples = new TimedSamples(new TrackFile({ width, height, ...shape })),
      encoder = await PictureEncoder.open(settings, samples, drained);
    return new PictureSink(media, settings, samples, encoder);
  }
  get ready(): boolean {
    return this.encoder.ready;
  }
  append = (buffer: SampleBuffer): Promise<void> =>
    this.picture(buffer.image, earliestPresentation(buffer));
  async picture(image: number, time: Time): Promise<void> {
    const frame = await this.#scaler.buffer(this.media, image, microseconds(time));
    await this.encoder.encode(frame, time);
  }
  finish = (): Promise<void> => this.encoder.finish();
  close = (): void => this.encoder.close();
}

/** Converts the sound of samples for a track or a sound file. */
export class SoundSink implements InputSink {
  readonly #sound: SampleSound;
  constructor(
    media: MediaParts,
    private readonly target: SoundTarget,
    readonly samples: TimedSamples | undefined,
  ) {
    this.#sound = new SampleSound(media, target);
  }
  static async open(
    media: MediaParts,
    settings: SoundSettings,
    shape: Omit<TrackShape, "timescale">,
    drained: () => void,
  ): Promise<SoundSink> {
    const { samples, target } = await soundTrack(settings, shape, drained);
    return new SoundSink(media, target, samples);
  }
  get ready(): boolean {
    return this.target.ready;
  }
  append = (buffer: SampleBuffer): Promise<void> => this.#sound.append(buffer);
  finish = (): Promise<void> => this.target.finish();
  close = (): void => this.target.close();
  /** The whole file, where the sound does not go into a track. */
  file(type: string): Blob | undefined {
    return this.target instanceof SoundFileTarget ? this.target.file(type) : undefined;
  }
}

/** A new track that takes sound in the format of the settings. */
export async function soundTrack(
  settings: SoundSettings,
  shape: Omit<TrackShape, "timescale">,
  drained: () => void = () => undefined,
): Promise<{ readonly samples: TimedSamples; readonly target: SoundTarget }> {
  const { rate } = settings.kind === "pcm" ? settings.pcm : settings.aac,
    samples = new TimedSamples(new TrackFile({ ...shape, timescale: Math.round(rate) }));
  const target =
    settings.kind === "pcm"
      ? new PcmTarget(settings.pcm, samples)
      : await AacTarget.open(settings.aac, samples, drained);
  return { samples, target };
}

/** A WAVE, AIFF or Core Audio file with uncompressed sound. */
export class SoundFileTarget implements SoundTarget {
  readonly ready = true;
  readonly rate: number;
  readonly channels: number;
  readonly #parts: Blob[] = [];
  constructor(
    private readonly container: Container,
    private readonly output: PcmOutput,
  ) {
    checkFormat(container, output.format);
    this.rate = output.rate;
    this.channels = output.channels;
  }
  async write(samples: Float64Array): Promise<void> {
    this.#parts.push(new Blob([Uint8Array.from(this.output.encode(samples))]));
  }
  finish = (): Promise<void> => Promise.resolve();
  close = (): void => undefined;
  file(type: string): Blob {
    const { container } = this,
      { format } = this.output,
      dataSize = this.#parts.reduce((total, { size }) => total + size, 0),
      trailer = fileTrailer(container, [], dataSize),
      header = fileHeader({
        container,
        format,
        before: [],
        dataSize,
        packets: dataSize / format.packetBytes,
        trailing: trailer.length,
      });
    return new Blob([Uint8Array.from(header), ...this.#parts, Uint8Array.from(trailer)], { type });
  }
}
