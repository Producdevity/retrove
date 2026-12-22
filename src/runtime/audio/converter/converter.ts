import { tag } from "../files/audio-file-format";
import { decodeFrames, encodeFrames, type PcmLayout } from "./format";
import { PacketInput } from "./packet-input";
import { ConversionStream, mixChannels } from "./stream";

/** kAudioConverterQuality_Medium and kAudioConverterSampleRateConverterComplexity_Normal. */
const DEFAULT_QUALITY = 0x40;
const DEFAULT_COMPLEXITY = tag("norm");

export interface PulledInput {
  readonly status: number;
  /** Interleaved samples at the input channel count; empty when the source has no more. */
  readonly samples: Float64Array;
}
export type InputSource = (frames: number) => Promise<PulledInput>;
export interface Filled {
  readonly status: number;
  readonly frames: number;
  readonly samples: Float64Array;
}

/** One AudioConverter: PCM or packets to PCM, and the state of its sample-rate converter. */
export class Converter {
  readonly #stream: ConversionStream;
  quality = DEFAULT_QUALITY;
  complexity = DEFAULT_COMPLEXITY;
  constructor(
    readonly input: PcmLayout | PacketInput,
    readonly output: PcmLayout,
  ) {
    this.#stream = new ConversionStream(input.rate, output.rate, input.channels, output.channels);
  }

  get changesRate(): boolean {
    return this.input.rate !== this.output.rate;
  }
  reset(): void {
    this.#stream.reset();
    if (this.input instanceof PacketInput) this.input.reset();
  }
  close(): void {
    if (this.input instanceof PacketInput) this.input.close();
  }

  /** Converts whole frames at an unchanged rate, with no state. */
  convertFrames(from: PcmLayout, buffers: readonly Uint8Array[], frames: number): Uint8Array[] {
    const samples = decodeFrames(from, buffers, frames);
    return encodeFrames(this.output, mixChannels(samples, from.channels, this.output.channels));
  }

  /** Pulls input from `source` until `limit` output frames exist, the source ends or it fails. */
  async fill(limit: number, source: InputSource): Promise<Filled> {
    const stream = this.#stream,
      parts: Float64Array[] = [];
    let frames = 0,
      status = 0;
    while (frames < limit) {
      const part = stream.pull(limit - frames);
      parts.push(part);
      frames += part.length / stream.outputChannels;
      if (frames >= limit) break;
      const pulled = await source(stream.missing(limit - frames));
      if (pulled.status) {
        status = pulled.status;
        break;
      }
      if (!pulled.samples.length) break;
      stream.push(pulled.samples);
    }
    const samples = new Float64Array(frames * stream.outputChannels);
    let at = 0;
    for (const part of parts) {
      samples.set(part, at);
      at += part.length;
    }
    return { status, frames, samples };
  }
}
