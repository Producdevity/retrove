import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { CoreMediaSymbols } from "../core-media-symbols";
import { timeBytes } from "../core-media-time";
import { numberIn } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { add, isValid, multiplyByDouble, subtract } from "../time/arithmetic";
import { dictionaryTime } from "../time/dictionaries";
import { timeArgument } from "../time/functions";
import { INVALID, ZERO_TIME } from "../time/rational";
import type { Time } from "../time/rational";
import { SampleStatus } from "./sample-buffers";
import type { SampleBuffer, SampleBuffers } from "./sample-buffers";
import { earliestPresentation, timingAt, totalDuration } from "./sample-timing";

type TimeOf = (buffer: SampleBuffer, pointer: number) => Time | Promise<Time>;

/** The times of a whole sample buffer, as stored and as its attachments trim and stretch them. */
export function sampleTimeFunctions(
  host: MediaHost,
  samples: SampleBuffers,
): Record<string, CoreFoundationFunction> {
  const { attachments } = samples;
  const trim = async (pointer: number, key: string): Promise<Time> => {
    const dictionary = attachments.named(pointer, key);
    return dictionary ? dictionaryTime(host, dictionary) : ZERO_TIME;
  };
  const trimmedStart = (pointer: number) =>
    trim(pointer, CoreMediaSymbols._kCMSampleBufferAttachmentKey_TrimDurationAtStart);
  const trimmedEnd = (pointer: number) =>
    trim(pointer, CoreMediaSymbols._kCMSampleBufferAttachmentKey_TrimDurationAtEnd);
  const attachedNumber = (pointer: number, key: string) =>
    numberIn(host, attachments.named(pointer, key));
  const stretched = (pointer: number, time: Time): Time => {
    const speed = Number(
      attachedNumber(pointer, CoreMediaSymbols._kCMSampleBufferAttachmentKey_SpeedMultiplier) ?? 1,
    );
    return speed === 1 ? time : multiplyByDouble(time, 1 / speed);
  };
  const isReversed = (pointer: number): boolean =>
    !!attachedNumber(pointer, CoreMediaSymbols._kCMSampleBufferAttachmentKey_Reverse);

  const duration: TimeOf = (buffer) => totalDuration(buffer);
  const presentation: TimeOf = (buffer) => earliestPresentation(buffer);
  const decode: TimeOf = (buffer) => timingAt(buffer, 0)?.decode ?? INVALID;
  const outputDuration: TimeOf = async (buffer, pointer) => {
    const shown = subtract(totalDuration(buffer), await trimmedStart(pointer));
    return stretched(pointer, subtract(shown, await trimmedEnd(pointer)));
  };
  const outputPresentation: TimeOf = async (buffer, pointer) => {
    if (buffer.outputTime) return buffer.outputTime;
    const start = earliestPresentation(buffer);
    if (!isReversed(pointer)) return add(start, await trimmedStart(pointer));
    return subtract(add(start, totalDuration(buffer)), await trimmedEnd(pointer));
  };
  const outputDecode: TimeOf = async (buffer, pointer) => {
    const ahead = subtract(await decode(buffer, pointer), earliestPresentation(buffer));
    return add(await outputPresentation(buffer, pointer), stretched(pointer, ahead));
  };
  const returns =
    (read: TimeOf): CoreFoundationFunction =>
    async (a) => {
      const [result, pointer] = [a(0), a(1)],
        buffer = samples.get(pointer);
      host.cpu.write(result, timeBytes(buffer ? await read(buffer, pointer) : INVALID));
      return result;
    };
  return {
    _CMSampleBufferGetDuration: returns(duration),
    _CMSampleBufferGetPresentationTimeStamp: returns(presentation),
    _CMSampleBufferGetDecodeTimeStamp: returns(decode),
    _CMSampleBufferGetOutputDuration: returns(outputDuration),
    _CMSampleBufferGetOutputPresentationTimeStamp: returns(outputPresentation),
    _CMSampleBufferGetOutputDecodeTimeStamp: returns(outputDecode),
    _CMSampleBufferSetOutputPresentationTimeStamp: (a) => {
      const buffer = samples.get(a(0)),
        time = timeArgument(a, 1);
      if (!buffer) return samples.absence(a(0));
      buffer.outputTime = isValid(time) ? time : undefined;
      return SampleStatus.Ok;
    },
  };
}
