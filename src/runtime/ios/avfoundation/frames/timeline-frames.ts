import { compare, maximum, minimum, subtract } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { clip, endOf, isEmpty, ticks, ticksAt, toTrack } from "../timeline/timeline";
import type { Part, Span, Timeline } from "../timeline/timeline";
import type { VideoMedia } from "../timeline/library";
import type { FrameCursor, FrameSource, Picture } from "./picture";

/** A picture at its time in a track. */
export interface TimedPicture {
  readonly picture: Picture;
  readonly presentation: Time;
  readonly duration: Time;
}

/** The pictures that a video track shows during a span, in order. */
export class TimelineFrames {
  readonly #parts: Part<VideoMedia>[];
  /** One decoder set-up for each file, because the parts of a composition often share one. */
  readonly #sources = new Map<VideoMedia, Promise<FrameSource>>();
  #part = 0;
  #cursor: FrameCursor | undefined;
  #closed = false;

  constructor(timeline: Timeline<VideoMedia>, span: Span) {
    this.#parts = clip(timeline, span);
  }

  async next(): Promise<TimedPicture | undefined> {
    while (!this.#closed) {
      const part = this.#parts[this.#part];
      if (!part) return undefined;
      const shown = part.media && (await this.#nextIn(part, part.media));
      if (shown) return shown;
      this.#endPart();
    }
    return undefined;
  }

  close(): void {
    if (this.#closed) return;
    this.#endPart();
    this.#closed = true;
    for (const source of this.#sources.values())
      void source.then(
        (opened) => opened.close(),
        () => undefined,
      );
  }

  #endPart(): void {
    this.#cursor?.close();
    this.#cursor = undefined;
    this.#part++;
  }

  async #nextIn(part: Part<VideoMedia>, media: VideoMedia): Promise<TimedPicture | undefined> {
    const { timescale } = media.track,
      held = isEmpty(part.from);
    const fresh = !this.#cursor;
    if (!this.#cursor) {
      const source = await this.#open(media);
      if (this.#closed) return undefined;
      this.#cursor = source.open(ticksAt(part.from.start, timescale));
    } else if (held) return undefined;
    const frame = await this.#cursor.next();
    if (!frame) return undefined;
    const starts = ticks(frame.ticks, timescale);
    // A picture that began before the part is shown from its start.
    if (held)
      return { picture: frame.picture, presentation: part.to.start, duration: part.to.duration };
    if (!fresh && compare(starts, endOf(part.from)) >= 0) {
      frame.picture.close();
      return undefined;
    }
    const presentation = maximum(toTrack(part, starts), part.to.start),
      end = toTrack(part, ticks(frame.ticks + frame.duration, timescale));
    return {
      picture: frame.picture,
      presentation,
      duration: subtract(minimum(end, endOf(part.to)), presentation),
    };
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
