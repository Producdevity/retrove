import { openMedia } from "../../media/open-media";
import { AvError } from "../constants";
import type { MediaSource } from "../asset-source";
import type { VideoNode, VideoSurface } from "../element";
import { MediaFailure } from "../element";
import { MEDIA_EVENT_MS, mediaEvent } from "../media-event";
import type { FrameOrder } from "./frame-order";
import type { Frame, FrameCursor, FrameSource } from "./picture";

/** How long a picture may take to reach the element after a seek has ended. */
const PAINT_MS = 100;
const HALF = 0.5;
const CURRENT_DATA = 2;

type Painted = VideoSurface &
  Pick<HTMLVideoElement, "requestVideoFrameCallback" | "cancelVideoFrameCallback">;
const announcesFrames = (surface: VideoSurface): surface is Painted =>
  "requestVideoFrameCallback" in surface;
export const isDrawable = (node: unknown): node is HTMLVideoElement =>
  typeof HTMLVideoElement !== "undefined" && node instanceof HTMLVideoElement;

/** Waits until the element shows the picture it sought. */
function painted(surface: VideoSurface): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, PAINT_MS);
    if (announcesFrames(surface))
      surface.requestVideoFrameCallback(() => {
        clearTimeout(timer);
        resolve();
      });
  });
}

/** A hidden video element that is moved from picture to picture. */
class SteppedVideo {
  readonly #opened: Promise<void>;
  /** Ends the wait for an event of an element that failed or was closed. */
  #abandon: ((reason: MediaFailure) => void) | undefined;
  #failure: MediaFailure | undefined;
  constructor(
    private readonly video: VideoNode,
    href: string,
  ) {
    const { surface } = video;
    surface.muted = true;
    surface.addEventListener("error", () => this.#fail(), { once: true });
    this.#opened = this.#event("loadeddata");
    // The first use reports the failure.
    this.#opened.catch(() => undefined);
    openMedia(surface, href);
  }
  async show(seconds: number) {
    await this.#opened;
    const { surface, node } = this.video;
    if (surface.currentTime !== seconds || surface.readyState < CURRENT_DATA) {
      const shown = painted(surface),
        sought = this.#event("seeked");
      surface.currentTime = seconds;
      await sought;
      await shown;
    }
    if (!isDrawable(node))
      throw new MediaFailure(AvError.DecodeFailed, "The movie cannot be drawn");
    return {
      source: node,
      width: surface.videoWidth,
      height: surface.videoHeight,
      close: () => undefined,
    };
  }
  close(): void {
    this.#fail();
    this.video.dispose();
  }
  #fail(): void {
    this.#failure ??= new MediaFailure(AvError.DecodeFailed, "The movie cannot be decoded");
    this.#abandon?.(this.#failure);
  }
  #event(name: string): Promise<void> {
    if (this.#failure) return Promise.reject(this.#failure);
    return mediaEvent(this.video.surface, name, MEDIA_EVENT_MS, (end) => (this.#abandon = end));
  }
}

export interface SteppedTrack {
  readonly order: FrameOrder;
  /** Where in the movie the element shows a time of the media, in seconds. */
  readonly seconds: (ticks: number) => number;
  /** Gets a picture, unless the file is known to give none in time. */
  readonly timely: MediaSource["timely"];
}

/**
 * Pictures of a video element that seeks to the middle of each, for movies that WebCodecs cannot
 * decode. A picture is only there until the next one is asked for.
 */
export function elementFrames(
  createVideo: () => VideoNode,
  href: string,
  { order, seconds, timely }: SteppedTrack,
): FrameSource {
  const open = (ticks: number): FrameCursor => {
    let position = order.at(ticks),
      video: SteppedVideo | undefined = new SteppedVideo(createVideo(), href);
    return {
      async next(): Promise<Frame | undefined> {
        const shown = video;
        if (!shown || position >= order.count) return undefined;
        const at = position++,
          start = order.ticks(at),
          duration = order.duration(at),
          middle = Math.max(0, seconds(start + duration * HALF));
        const picture = await timely(() => shown.show(middle));
        return { ticks: start, duration, picture };
      },
      close() {
        video?.close();
        video = undefined;
      },
    };
  };
  return { open, close: () => undefined };
}
