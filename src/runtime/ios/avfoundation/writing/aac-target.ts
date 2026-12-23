import { aacEntry } from "../container/writing/sound-entry";
import type { TimedSamples } from "../container/writing/timed-samples";
import type { AacSettings } from "../settings/sound-settings";
import { ticks } from "../timeline/timeline";
import { encoderDelay } from "./aac-delay";
import { AacEncoder, PACKET_FRAMES } from "./aac-encoder";
import type { AacPacket } from "./aac-encoder";
import type { SoundTarget } from "./sound-targets";

/** Sound that the browser compresses to AAC for a movie. */
export class AacTarget implements SoundTarget {
  readonly rate: number;
  readonly channels: number;
  #encoder: AacEncoder | undefined;
  #description = 0;
  #packets = 0;
  /** Where the first frame of the sound is, less what the encoder puts before it. */
  #start: number | undefined;
  private constructor(
    private readonly settings: AacSettings,
    private readonly samples: TimedSamples,
    private readonly delay: number,
  ) {
    this.rate = settings.rate;
    this.channels = settings.channels;
  }
  static async open(
    settings: AacSettings,
    samples: TimedSamples,
    drained: () => void,
  ): Promise<AacTarget> {
    const target = new AacTarget(settings, samples, await encoderDelay(settings));
    target.#encoder = await AacEncoder.open(settings, (packet) => target.#add(packet), drained);
    return target;
  }
  get ready(): boolean {
    return this.#encoder?.ready ?? false;
  }
  async write(samples: Float64Array, start: number): Promise<void> {
    this.#start ??= start - this.delay;
    await this.#encoder?.encode(samples);
  }
  finish = async (): Promise<void> => this.#encoder?.finish();
  close = (): void => this.#encoder?.close();

  #add({ bytes, config }: AacPacket): void {
    const { samples, settings } = this;
    if (config)
      this.#description = samples.track.describe(aacEntry(settings, config, settings.bitRate));
    const at = (this.#start ?? 0) + this.#packets++ * PACKET_FRAMES;
    samples.add({
      data: new Blob([bytes]),
      count: 1,
      presentation: ticks(at, Math.round(settings.rate)),
      duration: PACKET_FRAMES,
      key: true,
      description: this.#description,
    });
  }
}
