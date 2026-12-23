import {
  absoluteTime as absolute,
  add,
  compare,
  maximum,
  subtract,
} from "../../media/time/arithmetic";
import { ZERO_TIME } from "../../media/time/rational";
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

/** When the track starts to show the picture at a position. */
const startOf = (
  part: Part<VideoMedia>,
  order: FrameOrder,
  timescale: number,
  position: number,
): Time => maximum(toTrack(part, ticks(order.ticks(position), timescale)), part.to.start);

/** The position of the picture to decode for a time. */
function chosenPosition(
  part: Part<VideoMedia>,
  order: FrameOrder,
  timescale: number,
  { time, before, after }: Tolerance & { readonly time: Time },
): number {
  const wanted = ticksAt(toMedia(part, maximum(time, part.to.start)), timescale);
  if (isEmpty(part.from)) return order.at(wanted);
  const last = Math.max(0, ticksAt(endOf(part.from), timescale) - 1),
    exact = order.at(Math.min(wanted, last)),
    [first, end] = [order.at(ticksAt(part.from.start, timescale)), order.at(last)],
    [early, late] = [subtract(time, before), add(time, after)];
  const near = order.keysAround(exact).flatMap((position) => {
    const start = startOf(part, order, timescale, position);
    const inside = position >= first && position <= end;
    if (!inside || compare(start, early) < 0 || compare(start, late) > 0) return [];
    return [{ position, distance: absolute(subtract(start, time)) }];
  });
  const [nearest] = near.sort((left, right) => compare(left.distance, right.distance));
  return nearest?.position ?? exact;
}

/** Finds single pictures of a track, with one decoder set-up for each file. */
export class FrameFinder {
  readonly #sources = new Map<VideoMedia, Promise<FrameSource>>();
  constructor(
    private readonly timeline: Timeline<VideoMedia>,
    /** The end of the asset, up to which the last picture is there. */
    private readonly end: Time,
  ) {}

  /** The picture at a time, or the nearest key frame that the tolerance allows and is quicker to get. */
  async at(wanted: Time, tolerance: Tolerance): Promise<Found | undefined> {
    const time = maximum(wanted, ZERO_TIME),
      part = this.#part(time, tolerance);
    if (!part?.media) return undefined;
    const { media } = part,
      { timescale } = media.track,
      order = new FrameOrder(media.track.samples),
      chosen = chosenPosition(part, order, timescale, { time, ...tolerance }),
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
    return {
      media,
      picture: { ...frame.picture, close },
      time: startOf(part, order, timescale, chosen),
    };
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
      late = add(time, after),
      reached = compare(time, this.end) <= 0;
    return (
      shown.find(({ to }) => compare(to.start, time) <= 0 && compare(time, endOf(to)) < 0) ??
      shown.findLast(({ to }) => compare(endOf(to), time) <= 0 && compare(endOf(to), early) > 0) ??
      shown.find(({ to }) => compare(to.start, time) > 0 && compare(to.start, late) <= 0) ??
      (reached ? shown.findLast((part) => part === this.timeline.at(-1)) : undefined)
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
