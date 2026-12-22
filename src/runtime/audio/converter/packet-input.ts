import { MP3, openPacketDecoder, type PacketDecoder } from "../codecs/mpeg-decoder";
import { bytesView } from "../files/audio-file-format";
import { AAC_PRIMING } from "../files/sample-reader";
import { queueFormat } from "../queue/audio-queue-format";

const AAC_LAYER_FRAMES = 1024;
/** The largest packets the standards allow: 6144 bits for a channel, and 320 kbit/s at 32 kHz. */
const AAC_CHANNEL_BYTES = 768;
const MP3_PACKET_BYTES = 1441;
/** AudioConverterPrimeInfo. */
const PRIME_INFO_BYTES = 8;
const TRAILING_AT = 4;
/** kConverterPrimeMethod_Normal and kConverterPrimeMethod_None. */
const PrimeMethod = { Normal: 1, None: 2 } as const;

/**
 * The compressed side of a converter: decodes packets and leaves out priming and remainder. What a
 * late decoder still holds at the end is part of the remainder, or comes after the last packet.
 */
export class PacketInput {
  readonly rate: number;
  readonly channels: number;
  /** The largest packet of the format. */
  readonly packetBytes: number;
  cookie: Uint8Array | undefined;
  primeMethod: number = PrimeMethod.Normal;
  #leading: number;
  #trailing = 0;
  /** Frames still to leave out at the start. */
  #skip: number;
  /** Frames to leave out before those, by which the decoder is late. */
  #late: number;
  /** Samples that are the remainder if no packet follows. */
  #held = new Float32Array();

  private constructor(
    readonly description: Uint8Array,
    private readonly decoder: PacketDecoder,
  ) {
    const format = queueFormat(description),
      mp3 = format.id === MP3;
    this.rate = format.rate;
    this.channels = format.channels;
    this.packetBytes = mp3 ? MP3_PACKET_BYTES : AAC_CHANNEL_BYTES * format.channels;
    this.#leading = mp3 ? 0 : (AAC_PRIMING * decoder.packetFrames) / AAC_LAYER_FRAMES;
    this.#skip = this.#leading;
    this.#late = decoder.delay;
  }
  /** Null when the description is not of packets that can be decoded here. */
  static async open(description: Uint8Array): Promise<PacketInput | null> {
    const decoder = await openPacketDecoder(queueFormat(description));
    return decoder && new PacketInput(description.slice(), decoder);
  }

  get packetFrames(): number {
    return this.decoder.packetFrames;
  }
  get #remainder(): number {
    return this.primeMethod === PrimeMethod.None ? 0 : this.#trailing;
  }
  /** Frames to keep back until more packets show that they are not of the remainder. */
  get #kept(): number {
    return Math.max(0, this.#remainder - this.decoder.delay);
  }
  /** The AudioConverterPrimeInfo in use. */
  get primeInfo(): Uint8Array {
    const info = new Uint8Array(PRIME_INFO_BYTES),
      view = bytesView(info);
    view.setUint32(0, this.#leading, true);
    view.setUint32(TRAILING_AT, this.#trailing, true);
    return info;
  }
  set primeInfo(info: Uint8Array) {
    const view = bytesView(info);
    this.#leading = view.getUint32(0, true);
    this.#trailing = view.getUint32(TRAILING_AT, true);
    this.#skip = this.#leading;
  }
  configure(cookie: Uint8Array): boolean {
    if (!this.decoder.configure(cookie)) return false;
    this.cookie = cookie.slice();
    return true;
  }
  reset(): void {
    this.decoder.reset();
    this.#skip = this.#leading;
    this.#late = this.decoder.delay;
    this.#held = new Float32Array();
  }
  close(): void {
    this.decoder.close();
  }

  /** The packets to ask for so that `frames` more frames come out. */
  packetsFor(frames: number): number {
    const skip = this.primeMethod === PrimeMethod.None ? 0 : this.#skip,
      missing = frames + skip + this.#late + this.#kept - this.#held.length / this.channels;
    return Math.max(1, Math.ceil(missing / this.packetFrames));
  }
  /** Decodes the next packets. Nothing comes out while they hold only priming. */
  decode(packets: readonly Uint8Array[]): Float64Array {
    return this.#take(
      packets.map((packet) => this.decoder.decode(packet)),
      this.#kept,
    );
  }
  /** The last frames of the stream, once. A packet after them starts another one. */
  finish(): Float64Array {
    const { delay } = this.decoder,
      rest = delay - this.#remainder;
    // Without a packet since the start, the decoder holds nothing.
    if (rest <= 0 || this.#late) return new Float64Array();
    const samples = this.#take([this.decoder.flush().subarray(0, rest * this.channels)], 0);
    this.decoder.reset();
    this.#late = delay;
    return samples;
  }
  #take(decoded: readonly Float32Array[], kept: number): Float64Array {
    const { channels } = this,
      parts = [this.#held, ...decoded],
      samples = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      samples.set(part, at);
      at += part.length;
    }
    if (this.primeMethod === PrimeMethod.None) this.#skip = 0;
    const frames = samples.length / channels,
      late = Math.min(this.#late, frames),
      skipped = late + Math.min(this.#skip, frames - late),
      end = Math.max(skipped, frames - kept);
    this.#late -= late;
    this.#skip -= skipped - late;
    this.#held = Float32Array.from(samples.subarray(end * channels));
    return samples.subarray(skipped * channels, end * channels);
  }
}
