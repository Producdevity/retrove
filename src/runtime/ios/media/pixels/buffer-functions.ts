import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { Argument } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import { store } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { fillExtendedPixels } from "./extended-pixels";
import { VideoStatus } from "./pixel-buffers";
import type { PixelBuffer, PixelBuffers, Plane } from "./pixel-buffers";
import { NO_EDGES } from "./pixel-layout";

const EdgeWord = { Left: 1, Right: 2, Top: 3, Bottom: 4 } as const;

/** The bytes per row that cover the whole image, all planes of it, when multiplied by its height. */
export function overallBytesPerRow({ planar, planes, dataSize, height }: PixelBuffer): number {
  if (!planar) return planes[0]?.bytesPerRow ?? 0;
  const bytes =
    dataSize || planes.reduce((total, plane) => total + plane.bytesPerRow * plane.height, 0);
  return Math.ceil(bytes / height);
}

/** The queries and locks of CVPixelBuffer. */
export function pixelBufferFunctions(
  host: MediaHost,
  buffers: PixelBuffers,
): Record<string, CoreFoundationFunction> {
  const query =
    (read: (buffer: PixelBuffer) => number): CoreFoundationFunction =>
    (a) => {
      const buffer = buffers.get(a(0));
      return buffer ? read(buffer) : 0;
    };
  const ofPlane =
    (read: (plane: Plane) => number): CoreFoundationFunction =>
    (a) => {
      const buffer = buffers.get(a(0)),
        plane = buffer?.planar ? buffer.planes[a(Argument.Second)] : undefined;
      return plane ? read(plane) : 0;
    };
  const edges = (a: Arguments) => buffers.get(a(0))?.edges ?? NO_EDGES;
  return {
    _CVPixelBufferLockBaseAddress: (a) => buffers.lock(a(0), a(Argument.Second)),
    _CVPixelBufferUnlockBaseAddress: (a) => buffers.unlock(a(0), a(Argument.Second)),
    _CVPixelBufferGetWidth: query(({ width }) => width),
    _CVPixelBufferGetHeight: query(({ height }) => height),
    _CVPixelBufferGetPixelFormatType: query(({ format }) => format.code),
    _CVPixelBufferGetBaseAddress: query(({ base }) => base),
    _CVPixelBufferGetBytesPerRow: query(overallBytesPerRow),
    _CVPixelBufferGetDataSize: query(({ dataSize }) => dataSize),
    _CVPixelBufferIsPlanar: query(({ planar }) => Number(planar)),
    _CVPixelBufferGetPlaneCount: query(({ planar, planes }) => (planar ? planes.length : 0)),
    _CVPixelBufferGetWidthOfPlane: ofPlane(({ width }) => width),
    _CVPixelBufferGetHeightOfPlane: ofPlane(({ height }) => height),
    _CVPixelBufferGetBaseAddressOfPlane: ofPlane(({ address }) => address),
    _CVPixelBufferGetBytesPerRowOfPlane: ofPlane(({ bytesPerRow }) => bytesPerRow),
    _CVPixelBufferGetExtendedPixels: (a) => {
      const { left, right, top, bottom } = edges(a);
      store(host, a(EdgeWord.Left), left);
      store(host, a(EdgeWord.Right), right);
      store(host, a(EdgeWord.Top), top);
      store(host, a(EdgeWord.Bottom), bottom);
    },
    _CVPixelBufferFillExtendedPixels: (a) => {
      const buffer = buffers.get(a(0));
      if (!buffer) return VideoStatus.InvalidArgument;
      return fillExtendedPixels(host, buffer) ? VideoStatus.Ok : VideoStatus.Unsupported;
    },
  };
}
