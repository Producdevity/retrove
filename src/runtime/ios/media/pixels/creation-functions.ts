import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import type { MediaHost } from "../objects/media-host";
import { readAttributes } from "./buffer-attributes";
import { allocateBuffer, wrapBytes, wrapPlanes } from "./create-buffers";
import { VideoStatus } from "./pixel-buffers";
import type { PixelBuffer, PixelBuffers, Plane } from "./pixel-buffers";
import { pixelFormatOf } from "./pixel-formats";
import type { PixelFormat } from "./pixel-formats";

const Word = { Allocator: 0, Width: 1, Height: 2, Format: 3 } as const;
const PlainWord = { Attributes: 4, Result: 5 } as const;
const BytesWord = { Base: 4, BytesPerRow: 5, Release: 6, Context: 7, Result: 9 } as const;
const PlanarWord = {
  Descriptor: 4,
  DataSize: 5,
  Count: 6,
  Addresses: 7,
  Widths: 8,
  Heights: 9,
  BytesPerRow: 10,
  Release: 11,
  Context: 12,
  Result: 14,
} as const;
const MAX_PLANES = 4;

/** Checks what all three functions take, then hands the created buffer to the caller. */
async function deliver(
  host: MediaHost,
  buffers: PixelBuffers,
  a: Arguments,
  resultWord: number,
  create: (format: PixelFormat) => Promise<PixelBuffer | number> | PixelBuffer | number,
): Promise<number> {
  const result = a(resultWord);
  if (!result) return VideoStatus.InvalidArgument;
  host.write(result, 0);
  if (allocatorDenied(host, a(Word.Allocator))) return VideoStatus.AllocationFailed;
  if (!a(Word.Width) || !a(Word.Height)) return VideoStatus.InvalidSize;
  const format = pixelFormatOf(a(Word.Format));
  if (!format) return VideoStatus.InvalidPixelFormat;
  const created = await create(format);
  if (typeof created === "number") return created;
  host.write(result, buffers.create(created));
  return VideoStatus.Ok;
}
function readPlanes(host: MediaHost, a: Arguments): Plane[] {
  const entry = (word: number, index: number) => host.read(a(word) + index * WORD_BYTES);
  return Array.from({ length: a(PlanarWord.Count) }, (_, index) => ({
    address: entry(PlanarWord.Addresses, index),
    width: entry(PlanarWord.Widths, index),
    height: entry(PlanarWord.Heights, index),
    bytesPerRow: entry(PlanarWord.BytesPerRow, index),
  }));
}

/** CVPixelBufferCreate and its variants over memory of the app. */
export function creationFunctions(
  host: MediaHost,
  buffers: PixelBuffers,
): Record<string, CoreFoundationFunction> {
  const size = (a: Arguments) => ({ width: a(Word.Width), height: a(Word.Height) });
  return {
    _CVPixelBufferCreate: (a) =>
      deliver(host, buffers, a, PlainWord.Result, async (format) => {
        const attributes = readAttributes(host, a(PlainWord.Attributes));
        if (!attributes) return VideoStatus.InvalidAttributes;
        const buffer = await allocateBuffer(host, format, size(a), attributes);
        if (buffer === "too large") return VideoStatus.InvalidSize;
        return buffer ?? VideoStatus.AllocationFailed;
      }),
    _CVPixelBufferCreateWithBytes: (a) =>
      deliver(host, buffers, a, BytesWord.Result, (format) =>
        !a(BytesWord.Base) || format.planar
          ? VideoStatus.InvalidArgument
          : wrapBytes(
              host,
              format,
              size(a),
              { address: a(BytesWord.Base), bytesPerRow: a(BytesWord.BytesPerRow) },
              { target: a(BytesWord.Release), context: a(BytesWord.Context) },
            ),
      ),
    _CVPixelBufferCreateWithPlanarBytes: (a) =>
      deliver(host, buffers, a, PlanarWord.Result, (format) => {
        const count = a(PlanarWord.Count);
        if (!count || count > MAX_PLANES) return VideoStatus.InvalidArgument;
        const planes = readPlanes(host, a);
        if (planes.some(({ address }) => !address)) return VideoStatus.InvalidArgument;
        return wrapPlanes(
          host,
          format,
          size(a),
          { descriptor: a(PlanarWord.Descriptor), dataSize: a(PlanarWord.DataSize), planes },
          { target: a(PlanarWord.Release), context: a(PlanarWord.Context) },
        );
      }),
  };
}
