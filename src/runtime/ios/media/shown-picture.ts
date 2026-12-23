import type { MoviePicture, Size } from "./movie-picture";

interface Frame {
  readonly videoWidth: number;
  readonly videoHeight: number;
}
/** The part of a video element that shows a picture. */
export interface PictureElement extends Frame, EventTarget {
  readonly style: { readonly objectFit: string; setProperty(name: string, value: string): void };
}
/** How much of the browser's frame lies outside the picture, clockwise from the top. */
type Sides = readonly [top: number, right: number, bottom: number, left: number];
const NO_SIDES: Sides = [0, 0, 0, 0];

const MACROBLOCK = 16;
/** Encoders pad frames to whole macroblocks, or to pairs of them for interlaced video. */
const BLOCKS = [MACROBLOCK, MACROBLOCK + MACROBLOCK] as const;
const VIEW_BOX = "object-view-box";
const VIEW_BOX_PROPERTY = "objectViewBox";
const BAR_SIDES = 2;
/** Scaling blends neighbours, so the last pixel before the padding would take on its colour. */
const BLENDED = 1;

/** The size of the loaded movie: that of its file, or else what the browser found. */
export function pictureSize(video: Frame, picture: MoviePicture | undefined): Size {
  const { videoWidth: width, videoHeight: height } = video;
  return picture && width > 0 && height > 0 ? picture.size : { width, height };
}

/** The padding that makes `frame` as large as `coded`; nothing if that is another kind of change. */
function padding(coded: number, frame: number): number | undefined {
  const padded = BLOCKS.some((block) => Math.ceil(frame / block) * block === coded);
  return padded || coded === frame ? coded - frame : undefined;
}

export function paddedSides(
  { videoWidth, videoHeight }: Frame,
  { frame, transform: { a, b, c, d } }: MoviePicture,
): Sides | undefined {
  if (!frame) return undefined;
  const right = padding(a ? videoWidth : videoHeight, frame.width),
    bottom = padding(a ? videoHeight : videoWidth, frame.height);
  if (right === undefined || bottom === undefined || (!right && !bottom)) return undefined;
  // The rotation moves the right and the bottom edge of the frame to other sides.
  return [
    b < 0 ? right : d < 0 ? bottom : 0,
    a > 0 ? right : c > 0 ? bottom : 0,
    b > 0 ? right : d > 0 ? bottom : 0,
    a < 0 ? right : c < 0 ? bottom : 0,
  ];
}

/** The width of the bars beside, and the height of those above and below, a fitted picture. */
export function bars(element: Size, picture: Size, fit: string): Size {
  if (fit !== "contain" && fit !== "none") return { width: 0, height: 0 };
  const scale =
    fit === "none" ? 1 : Math.min(element.width / picture.width, element.height / picture.height);
  return {
    width: Math.max(0, element.width - picture.width * scale) / BAR_SIDES,
    height: Math.max(0, element.height - picture.height * scale) / BAR_SIDES,
  };
}

/**
 * The picture of a movie in its element, without the padding of the frames, which some decoders
 * show and iOS does not. A view box takes the place of the video's own size, so that the picture
 * fits as on iOS. The padding would still show in the bars beside the picture; they become CSS
 * padding, where the browser draws only the background. A browser without view boxes shows the
 * frames whole.
 */
export class ShownPicture {
  #element: Size = { width: 0, height: 0 };
  #cut = false;
  readonly #boxed: boolean;
  constructor(
    private readonly video: PictureElement,
    private readonly picture: MoviePicture | undefined,
  ) {
    this.#boxed = VIEW_BOX_PROPERTY in video.style;
    if (!picture || !this.#boxed) return;
    for (const name of ["loadedmetadata", "resize"])
      video.addEventListener(name, () => this.update());
    if (typeof Element === "undefined" || !(video instanceof Element)) return;
    new ResizeObserver((entries) => {
      const box = entries.at(-1)?.borderBoxSize[0];
      if (box) this.resize({ width: box.inlineSize, height: box.blockSize });
    }).observe(video, { box: "border-box" });
  }
  get size(): Size {
    return pictureSize(this.video, this.picture);
  }
  resize(element: Size): void {
    this.#element = element;
    this.update();
  }
  /** Called again whenever the object-fit has changed. */
  update(): void {
    const { video, picture } = this,
      sides = picture && this.#boxed ? paddedSides(video, picture) : undefined;
    if (!sides && !this.#cut) return;
    this.#cut = sides !== undefined;
    const [top, right, bottom, left] = sides ?? NO_SIDES,
      shown = {
        width: video.videoWidth - left - right,
        height: video.videoHeight - top - bottom,
      },
      { width, height } = bars(this.#element, shown, video.style.objectFit),
      box = [top, right, bottom, left].map((side) => `${side && side + BLENDED}px`);
    const set = (name: string, value: string) => video.style.setProperty(name, sides ? value : "");
    set(VIEW_BOX, `inset(${box.join(" ")})`);
    set("box-sizing", "border-box");
    set("padding", `${height}px ${width}px`);
  }
}
