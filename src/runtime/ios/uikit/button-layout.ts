import { GeometryField } from "../abi/scalars";
import { PIXELS_PER_POINT } from "./screen";

/** UIControlContentHorizontalAlignment and UIControlContentVerticalAlignment share these values. */
const ContentAlignment = { Center: 0, Start: 1, End: 2, Fill: 3 } as const;
export type Frame = [number, number, number, number];
export type Size = readonly [number, number];
/** UIEdgeInsets: top, left, bottom, right. */
export type Insets = [number, number, number, number];
const Edge = { Top: 0, Left: 1, Bottom: 2, Right: 3 } as const;
const HALF = 2;

export function inset([x, y, width, height]: readonly number[], edges: Insets): Frame {
  return [
    (x ?? 0) + edges[Edge.Left],
    (y ?? 0) + edges[Edge.Top],
    (width ?? 0) - edges[Edge.Left] - edges[Edge.Right],
    (height ?? 0) - edges[Edge.Top] - edges[Edge.Bottom],
  ];
}
function place(
  alignment: number,
  start: number,
  available: number,
  size: number,
): [number, number] {
  const room = Math.max(0, available),
    extent = alignment === ContentAlignment.Fill ? room : Math.min(size, room),
    spare = room - extent;
  const offset =
    alignment === ContentAlignment.Center
      ? Math.floor((spare / HALF) * PIXELS_PER_POINT) / PIXELS_PER_POINT
      : alignment === ContentAlignment.End
        ? spare
        : 0;
  return [start + offset, extent];
}
/** Places one part at its own size inside an area, as imageRectForContentRect: does. */
export function placed(area: Frame, size: Size, horizontal: number, vertical: number): Frame {
  const [left, top, width, height] = area;
  const [x, w] = place(horizontal, left, width, size[0]),
    [y, h] = place(vertical, top, height, size[1]);
  return [x, y, w, h];
}
/** The image leads and the title follows; alignment moves them as one group. */
export function buttonLayout(options: {
  content: Frame;
  image: Size;
  title: Size;
  imageInsets: Insets;
  titleInsets: Insets;
  horizontal: number;
  vertical: number;
}): { image: Frame; title: Frame } {
  const { content, image, title, horizontal, vertical } = options;
  const imageArea = inset(content, options.imageInsets),
    imageWidth = Math.min(image[0], Math.max(0, imageArea[GeometryField.Width])),
    titleWidth = Math.min(title[0], Math.max(0, content[GeometryField.Width] - imageWidth));
  return {
    image: placed(inset(imageArea, [0, 0, 0, titleWidth]), image, horizontal, vertical),
    title: placed(
      inset(inset(content, options.titleInsets), [0, imageWidth, 0, 0]),
      title,
      horizontal,
      vertical,
    ),
  };
}
