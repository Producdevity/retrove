import { AvError } from "../constants";
import { box, halves, text } from "../container/writing/boxes";
import type { TimedSamples } from "../container/writing/timed-samples";
import { MediaFailure } from "../element";
import { CODEC_SILENCE_MS, Patience } from "../patience";
import type { PictureSettings } from "../settings/picture-settings";
import type { Time } from "../../media/time/rational";
import { encodesPictures, MOST_WAITING } from "./encoder-trials";
import { visualEntry } from "./visual-entry";
import { secondsOfTime } from "../../media/core-media-time";

const MICROSECONDS = 1_000_000;
/** Pictures that wait in the encoder before an input stops asking for more. */
const FULL_RANGE = 0x80;
/** The numbers of ISO/IEC 23001-8 for the names that WebCodecs gives colors. */
const Colors: Readonly<Record<string, number>> = {
  bt709: 1,
  bt470bg: 5,
  smpte170m: 6,
  "iec61966-2-1": 13,
};
const UNKNOWN_COLOR = 2;

function colorBox({ primaries, transfer, matrix, fullRange }: VideoColorSpaceInit): Uint8Array {
  const code = (name: string | null | undefined): number => Colors[name ?? ""] ?? UNKNOWN_COLOR;
  return box(
    "colr",
    text("nclx"),
    halves(code(primaries), code(transfer), code(matrix)),
    Uint8Array.of(fullRange ? FULL_RANGE : 0),
  );
}
const bytesOf = (source: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source);

/** Turns pictures into H.264 samples of a track. */
export class PictureEncoder {
  readonly #encoder: VideoEncoder;
  /** The exact times of the pictures in the encoder, by the microseconds it knows them by. */
  readonly #times = new Map<number, Time>();
  readonly #waiting: (() => void)[] = [];
  #description = 0;
  #sinceKey = Infinity;
  #keyTime = -Infinity;
  #failure: Error | undefined;
  #finishing = false;
  /** Runs while something waits for the encoder. */
  readonly #patience = new Patience(CODEC_SILENCE_MS, () =>
    this.#fail(new Error("The encoder does not answer")),
  );

  private constructor(
    private readonly settings: PictureSettings,
    config: VideoEncoderConfig,
    private readonly samples: TimedSamples,
    private readonly drained: () => void,
  ) {
    this.#encoder = new VideoEncoder({
      output: (chunk, metadata) => this.#add(chunk, metadata?.decoderConfig),
      error: (error) => this.#fail(error),
    });
    this.#encoder.configure(config);
  }

  /**
   * The first of the settings' codecs that the browser really encodes, or undefined. All are tried
   * at the same time, as each silent one takes a while.
   */
  static async configuration(settings: PictureSettings): Promise<VideoEncoderConfig | undefined> {
    if (typeof VideoEncoder === "undefined") return undefined;
    const configs = settings.codecs.map(async (codec) => {
      const config: VideoEncoderConfig = {
        codec,
        width: settings.width,
        height: settings.height,
        bitrate: settings.bitRate,
        framerate: settings.frameRate,
        avc: { format: "avc" },
      };
      const { supported } = await VideoEncoder.isConfigSupported(config).catch(() => ({
        supported: false,
      }));
      return supported && (await encodesPictures(codec)) ? config : undefined;
    });
    for (const config of configs) {
      const works = await config;
      if (works) return works;
    }
    return undefined;
  }
  static async open(
    settings: PictureSettings,
    samples: TimedSamples,
    drained: () => void = () => undefined,
  ): Promise<PictureEncoder> {
    const config = await PictureEncoder.configuration(settings);
    if (config) return new PictureEncoder(settings, config, samples, drained);
    throw new MediaFailure(
      AvError.EncoderNotFound,
      `The browser cannot encode H.264 of ${settings.width} by ${settings.height} pixels`,
    );
  }

  /** Also true once the encoder has failed, which the next picture reports. */
  get ready(): boolean {
    return !!this.#failure || this.#times.size < MOST_WAITING;
  }
  /** Waits while the encoder is behind, then encodes a picture and closes it. */
  async encode(frame: VideoFrame, time: Time): Promise<void> {
    while (!this.ready) await this.#news();
    const seconds = secondsOfTime(time),
      { keyFrames, keySeconds } = this.settings;
    const keyFrame = ++this.#sinceKey >= keyFrames || seconds - this.#keyTime >= keySeconds;
    if (keyFrame) {
      this.#sinceKey = 0;
      this.#keyTime = seconds;
    }
    this.#times.set(frame.timestamp, time);
    try {
      this.#check();
      this.#encoder.encode(frame, { keyFrame });
      this.#watch();
    } finally {
      frame.close();
    }
  }
  async finish(): Promise<void> {
    this.#check();
    this.#finishing = true;
    this.#watch();
    this.#encoder.flush().then(
      () => {
        this.#finishing = false;
        this.#wake();
      },
      (error: unknown) => this.#fail(error instanceof Error ? error : new Error(String(error))),
    );
    // Some encoders give out every picture and still never say that they are done.
    while (this.#finishing && this.#times.size && !this.#failure) await this.#news();
    this.#check();
    this.close();
  }
  close(): void {
    if (this.#encoder.state !== "closed") this.#encoder.close();
    this.#fail(new Error("The encoder is closed"));
  }

  #check(): void {
    if (this.#failure) throw new MediaFailure(AvError.Unknown, this.#failure.message);
  }
  #fail(error: Error): void {
    this.#failure ??= error;
    this.#wake();
  }
  #news(): Promise<void> {
    return new Promise((resolve) => this.#waiting.push(resolve));
  }
  #watch(): void {
    if (this.#times.size && !this.#failure && (this.#finishing || !this.ready))
      this.#patience.start();
    else this.#patience.stop();
  }
  #wake(): void {
    this.#watch();
    for (const resolve of this.#waiting.splice(0)) resolve();
    this.drained();
  }
  #add(chunk: EncodedVideoChunk, config: VideoDecoderConfig | undefined): void {
    const { track } = this.samples;
    if (config?.description) {
      const boxes = [box("avcC", bytesOf(config.description))];
      if (config.colorSpace) boxes.push(colorBox(config.colorSpace));
      this.#description = track.describe(visualEntry("avc1", this.settings, ...boxes));
    }
    const bytes = new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    const presentation = this.#times.get(chunk.timestamp);
    this.#times.delete(chunk.timestamp);
    if (presentation)
      this.samples.add({
        data: new Blob([bytes]),
        count: 1,
        presentation,
        duration: undefined,
        key: chunk.type === "key",
        description: this.#description,
      });
    this.#wake();
  }
}
export const microseconds = (time: Time): number => Math.round(secondsOfTime(time) * MICROSECONDS);
