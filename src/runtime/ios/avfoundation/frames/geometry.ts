import { bytesView } from "../../../audio/files/audio-file-format";
import { boxAt } from "../../../audio/files/packets/mp4-boxes";
import type { MovieTrack } from "../container/movie";
import { IDENTITY_TRANSFORM, parseHeader } from "../track-probe";
import type { TrackTransform } from "../track-probe";
import type { FrameSource, Picture } from "./picture";
import type { PictureCanvas } from "./pixels";

export interface Size {
  readonly width: number;
  readonly height: number;
}
/** The box around a rectangle of this size after a transform. */
export function boundsOf({ width, height }: Size, { a, b, c, d, tx, ty }: TrackTransform) {
  const across = [0, a * width, c * height, a * width + c * height],
    down = [0, b * width, d * height, b * width + d * height],
    left = Math.min(...across),
    top = Math.min(...down);
  return {
    x: left + tx,
    y: top + ty,
    width: Math.max(...across) - left,
    height: Math.max(...down) - top,
  };
}
export const isIdentity = ({ a, b, c, d }: TrackTransform): boolean =>
  a === 1 && !b && !c && d === 1;

/** The size at which a track is shown and how it is turned. */
export function trackPicture(track: MovieTrack): Size & { readonly transform: TrackTransform } {
  const header = boxAt(track.box, "tkhd");
  if (!header) return { width: 0, height: 0, transform: IDENTITY_TRANSFORM };
  return parseHeader(bytesView(header), { start: 0, end: header.length });
}

/** The transform that undoes one, without its translation. */
function inverse({ a, b, c, d }: TrackTransform): TrackTransform {
  const scale = a * d - b * c;
  if (!scale) return IDENTITY_TRANSFORM;
  return { a: d / scale, b: -b / scale, c: -c / scale, d: a / scale, tx: 0, ty: 0 };
}

/** A picture without the rotation that a video element gave it. */
export function turnedBack(
  picture: Picture,
  transform: TrackTransform,
  canvas: PictureCanvas,
): Picture {
  if (isIdentity(transform)) return picture;
  const back = inverse(transform),
    { x, y, width, height } = boundsOf(picture, back),
    context = canvas.context(width, height);
  context.setTransform(back.a, back.b, back.c, back.d, -x, -y);
  context.drawImage(picture.source, 0, 0);
  return { source: context.canvas, width, height, close: () => picture.close() };
}

/** The pictures of a source after a change. */
const changed = (source: FrameSource, change: (picture: Picture) => Picture): FrameSource => ({
  open(ticks) {
    const cursor = source.open(ticks);
    return {
      async next() {
        const frame = await cursor.next();
        return frame && { ...frame, picture: change(frame.picture) };
      },
      close: () => cursor.close(),
    };
  },
  close: () => source.close(),
});

/** Undoes the rotation that a video element applies, as readers give pictures as they are stored. */
export const unturned = (
  source: FrameSource,
  transform: TrackTransform,
  canvas: PictureCanvas,
): FrameSource =>
  isIdentity(transform)
    ? source
    : changed(source, (picture) => turnedBack(picture, transform, canvas));

/** Pictures of a video element, which tells only the size at which it shows them. */
export const storedAt = (source: FrameSource, stored: Size): FrameSource =>
  stored.width && stored.height ? changed(source, (picture) => ({ ...picture, stored })) : source;
