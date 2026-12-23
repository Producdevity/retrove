import type { StreamFormat } from "../../../audio/files/audio-file-format";
import { readPacketList } from "../../../audio/files/packets/packet-bytes";
import { bytesView, tag } from "../../../audio/files/audio-file-format";
import type { PcmOutput } from "../settings/pcm";
import type { SoundMedia, SoundPackets } from "../sound/sound-media";
import type { FrameRange } from "../sound/timeline-sound";
import { clip, endOf, ticks, ticksAt, toTrack } from "../timeline/timeline";
import type { Part, Span, Timeline } from "../timeline/timeline";
import type { SampleMaker } from "./make-samples";
import type { SampleStream } from "./sample-stream";

/** Frames and packets in one sample buffer, about what iOS puts there. */
const BUFFER_FRAMES = 8192;
const BUFFER_PACKETS = 16;
const PRIMING_AT = 8;

/** Sound that is read forward, such as one track or a mix. */
export interface SoundInput {
  read(start: number, count: number): Promise<Float64Array>;
  close(): void | Promise<void>;
}

/** Sample buffers of linear PCM for the given ranges of frames. */
export function pcmStream(
  maker: SampleMaker,
  input: SoundInput,
  ranges: readonly FrameRange[],
  output: PcmOutput,
): SampleStream {
  const description = maker.soundDescription(output.format),
    left = [...ranges];
  let position = left[0]?.start ?? 0;
  return {
    async next() {
      const [range] = left;
      if (!range) return 0;
      const count = Math.min(BUFFER_FRAMES, range.end - position),
        samples = await input.read(position, count),
        presentation = ticks(position, Math.round(output.rate));
      position += count;
      if (position >= range.end) {
        left.shift();
        position = left[0]?.start ?? 0;
      }
      return maker.sound({
        description,
        format: output.format,
        bytes: output.encode(samples),
        presentation,
        samples: count,
      });
    },
    async close() {
      await input.close();
      await maker.media.host.release(description);
    },
  };
}

/** The packets that a part of a track needs, and the frames before its sound. */
export function packetRange(
  { from }: Part<SoundMedia>,
  { format, record }: SoundPackets,
): { readonly first: number; readonly end: number; readonly priming: number } {
  const priming = primingOf(record.props),
    first = ticksAt(from.start, format.rate) + priming,
    last = ticksAt(endOf(from), format.rate) + priming;
  return {
    // The first packets hold what a decoder needs to get going.
    first: first <= priming ? 0 : Math.floor(first / format.packetFrames),
    end: Math.min(record.count, Math.ceil(last / format.packetFrames)),
    priming,
  };
}

/** The compressed packets of a track as they are in the file. */
export function packetStream(
  maker: SampleMaker,
  timeline: Timeline<SoundMedia>,
  span: Span,
): SampleStream {
  const parts = clip(timeline, span);
  let open: { part: Part<SoundMedia>; next: number; end: number; description: number } | undefined;
  const close = async () => {
    if (open) await maker.media.host.release(open.description);
    open = undefined;
  };
  const start = (part: Part<SoundMedia> | undefined): boolean => {
    const packets = part?.media?.packets;
    if (!part || !packets) return false;
    const { format, cookie } = packets,
      { first, end } = packetRange(part, packets);
    open = {
      part,
      next: first,
      end,
      description: maker.soundDescription(format, cookie),
    };
    return true;
  };
  return {
    async next() {
      while (!open || open.next >= open.end) {
        await close();
        if (!parts.length) return 0;
        start(parts.shift());
      }
      const packets = open.part.media?.packets;
      if (!packets) return 0;
      const count = Math.min(BUFFER_PACKETS, open.end - open.next),
        first = open.next;
      open.next += count;
      return packetBuffer(maker, open, { ...packets, first, count });
    },
    close,
  };
}
const primingOf = (props: ReadonlyMap<number, Uint8Array>): number => {
  const info = props.get(tag("pnfo"));
  return info ? bytesView(info).getInt32(PRIMING_AT, true) : 0;
};
interface PacketRun {
  readonly format: StreamFormat;
  readonly record: Parameters<typeof readPacketList>[0];
  readonly first: number;
  readonly count: number;
}
async function packetBuffer(
  maker: SampleMaker,
  { part, description }: { readonly part: Part<SoundMedia>; readonly description: number },
  { format, record, first, count }: PacketRun,
): Promise<number> {
  const packets = await readPacketList(record, first, count),
    bytes = new Uint8Array(packets.reduce((total, packet) => total + packet.length, 0));
  let at = 0;
  for (const packet of packets) {
    bytes.set(packet, at);
    at += packet.length;
  }
  const frame = first * format.packetFrames - primingOf(record.props);
  return maker.sound({
    description,
    format,
    bytes,
    presentation: toTrack(part, ticks(frame, Math.round(format.rate))),
    samples: packets.map((packet) => packet.length),
  });
}
