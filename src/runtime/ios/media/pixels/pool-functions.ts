import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { CoreVideoSymbols } from "../core-video-symbols";
import { newDictionary, numberIn, textEntries } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { readAttributes } from "./buffer-attributes";
import type { BufferPools } from "./buffer-pools";
import { VideoStatus } from "./pixel-buffers";
import { pixelFormatOf } from "./pixel-formats";

const FLUSH_EXCESS_BUFFERS = 1;
const DEFAULT_AGE_SECONDS = 1;

/** A copy of a dictionary that keeps objects which are no property list, such as an allocator. */
async function copyDictionary(host: MediaHost, dictionary: number): Promise<number> {
  if (!dictionary) return 0;
  const copy = await newDictionary(host);
  await host.send(copy, "addEntriesFromDictionary:", [dictionary]);
  return copy;
}

/** A pool for the dictionaries of an app, or the reason there is none. */
export async function createPool(
  host: MediaHost,
  pools: BufferPools,
  poolDictionary: number,
  bufferDictionary: number,
): Promise<{ readonly pool: number } | number> {
  const attributes = readAttributes(host, bufferDictionary);
  if (!attributes?.width || !attributes.height || attributes.format === undefined)
    return VideoStatus.InvalidAttributes;
  const format = pixelFormatOf(attributes.format);
  if (!format) return VideoStatus.InvalidPixelFormat;
  const settings = textEntries(host, poolDictionary);
  const number = (key: string, missing: number) =>
    Number(numberIn(host, settings.get(key)) ?? missing);
  const pool = pools.create({
    format,
    size: { width: attributes.width, height: attributes.height },
    attributes,
    minimumCount: number(CoreVideoSymbols._kCVPixelBufferPoolMinimumBufferCountKey, 0),
    maximumAge: number(
      CoreVideoSymbols._kCVPixelBufferPoolMaximumBufferAgeKey,
      DEFAULT_AGE_SECONDS,
    ),
    poolDictionary: await copyDictionary(host, poolDictionary),
    bufferDictionary: await copyDictionary(host, bufferDictionary),
  });
  return { pool };
}

export function poolFunctions(
  host: MediaHost,
  pools: BufferPools,
): Record<string, CoreFoundationFunction> {
  const take = async (
    allocator: number,
    pool: number,
    result: number,
    threshold?: number,
  ): Promise<number> => {
    if (!result) return VideoStatus.InvalidArgument;
    host.write(result, 0);
    if (allocatorDenied(host, allocator)) return VideoStatus.AllocationFailed;
    const taken = await pools.take(pool, threshold);
    if (typeof taken === "number") return taken;
    host.write(result, taken.buffer);
    return VideoStatus.Ok;
  };
  return {
    _CVPixelBufferPoolCreate: async (a) => {
      const [poolDictionary, bufferDictionary, result] = [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
      ];
      if (!result) return VideoStatus.InvalidArgument;
      host.write(result, 0);
      if (allocatorDenied(host, a(0))) return VideoStatus.AllocationFailed;
      const made = await createPool(host, pools, poolDictionary, bufferDictionary);
      if (typeof made === "number") return made;
      host.write(result, made.pool);
      return VideoStatus.Ok;
    },
    _CVPixelBufferPoolCreatePixelBuffer: (a) => take(a(0), a(Argument.Second), a(Argument.Third)),
    _CVPixelBufferPoolCreatePixelBufferWithAuxAttributes: (a) => {
      const threshold = numberIn(
        host,
        textEntries(host, a(Argument.Third)).get(
          CoreVideoSymbols._kCVPixelBufferPoolAllocationThresholdKey,
        ),
      );
      return take(
        a(0),
        a(Argument.Second),
        a(Argument.Fourth),
        threshold === undefined ? undefined : Number(threshold),
      );
    },
    _CVPixelBufferPoolGetAttributes: (a) => pools.get(a(0))?.poolDictionary ?? 0,
    _CVPixelBufferPoolGetPixelBufferAttributes: (a) => pools.get(a(0))?.bufferDictionary ?? 0,
    _CVPixelBufferPoolFlush: (a) =>
      pools.flush(a(0), !!(a(Argument.Second) & FLUSH_EXCESS_BUFFERS)),
  };
}
