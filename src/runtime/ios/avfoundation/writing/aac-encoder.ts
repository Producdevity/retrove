import { AvError } from "../constants";
import { MediaFailure } from "../element";
import { CODEC_SILENCE_MS, Patience } from "../patience";
import type { AacSettings } from "../settings/sound-settings";
import { encodesSound } from "./encoder-trials";

const CODEC = "mp4a.40.2";
const MICROSECONDS = 1_000_000;
const MOST_WAITING = 32;
export const PACKET_FRAMES = 1024;

export interface AacPacket {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** The AudioSpecificConfig, with the first packet. */
  readonly config: Uint8Array | undefined;
}
const bytesOf = (source: AllowSharedBufferSource | undefined): Uint8Array | undefined => {
  if (!source) return undefined;
  return ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice()
    : new Uint8Array(source).slice();
};

/** The AAC encoder of the browser, if it has one for these settings. */
export class AacEncoder {
  readonly #encoder: AudioEncoder;
  readonly #waiting: (() => void)[] = [];
  #failure: Error | undefined;
  #frames = 0;
  #finishing = false;
  /** Runs while something waits for the encoder. */
  readonly #patience = new Patience(CODEC_SILENCE_MS, () =>
    this.#fail(new Error("The encoder does not answer")),
  );
  private constructor(
    private readonly settings: AacSettings,
    config: AudioEncoderConfig,
    output: (packet: AacPacket) => void,
    private readonly drained: () => void,
  ) {
    this.#encoder = new AudioEncoder({
      output: (chunk, metadata) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        output({ bytes, config: bytesOf(metadata?.decoderConfig?.description) });
        this.#wake();
      },
      error: (error) => this.#fail(error),
    });
    this.#encoder.configure(config);
  }
  /** The configuration of the browser's encoder; undefined if it has none for the settings. */
  static async configuration(settings: AacSettings): Promise<AudioEncoderConfig | undefined> {
    if (typeof AudioEncoder === "undefined") return undefined;
    const config: AudioEncoderConfig = {
      codec: CODEC,
      sampleRate: settings.rate,
      numberOfChannels: settings.channels,
      bitrate: settings.bitRate,
    };
    const { supported } = await AudioEncoder.isConfigSupported(config).catch(() => ({
      supported: false,
    }));
    return supported && (await encodesSound(config)) ? config : undefined;
  }
  static async open(
    settings: AacSettings,
    output: (packet: AacPacket) => void,
    drained: () => void = () => undefined,
  ): Promise<AacEncoder> {
    const config = await AacEncoder.configuration(settings);
    if (config) return new AacEncoder(settings, config, output, drained);
    throw new MediaFailure(AvError.EncoderNotFound, "The browser cannot encode AAC");
  }
  /** Also true once the encoder has failed, which the next sound reports. */
  get ready(): boolean {
    return !!this.#failure || this.#encoder.encodeQueueSize < MOST_WAITING;
  }
  async encode(samples: Float64Array): Promise<void> {
    const { rate, channels } = this.settings,
      frames = samples.length / channels;
    if (!frames) return;
    while (!this.ready) await this.#news();
    this.#check();
    const data = new AudioData({
      format: "f32",
      sampleRate: rate,
      numberOfChannels: channels,
      numberOfFrames: frames,
      timestamp: Math.round((this.#frames * MICROSECONDS) / rate),
      data: Float32Array.from(samples),
    });
    this.#frames += frames;
    try {
      this.#encoder.encode(data);
      this.#watch();
    } finally {
      data.close();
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
    while (this.#finishing && !this.#failure) await this.#news();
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
    if (!this.#failure && (this.#finishing || !this.ready)) this.#patience.start();
    else this.#patience.stop();
  }
  #wake(): void {
    this.#watch();
    for (const resolve of this.#waiting.splice(0)) resolve();
    this.drained();
  }
}
