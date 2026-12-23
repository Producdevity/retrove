/** The events that give a page the right to play sound. */
const GESTURES = ["pointerup", "touchend", "keydown"] as const;
const SPARES = 4;

interface Preparable {
  playsInline: boolean;
  load(): void;
}
interface VideoPage<Video extends Preparable> extends EventTarget {
  createElement(tag: "video"): Video;
}

/**
 * Safari on iOS plays a movie with sound only in a video element that was loaded during a tap or key
 * press, and games start most movies long after one. So each tap sets a few elements aside.
 */
export class PreparedVideos<Video extends Preparable> {
  readonly #spares: Video[] = [];
  constructor(private readonly page: VideoPage<Video>) {
    for (const name of GESTURES)
      page.addEventListener(name, this.#prepare, { capture: true, passive: true });
  }
  readonly #prepare = (): void => {
    while (this.#spares.length < SPARES) this.#spares.push(this.#create());
    // Not every key press counts as a gesture, so earlier spares may still lack the right to sound.
    for (const video of this.#spares) video.load();
  };
  #create(): Video {
    const video = this.page.createElement("video");
    video.playsInline = true;
    return video;
  }
  /** An element for one movie, if possible one that may play with sound at any time. */
  take(): Video {
    return this.#spares.pop() ?? this.#create();
  }
}

const pages = new WeakMap<Document, PreparedVideos<HTMLVideoElement>>();

/** The page's video elements; the first call starts preparing them at every tap. */
export function preparedVideos(document: Document): PreparedVideos<HTMLVideoElement> {
  const known = pages.get(document);
  if (known) return known;
  const videos = new PreparedVideos<HTMLVideoElement>(document);
  pages.set(document, videos);
  return videos;
}
