import { encodeFrames, type PcmLayout } from "../../converter/format";
import { IMA4Decoder, IMA4_PACKET_FRAMES } from "../ima4";
import { openPacketDecoder } from "../mpeg-decoder";
import type { PacketDecoder, PacketFormat } from "../mpeg-decoder";
import { IMA4 } from "../../queue/audio-queue-format";

/** AudioCodecProduceOutputPacketStatus. */
export const Produced = { Success: 2, SuccessHasMore: 3, NeedsMoreInput: 4, AtEnd: 5 } as const;

function imaDecoder(channels: number): PacketDecoder {
  let decoder = new IMA4Decoder(channels);
  return {
    channels,
    packetFrames: IMA4_PACKET_FRAMES,
    delay: 0,
    decode: (packet) => decoder.decode(packet) ?? new Float32Array(IMA4_PACKET_FRAMES * channels),
    configure: () => true,
    flush: () => new Float32Array(),
    reset: () => void (decoder = new IMA4Decoder(channels)),
    close: () => undefined,
  };
}
/** The decoder a codec component has for `format`, or null when it cannot decode it. */
export async function openDecoder(
  format: PacketFormat,
  cookie: Uint8Array | undefined,
): Promise<PacketDecoder | null> {
  return format.id === IMA4 ? imaDecoder(format.channels) : openPacketDecoder(format, cookie);
}

/** The packets and samples between the input and the output of an AudioCodec. */
export class CodecStream {
  #packets: Uint8Array[] = [];
  #samples = new Float32Array();
  /** Frames still to leave out, by which this decoder is later than Core Audio's. */
  #late: number;
  #ending = false;
  #flushed = false;

  constructor(
    readonly decoder: PacketDecoder,
    readonly input: Uint8Array,
    readonly output: PcmLayout,
    readonly cookie: Uint8Array | undefined,
  ) {
    this.#late = decoder.delay;
  }
  get inputBytes(): number {
    return this.#packets.reduce((sum, packet) => sum + packet.length, 0);
  }
  append(packet: Uint8Array): void {
    this.#packets.push(packet.slice());
  }
  /** No more packets come: what the decoder holds back is the end of the stream. */
  end(): void {
    this.#ending = true;
  }
  reset(): void {
    this.decoder.reset();
    this.#packets = [];
    this.#samples = new Float32Array();
    this.#late = this.decoder.delay;
    this.#ending = false;
    this.#flushed = false;
  }
  close(): void {
    this.decoder.close();
  }

  /** Up to `limit` frames as the bytes of each output buffer. */
  produce(limit: number): { frames: number; buffers: Uint8Array[]; status: number } {
    const { channels } = this.output;
    while (this.#samples.length < limit * channels && this.#decode());
    const frames = Math.min(limit, this.#samples.length / channels),
      buffers = encodeFrames(
        this.output,
        Float64Array.from(this.#samples.subarray(0, frames * channels)),
      );
    this.#samples = this.#samples.slice(frames * channels);
    return { frames, buffers, status: this.#status(frames === limit) };
  }

  #status(full: boolean): number {
    if (this.#samples.length || this.#packets.length) return Produced.SuccessHasMore;
    if (this.#ending && this.#flushed) return Produced.AtEnd;
    return full ? Produced.Success : Produced.NeedsMoreInput;
  }
  /** Decodes one more packet, or the end of the stream; false when there is nothing left. */
  #decode(): boolean {
    const packet = this.#packets.shift();
    if (packet) {
      const decoded = this.decoder.decode(packet),
        { channels } = this.output,
        skipped = Math.min(this.#late, decoded.length / channels);
      this.#late -= skipped;
      this.#keep(decoded.subarray(skipped * channels));
      return true;
    }
    if (!this.#ending || this.#flushed) return false;
    this.#flushed = true;
    this.#keep(this.decoder.flush());
    return true;
  }
  #keep(decoded: Float32Array): void {
    const samples = new Float32Array(this.#samples.length + decoded.length);
    samples.set(this.#samples);
    samples.set(decoded, this.#samples.length);
    this.#samples = samples;
  }
}
