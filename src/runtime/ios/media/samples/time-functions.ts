import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { timeBytes } from "../core-media-time";
import type { MediaHost } from "../objects/media-host";
import { isValid } from "../time/arithmetic";
import { timeArgument } from "../time/functions";
import { INVALID } from "../time/rational";
import type { Time } from "../time/rational";
import type { OutputTimes } from "./output-times";
import { SampleStatus } from "./sample-buffers";
import type { SampleBuffer, SampleBuffers } from "./sample-buffers";
import { earliestPresentation, timingAt, totalDuration } from "./sample-timing";

/** The times of a whole sample buffer, as stored and as its attachments trim and stretch them. */
export function sampleTimeFunctions(
  host: MediaHost,
  samples: SampleBuffers,
  output: OutputTimes,
): Record<string, CoreFoundationFunction> {
  const stored =
    (read: (buffer: SampleBuffer) => Time): CoreFoundationFunction =>
    (a) => {
      const buffer = samples.get(a(1));
      host.cpu.write(a(0), timeBytes(buffer ? read(buffer) : INVALID));
      return a(0);
    };
  const changed =
    (read: (pointer: number) => Promise<Time>): CoreFoundationFunction =>
    async (a) => {
      const result = a(0);
      host.cpu.write(result, timeBytes(await read(a(1))));
      return result;
    };
  return {
    _CMSampleBufferGetDuration: stored(totalDuration),
    _CMSampleBufferGetPresentationTimeStamp: stored(earliestPresentation),
    _CMSampleBufferGetDecodeTimeStamp: stored((buffer) => timingAt(buffer, 0)?.decode ?? INVALID),
    _CMSampleBufferGetOutputDuration: changed(output.duration),
    _CMSampleBufferGetOutputPresentationTimeStamp: changed(output.presentation),
    _CMSampleBufferGetOutputDecodeTimeStamp: changed(output.decode),
    _CMSampleBufferSetOutputPresentationTimeStamp: (a) => {
      const buffer = samples.get(a(0)),
        time = timeArgument(a, 1);
      if (!buffer) return samples.absence(a(0));
      buffer.outputTime = isValid(time) ? time : undefined;
      return SampleStatus.Ok;
    },
  };
}
