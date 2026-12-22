import { WORD_BYTES } from "../../abi/scalars";
import type { Size } from "../formats/image-geometry";
import type { PixelFormat, PlaneFormat } from "./pixel-formats";

/** Columns and rows of padding around the image. */
export interface Edges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}
export const NO_EDGES: Edges = { left: 0, right: 0, top: 0, bottom: 0 };
export interface Alignment {
  readonly row: number;
  readonly plane: number;
}
/** Where a plane lies: its pixel 0,0 is at `offset` from the start of the buffer's memory. */
export interface PlaneLayout extends Size {
  readonly offset: number;
  readonly bytesPerRow: number;
}
export interface PixelLayout {
  readonly planes: readonly PlaneLayout[];
  readonly bytes: number;
}
const DESCRIPTOR_BYTES = WORD_BYTES + WORD_BYTES;

const roundUp = (value: number, multiple: number): number => Math.ceil(value / multiple) * multiple;

/** The padding of one plane, whose samples can stand for several pixels. */
export const planeEdges = (edges: Edges, { horizontal, vertical }: PlaneFormat): Edges => ({
  left: Math.ceil(edges.left / horizontal),
  right: Math.ceil(edges.right / horizontal),
  top: Math.ceil(edges.top / vertical),
  bottom: Math.ceil(edges.bottom / vertical),
});

/** Lays the planes of a new buffer out one after the other, behind their descriptors if it is planar. */
export function layOut(
  format: PixelFormat,
  { width, height }: Size,
  edges: Edges,
  alignment: Alignment,
): PixelLayout {
  let end = format.planar ? format.planes.length * DESCRIPTOR_BYTES : 0;
  const planes = format.planes.map((plane) => {
    const { blockWidth, blockBytes, rowBlocks, horizontal, vertical } = plane,
      padding = planeEdges(edges, plane),
      size = { width: Math.ceil(width / horizontal), height: Math.ceil(height / vertical) },
      left = roundUp(padding.left, blockWidth),
      blocks = Math.ceil((left + size.width + padding.right) / blockWidth),
      bytesPerRow = roundUp(roundUp(blocks, rowBlocks) * blockBytes, alignment.row),
      start = roundUp(end, alignment.plane);
    end = start + bytesPerRow * (padding.top + size.height + padding.bottom);
    return {
      ...size,
      bytesPerRow,
      offset: start + padding.top * bytesPerRow + (left / blockWidth) * blockBytes,
    };
  });
  return { planes, bytes: end };
}

/** The big-endian CVPlanarPixelBufferInfo that stands at the base address of a planar buffer. */
export function planeDescriptors(planes: readonly PlaneLayout[]): Uint8Array {
  const bytes = new Uint8Array(planes.length * DESCRIPTOR_BYTES),
    view = new DataView(bytes.buffer);
  planes.forEach(({ offset, bytesPerRow }, index) => {
    view.setInt32(index * DESCRIPTOR_BYTES, offset);
    view.setUint32(index * DESCRIPTOR_BYTES + WORD_BYTES, bytesPerRow);
  });
  return bytes;
}
