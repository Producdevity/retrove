import { compare } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { add } from "../../media/time/arithmetic";
import { trackPicture } from "../frames/geometry";
import type { Size } from "../frames/geometry";
import type { Picture } from "../frames/picture";
import { TimelineFrames } from "../frames/timeline-frames";
import type { TimedPicture } from "../frames/timeline-frames";
import type { VideoMedia } from "../timeline/library";
import { endOf } from "../timeline/timeline";
import type { Span, Timeline } from "../timeline/timeline";

/** The picture that a track shows at times which only go forward. */
export class ShownFrames {
  readonly #frames: TimelineFrames;
  #shown: TimedPicture | undefined;
  #next: TimedPicture | undefined;
  #ended = false;
  constructor(
    private readonly timeline: Timeline<VideoMedia>,
    span: Span,
  ) {
    this.#frames = new TimelineFrames(timeline, span);
  }

  /** It stays open until the next call; undefined where the track shows nothing. */
  async at(time: Time): Promise<(Size & { readonly picture: Picture }) | undefined> {
    for (;;) {
      if (!this.#next && !this.#ended) {
        this.#next = await this.#frames.next();
        this.#ended = !this.#next;
      }
      if (!this.#next || compare(this.#next.presentation, time) > 0) break;
      this.#shown?.picture.close();
      this.#shown = this.#next;
      this.#next = undefined;
    }
    const shown = this.#shown,
      media = this.timeline.find(
        ({ to }) => compare(to.start, time) <= 0 && compare(time, endOf(to)) < 0,
      )?.media;
    if (!shown || !media || compare(add(shown.presentation, shown.duration), time) <= 0)
      return undefined;
    const { width, height } = trackPicture(media.track),
      { picture } = shown;
    return width && height
      ? { width, height, picture }
      : { width: picture.width, height: picture.height, picture };
  }
  close(): void {
    this.#shown?.picture.close();
    this.#next?.picture.close();
    this.#shown = this.#next = undefined;
    this.#ended = true;
    this.#frames.close();
  }
}
