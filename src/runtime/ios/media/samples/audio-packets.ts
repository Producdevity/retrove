import type { StreamFormat } from "../../../audio/files/audio-file-format";
import { bytesView } from "../../../audio/files/audio-file-format";
import { WORD_BYTES } from "../../abi/scalars";
import type { MediaHost } from "../objects/media-host";
import { INVALID } from "../time/rational";
import type { Time } from "../time/rational";
import { add } from "../time/arithmetic";
import { CMTimeFlags, secondsOfTime } from "../core-media-time";
import type { Samples } from "./sample-buffers";
import { timingAt } from "./sample-timing";
import type { Timing } from "./sample-timing";

/** AudioStreamPacketDescription: a 64-bit offset, the frames of a variable packet, and its size. */
export const PacketDescription = { Frames: 8, Size: 12, Bytes: 16 } as const;
const NON_INTERLEAVED = 32;

export const isPlanar = ({ flags }: StreamFormat): boolean => (flags & NON_INTERLEAVED) !== 0;
/** How many buffers an AudioBufferList needs for the format. */
export const listBuffers = (format: StreamFormat): number =>
  isPlanar(format) ? format.channels : 1;
/** Whether packets differ in size or length, so that each needs a description. */
export const needsPackets = ({ packetBytes, packetFrames }: StreamFormat): boolean =>
  packetBytes === 0 || packetFrames === 0;

interface PacketArguments {
  readonly count: number;
  readonly presentation: Time;
  /** The address of the packet descriptions, or zero. */
  readonly packets: number;
}
/** The time that frames last; its timescale is the sample rate. */
const frameTime = (frames: number, rate: number): Time => ({
  value: BigInt(frames),
  timescale: Math.round(rate),
  flags: CMTimeFlags.Valid,
  epoch: INVALID.epoch,
});

/** Timing and sizes of audio packets; undefined when the format needs descriptions that are missing. */
export function packetSamples(
  host: MediaHost,
  format: StreamFormat,
  { count, presentation, packets }: PacketArguments,
): Pick<Samples, "timings" | "sizes" | "packets"> | undefined {
  const { packetBytes, packetFrames, rate } = format;
  if (!needsPackets(format))
    return {
      timings: [{ duration: frameTime(packetFrames, rate), presentation, decode: INVALID }],
      sizes: isPlanar(format) ? [] : [packetBytes],
    };
  if (!packets) return undefined;
  const bytes = host.cpu.read(packets, count * PacketDescription.Bytes).slice(),
    entry = (index: number, at: number) =>
      bytesView(bytes).getUint32(index * PacketDescription.Bytes + at, true),
    sizes = Array.from(
      { length: count },
      (_, index) => packetBytes || entry(index, PacketDescription.Size),
    );
  if (packetFrames)
    return {
      timings: [{ duration: frameTime(packetFrames, rate), presentation, decode: INVALID }],
      sizes,
      packets: bytes,
    };
  const timings: Timing[] = [];
  let start = presentation;
  for (let index = 0; index < count; index++) {
    const duration = frameTime(entry(index, PacketDescription.Frames), rate);
    timings.push({ duration, presentation: start, decode: INVALID });
    start = add(start, duration);
  }
  return { timings, sizes, packets: bytes };
}

/** The packet descriptions of samples, made from their sizes unless the samples brought them. */
export function packetDescriptions(
  samples: Pick<Samples, "packets" | "sizes" | "count" | "timings">,
  { packetFrames, rate }: StreamFormat,
): Uint8Array | undefined {
  if (samples.packets) return samples.packets;
  const { count, sizes } = samples;
  if (!sizes.length) return undefined;
  const bytes = new Uint8Array(count * PacketDescription.Bytes),
    view = bytesView(bytes);
  let offset = 0;
  for (let index = 0; index < count; index++) {
    const at = index * PacketDescription.Bytes,
      size = sizes[index] ?? sizes[0] ?? 0,
      seconds = secondsOfTime(timingAt(samples, index)?.duration ?? INVALID);
    view.setBigInt64(at, BigInt(offset), true);
    if (!packetFrames && Number.isFinite(seconds))
      view.setUint32(at + WORD_BYTES + WORD_BYTES, Math.round(seconds * rate), true);
    view.setUint32(at + PacketDescription.Size, size, true);
    offset += size;
  }
  return bytes;
}
