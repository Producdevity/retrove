import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import { deliver, entriesFit } from "./creation-functions";
import type { SampleParts } from "./creation-functions";
import { SampleStatus } from "./sample-buffers";
import type { SampleBuffer, Samples } from "./sample-buffers";
import { readTimings, timingsOf } from "./sample-timing";

const NO_CALLBACK = { target: 0, context: 0 };

const sizeAt = ({ sizes }: SampleBuffer, index: number): number => sizes[index] ?? sizes[0] ?? 0;
/** The bytes that the samples before `index` take. */
export function sampleOffset(buffer: SampleBuffer, index: number): number {
  if (buffer.sizes.length === 1) return index * sizeAt(buffer, 0);
  return buffer.sizes.slice(0, index).reduce((total, size) => total + size, 0);
}

/** The allocator, the sample buffer to copy from, and where the new one goes. */
type Parties = readonly [allocator: number, source: number, result: number];

function copiers(host: MediaHost, { samples, blocks }: SampleParts) {
  /** Creates the derived buffer and lets it share attachments and readiness with its source. */
  const derive = async (
    [allocator, source, result]: Parties,
    start: number,
    changes: Partial<Samples>,
  ): Promise<number> => {
    const original = samples.get(source);
    if (!original) return samples.absence(source);
    const status = deliver(host, samples, allocator, result, {
      ...original,
      makeReady: NO_CALLBACK,
      ready: samples.isReady(source),
      ...changes,
    });
    if (status !== SampleStatus.Ok) return status;
    const copy = host.read(result);
    await samples.copyAttachments(source, copy, start);
    if (!samples.isReady(source)) await samples.track(copy, source);
    return SampleStatus.Ok;
  };
  const range = async (parties: Parties, start: number, count: number): Promise<number> => {
    const buffer = samples.get(parties[1]);
    if (!buffer) return samples.absence(parties[1]);
    if (start < 0 || count < 1 || start + count > buffer.count)
      return SampleStatus.SampleIndexOutOfRange;
    if (!buffer.sizes.length)
      return count === buffer.count ? derive(parties, 0, {}) : SampleStatus.CannotSubdivide;
    const offset = sampleOffset(buffer, start),
      part = buffer.data ? blocks.create() : 0;
    if (part)
      blocks.append(part, {
        buffer: buffer.data,
        offset,
        length: sampleOffset(buffer, start + count) - offset,
      });
    const status = await derive(parties, start, {
      data: part,
      count,
      timings: timingsOf(buffer, start, count),
      sizes: buffer.sizes.length === 1 ? buffer.sizes : buffer.sizes.slice(start, start + count),
      packets: undefined,
    });
    if (part) await host.release(part);
    return status;
  };
  return { derive, range };
}

/** The functions that make sample buffers from other sample buffers. */
export function copyFunctions(
  host: MediaHost,
  parts: SampleParts,
): Record<string, CoreFoundationFunction> {
  const { samples } = parts,
    { derive, range } = copiers(host, parts);
  return {
    _CMSampleBufferCreateCopy: async (a) => {
      const source = a(Argument.Second),
        status = await derive([a(0), source, a(Argument.Third)], 0, {}),
        outputTime = samples.get(source)?.outputTime;
      const copy = status === SampleStatus.Ok ? samples.get(host.read(a(Argument.Third))) : null;
      if (copy) copy.outputTime = outputTime;
      return status;
    },
    _CMSampleBufferCreateCopyWithNewTiming: (a) => {
      const count = a(Argument.Third),
        source = a(Argument.Second);
      if (!entriesFit(count, samples.get(source)?.count ?? 0))
        return SampleStatus.InvalidEntryCount;
      if (count && !a(Argument.Fourth)) return SampleStatus.RequiredParameterMissing;
      return derive([a(0), source, a(Argument.Fifth)], 0, {
        timings: readTimings(host, a(Argument.Fourth), count),
      });
    },
    _CMSampleBufferCopySampleBufferForRange: (a) =>
      range(
        [a(0), a(Argument.Second), a(Argument.Fifth)],
        a(Argument.Third) | 0,
        a(Argument.Fourth) | 0,
      ),
    _CMSampleBufferCallForEachSample: async (a) => {
      const [source, callback, context] = [a(0), a(Argument.Second), a(Argument.Third)],
        buffer = samples.get(source);
      if (!buffer) return samples.absence(source);
      if (!callback) return SampleStatus.RequiredParameterMissing;
      if (!buffer.sizes.length) return SampleStatus.CannotSubdivide;
      const result = host.zero(Uint32Array.BYTES_PER_ELEMENT);
      let status: number = SampleStatus.Ok;
      for (let index = 0; index < buffer.count && !status; index++) {
        status = await range([0, source, result], index, 1);
        if (status) break;
        const sample = host.read(result);
        status = (await host.callGuest(callback, [sample, index, context])) | 0;
        await host.release(sample);
      }
      host.heap.free(result);
      return status;
    },
  };
}
