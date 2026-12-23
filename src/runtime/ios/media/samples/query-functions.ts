import { WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import { store } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { sampleOffset } from "./copy-functions";
import type { SampleParts } from "./creation-functions";
import { SampleStatus } from "./sample-buffers";
import type { SampleBuffer } from "./sample-buffers";
import { TIMING_BYTES, timingAt, writeTiming } from "./sample-timing";

/** Array queries take the buffer, the room in entries, the array, and where to put its size. */
const ArrayWord = { Room: 1, Array: 2, Needed: 3 } as const;

/** Fills an array the caller sized, or tells how many entries it needs. */
export function fill(
  host: MediaHost,
  a: Arguments,
  count: number,
  write: (address: number) => void,
): number {
  const [room, array] = [a(ArrayWord.Room) | 0, a(ArrayWord.Array)];
  store(host, a(ArrayWord.Needed), count);
  if (!array) return a(ArrayWord.Needed) ? SampleStatus.Ok : SampleStatus.RequiredParameterMissing;
  if (room < count) return SampleStatus.ArrayTooSmall;
  write(array);
  return SampleStatus.Ok;
}

function stateFunctions({ samples, blocks }: SampleParts): Record<string, CoreFoundationFunction> {
  return {
    _CMSampleBufferSetDataBuffer: (a) =>
      blocks.exists(a(Argument.Second))
        ? samples.setData(a(0), a(Argument.Second))
        : SampleStatus.RequiredParameterMissing,
    _CMSampleBufferSetDataReady: (a) => samples.markReady(a(0)),
    _CMSampleBufferDataIsReady: (a) => Number(samples.isReady(a(0))),
    _CMSampleBufferMakeDataReady: (a) => samples.makeReady(a(0)),
    _CMSampleBufferTrackDataReadiness: (a) => samples.track(a(0), a(Argument.Second)),
    _CMSampleBufferInvalidate: (a) => samples.invalidate(a(0)),
    _CMSampleBufferSetInvalidateCallback: (a) => {
      const buffer = samples.get(a(0)),
        target = a(Argument.Second);
      if (!buffer) return samples.absence(a(0));
      buffer.invalidate = target
        ? { target, context: [a(Argument.Third), a(Argument.Fourth)] }
        : undefined;
      return SampleStatus.Ok;
    },
    _CMSampleBufferIsValid: (a) => Number(samples.get(a(0)) !== undefined),
    _CMSampleBufferGetSampleAttachmentsArray: (a) =>
      samples.sampleAttachments(a(0), !!a(Argument.Second)),
  };
}

/** The functions that read or change one sample buffer, apart from its overall times. */
export function queryFunctions(
  host: MediaHost,
  parts: SampleParts,
): Record<string, CoreFoundationFunction> {
  const { samples } = parts;
  const query =
    (read: (buffer: SampleBuffer) => number): CoreFoundationFunction =>
    (a) => {
      const buffer = samples.get(a(0));
      return buffer ? read(buffer) : 0;
    };
  return {
    ...stateFunctions(parts),
    _CMSampleBufferGetDataBuffer: query(({ data }) => data),
    _CMSampleBufferGetImageBuffer: query(({ image }) => image),
    _CMSampleBufferGetFormatDescription: query(({ format }) => format),
    _CMSampleBufferGetNumSamples: query(({ count }) => count),
    _CMSampleBufferGetTotalSampleSize: query((buffer) => sampleOffset(buffer, buffer.count)),
    _CMSampleBufferGetSampleSize: (a) => {
      const buffer = samples.get(a(0)),
        index = a(Argument.Second);
      return buffer && index < buffer.count ? (buffer.sizes[index] ?? buffer.sizes[0] ?? 0) : 0;
    },
    _CMSampleBufferGetSampleSizeArray: (a) => {
      const buffer = samples.get(a(0));
      if (!buffer) return samples.absence(a(0));
      const { sizes } = buffer;
      const status = fill(host, a, sizes.length, (array) =>
        sizes.forEach((size, index) => host.write(array + index * WORD_BYTES, size)),
      );
      return sizes.length ? status : SampleStatus.BufferHasNoSampleSizes;
    },
    _CMSampleBufferGetSampleTimingInfoArray: (a) => {
      const buffer = samples.get(a(0));
      if (!buffer) return samples.absence(a(0));
      const { timings } = buffer;
      const status = fill(host, a, timings.length, (array) =>
        timings.forEach((timing, index) => writeTiming(host, array + index * TIMING_BYTES, timing)),
      );
      return timings.length ? status : SampleStatus.BufferHasNoSampleTimingInfo;
    },
    _CMSampleBufferGetSampleTimingInfo: (a) => {
      const buffer = samples.get(a(0)),
        index = a(Argument.Second);
      if (!buffer) return samples.absence(a(0));
      if (!buffer.timings.length) return SampleStatus.BufferHasNoSampleTimingInfo;
      const timing = index < buffer.count ? timingAt(buffer, index) : undefined;
      if (!timing) return SampleStatus.SampleIndexOutOfRange;
      if (!a(Argument.Third)) return SampleStatus.RequiredParameterMissing;
      writeTiming(host, a(Argument.Third), timing);
      return SampleStatus.Ok;
    },
  };
}
