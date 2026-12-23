/** A decoded picture that a canvas can draw, held until it is closed. */
export interface Picture {
  readonly source: CanvasImageSource;
  /** The size it is shown at before any rotation. */
  readonly width: number;
  readonly height: number;
  /** The size it is stored at, which differs where its pixels are not square. */
  readonly stored?: { readonly width: number; readonly height: number };
  /** The decoder's own frame, whose pixels can be copied without a canvas. */
  readonly frame?: VideoFrame;
  close(): void;
}
/** A picture with its place in the media, in ticks of the media clock. */
export interface Frame {
  readonly ticks: number;
  readonly duration: number;
  readonly picture: Picture;
}
/** Pictures one after the other; the caller closes each. */
export interface FrameCursor {
  next(): Promise<Frame | undefined>;
  close(): void;
}
/** The pictures of one video track. */
export interface FrameSource {
  /** Starts with the picture that is shown at `ticks`. */
  open(ticks: number): FrameCursor;
  close(): void;
}
