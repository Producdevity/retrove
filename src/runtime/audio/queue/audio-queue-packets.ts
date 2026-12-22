import type { PacketDecoder } from "../codecs/mpeg-decoder";
import type { QueueItem } from "./audio-queue-state";

/** Packets decoded at a time, less than a second of audio, so that a long buffer costs little. */
const PART_PACKETS = 32;

/** The frames of a buffer that play, after `silence` more. */
export interface Kept {
  readonly start: number;
  readonly frames: number;
  readonly silence: number;
}
/** Decoded frames, counted from the first packet of a buffer. */
interface Span {
  readonly from: number;
  readonly to: number;
}
const NONE: Span = { from: 0, to: 0 };

const within = ({ from, to }: Span, start: number, end: number): Span => {
  const first = Math.max(from, start);
  return { from: first, to: Math.max(first, Math.min(to, end)) };
};
const frameCount = ({ from, to }: Span): number => to - from;

/**
 * The compressed buffers of a queue as one stream. The decoder is late, so the end of a buffer comes
 * out of it with the next buffer's packets, and plays with those.
 */
export class PacketStream {
  #fresh = true;
  /** What earlier buffers still have to play of the packets that come next. */
  #owed = NONE;
  constructor(private readonly decoder: PacketDecoder) {}

  get packetFrames(): number {
    return this.decoder.packetFrames;
  }
  configure(cookie: Uint8Array): boolean {
    return this.decoder.configure(cookie);
  }
  /** Drops what is left of the stream. The next buffer starts a new one. */
  restart(): void {
    this.#fresh = true;
    this.#owed = NONE;
  }
  close(): void {
    this.decoder.close();
  }

  /**
   * The parts a buffer of packets plays in. Each is decoded when it is due, in the order of the
   * queue. The guest gets the buffer back after the last.
   */
  items(buffer: number, packets: readonly Uint8Array[], kept: Kept): QueueItem[] {
    const { packetFrames, delay } = this.decoder,
      total = packets.length * packetFrames,
      late = { from: kept.start + delay, to: kept.start + delay + kept.frames },
      owed = this.#owed,
      fresh = this.#fresh,
      items: QueueItem[] = [];
    for (let first = 0; first < packets.length; first += PART_PACKETS) {
      const part = packets.slice(first, first + PART_PACKETS),
        start = first * packetFrames,
        end = start + part.length * packetFrames,
        spans = [within(owed, start, end), within(late, start, end)] as const,
        silence = first ? 0 : kept.silence;
      items.push({
        p: buffer,
        frames: frameCount(spans[0]) + silence + frameCount(spans[1]),
        last: end === total,
        pos: 0,
        samples: this.#once(() => {
          if (fresh && !first) this.decoder.reset();
          return this.#decode(part, start, spans, silence);
        }),
      });
    }
    this.#fresh = false;
    this.#owed = { from: Math.max(0, late.from - total), to: Math.max(0, late.to - total) };
    return items;
  }
  /** Ends the stream: what the decoder still holds plays after the queued buffers. */
  finish(): QueueItem[] {
    const { from, to } = this.#owed,
      { channels } = this.decoder;
    this.restart();
    if (from === to) return [];
    return [
      {
        p: 0,
        frames: to - from,
        last: false,
        pos: 0,
        samples: this.#once(() => this.decoder.flush().slice(from * channels, to * channels)),
      },
    ];
  }

  #once(decode: () => Float32Array): () => Float32Array {
    let samples: Float32Array | undefined;
    return () => (samples ??= decode());
  }
  #decode(
    packets: readonly Uint8Array[],
    start: number,
    spans: readonly [Span, Span],
    silence: number,
  ): Float32Array {
    const { channels, packetFrames } = this.decoder,
      [owed, own] = spans,
      ownAt = frameCount(owed) + silence,
      samples = new Float32Array((ownAt + frameCount(own)) * channels);
    for (const [index, packet] of packets.entries()) {
      // Trimmed packets are decoded too, because later ones build on them.
      const part = this.decoder.decode(packet),
        at = start + index * packetFrames;
      for (const [span, place] of [
        [owed, 0],
        [own, ownAt],
      ] as const) {
        const { from, to } = within(span, at, at + packetFrames);
        if (from < to)
          samples.set(
            part.subarray((from - at) * channels, (to - at) * channels),
            (place + from - span.from) * channels,
          );
      }
    }
    return samples;
  }
}
