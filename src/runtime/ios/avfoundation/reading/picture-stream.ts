import { FrameOrder } from "../frames/frame-order";
import { TimelineFrames } from "../frames/timeline-frames";
import type { VideoMedia } from "../timeline/library";
import { clip, endOf, ticks, ticksAt, toTrack } from "../timeline/timeline";
import type { Part, Span, Timeline } from "../timeline/timeline";
import type { PictureFormat, SampleMaker } from "./make-samples";
import type { SampleStream } from "./sample-stream";

/** Sample buffers with the decoded pictures of a track. */
export const pictureStream = (
  maker: SampleMaker,
  timeline: Timeline<VideoMedia>,
  span: Span,
  format: PictureFormat,
): SampleStream => timedStream(maker, new TimelineFrames(timeline, span), format);

/** Sample buffers with pictures of any origin. */
export function timedStream(
  maker: SampleMaker,
  frames: Pick<TimelineFrames, "next" | "close">,
  format: PictureFormat,
): SampleStream {
  return {
    async next() {
      const shown = await frames.next();
      if (!shown) return 0;
      let image = 0;
      try {
        image = await maker.pixels(shown.picture, format);
      } finally {
        shown.picture.close();
      }
      const made = await maker.picture(image, shown.presentation, shown.duration);
      await maker.media.host.release(image);
      return made;
    },
    close: async () => frames.close(),
  };
}

/** The compressed samples of a track as they are in the file, in decoding order. */
export function videoPacketStream(
  maker: SampleMaker,
  timeline: Timeline<VideoMedia>,
  span: Span,
): SampleStream {
  const parts = clip(timeline, span);
  let open: ReturnType<typeof samplesOf> | undefined;
  const close = async () => {
    if (open) await maker.media.host.release(open.description);
    open = undefined;
  };
  return {
    async next() {
      for (;;) {
        const sample = open?.next();
        if (open && sample !== undefined) return open.read(sample);
        await close();
        const part = parts.shift();
        if (!part) return 0;
        if (part.media) open = samplesOf(maker, part, part.media);
      }
    },
    close,
  };
}
function samplesOf(maker: SampleMaker, part: Part<VideoMedia>, { movie, track }: VideoMedia) {
  const { samples, timescale } = track,
    order = new FrameOrder(samples),
    position = order.at(ticksAt(part.from.start, timescale)),
    first = order.key(order.sample(position) ?? 0),
    end = ticksAt(endOf(part.from), timescale),
    description = maker.videoDescription(track);
  let sample = first;
  const timeAt = (at: number | undefined) => toTrack(part, ticks(at ?? 0, timescale));
  return {
    description,
    /** The next sample that is shown before the part ends, or that others need. */
    next(): number | undefined {
      while (sample < samples.count) {
        const at = sample++;
        if ((samples.presentation[at] ?? 0) < end) return at;
        if ((samples.decode[at] ?? 0) >= end) return undefined;
      }
      return undefined;
    },
    async read(at: number): Promise<number> {
      const bytes = await movie.read(samples.at[at] ?? 0, samples.bytes[at] ?? 0);
      return maker.videoPacket(
        description,
        bytes,
        {
          duration: ticks(samples.duration[at] ?? 0, timescale),
          presentation: timeAt(samples.presentation[at]),
          decode: timeAt(samples.decode[at]),
        },
        order.isKey(at),
      );
    },
  };
}
