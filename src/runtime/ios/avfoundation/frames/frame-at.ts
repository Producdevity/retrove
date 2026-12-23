import { add, compare, maximum, subtract } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import type { VideoMedia } from "../timeline/library";
import { endOf, isEmpty, ticks, ticksAt, toMedia, toTrack } from "../timeline/timeline";
import type { Part, Timeline } from "../timeline/timeline";
import { FrameOrder } from "./frame-order";
import type { FrameSource, Picture } from "./picture";

/** How far from the wanted time a picture may be. */
export interface Tolerance {
  readonly before: Time;
  readonly after: Time;
}
interface Found {
  /** Has to be closed, which also ends its decoder. */
  readonly picture: Picture;
  readonly media: VideoMedia;
  readonly time: Time;
}

/** Finds single pictures of a track, with one decoder set-up for each file. */
export class FrameFinder {
  readonly #sources = new Map<VideoMedia, Promise<FrameSource>>();
  constructor(private readonly timeline: Timeline<VideoMedia>) {}

  /** The picture at a time, or a key frame near it that is quicker to get. */
  async at(time: Time, tolerance: Tolerance): Promise<Found | undefined> {
    const part = this.#part(time, tolerance);
    if (!part?.media) return undefined;
    const { media } = part,
      { timescale, samples } = media.track,
      order = new FrameOrder(samples),
      wanted = ticksAt(toMedia(part, maximum(time, part.to.start)), timescale),
      last = Math.max(0, ticksAt(endOf(part.from), timescale) - 1),
      position = order.at(isEmpty(part.from) ? wanted : Math.min(wanted, last)),
      key = order.position(order.key(order.sample(position) ?? 0)),
      starts = (at: number) =>
        maximum(toTrack(part, ticks(order.ticks(at), timescale)), part.to.start);
    const early = subtract(time, tolerance.before),
      chosen = key < position && compare(starts(key), early) >= 0 ? key : position,
      cursor = (await this.#open(media)).open(order.ticks(chosen));
    const frame = await cursor.next().catch((error: unknown) => {
      cursor.close();
      throw error;
    });
    if (!frame) {
      cursor.close();
      return undefined;
    }
    const close = () => {
      frame.picture.close();
      cursor.close();
    };
    return { media, picture: { ...frame.picture, close }, time: starts(chosen) };
  }
  close(): void {
    for (const source of this.#sources.values())
      void source.then(
        (opened) => opened.close(),
        () => undefined,
      );
    this.#sources.clear();
  }

  /** The part that shows the time, or else the nearest one that the tolerance reaches. */
  #part(time: Time, { before, after }: Tolerance): Part<VideoMedia> | undefined {
    const shown = this.timeline.filter(({ media }) => media),
      early = subtract(time, before),
      late = add(time, after);
    return (
      shown.find(({ to }) => compare(to.start, time) <= 0 && compare(time, endOf(to)) < 0) ??
      shown.findLast(({ to }) => compare(endOf(to), time) <= 0 && compare(endOf(to), early) > 0) ??
      shown.find(({ to }) => compare(to.start, time) > 0 && compare(to.start, late) <= 0)
    );
  }
  #open(media: VideoMedia): Promise<FrameSource> {
    let source = this.#sources.get(media);
    if (!source) {
      source = media.frames();
      this.#sources.set(media, source);
    }
    return source;
  }
}
