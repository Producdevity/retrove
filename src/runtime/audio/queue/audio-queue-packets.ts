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

function decoded(
  decoder: PacketDecoder,
  packets: readonly Uint8Array[],
  first: number,
  { start, frames, silence }: Kept,
): Float32Array {
  const { channels, packetFrames } = decoder,
    before = first ? 0 : silence,
    from = Math.max(0, start - first * packetFrames),
    to = Math.min(packets.length * packetFrames, start + frames - first * packetFrames),
    samples = new Float32Array((before + to - from) * channels);
  for (const [index, packet] of packets.entries()) {
    // Trimmed packets are decoded too, because later ones build on them.
    const part = decoder.decode(packet),
      at = index * packetFrames,
      begin = Math.max(from, at),
      end = Math.min(to, at + packetFrames);
    if (begin < end)
      samples.set(
        part.subarray((begin - at) * channels, (end - at) * channels),
        (before + begin - from) * channels,
      );
  }
  return samples;
}

/**
 * The parts a buffer of packets plays in. Each is decoded when it is due, in the order of the
 * queue. The guest gets the buffer back after the last.
 */
export function packetItems(
  decoder: PacketDecoder,
  buffer: number,
  packets: readonly Uint8Array[],
  kept: Kept,
  fresh: boolean,
): QueueItem[] {
  const { packetFrames } = decoder,
    end = kept.start + kept.frames,
    items: QueueItem[] = [];
  for (let first = 0; first < packets.length;) {
    // Every part has frames to play: trimmed packets go with the part after or before them.
    let next = Math.max(first + PART_PACKETS, Math.floor(kept.start / packetFrames) + 1);
    if (next * packetFrames >= end) next = packets.length;
    const part = packets.slice(first, next),
      from = first,
      begin = Math.max(kept.start, first * packetFrames),
      frames = Math.min(end, next * packetFrames) - begin + (first ? 0 : kept.silence);
    let samples: Float32Array | undefined;
    items.push({
      p: buffer,
      frames,
      last: next >= packets.length,
      pos: 0,
      samples: () => {
        if (samples) return samples;
        if (fresh && !from) decoder.reset();
        samples = decoded(decoder, part, from, kept);
        return samples;
      },
    });
    first = next;
  }
  return items;
}
