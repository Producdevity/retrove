import { CoreMediaSymbols } from "../core-media-symbols";
import { numberIn } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { add, multiplyByDouble, subtract } from "../time/arithmetic";
import { dictionaryTime } from "../time/dictionaries";
import { INVALID, ZERO_TIME } from "../time/rational";
import type { Time } from "../time/rational";
import type { SampleBuffer, SampleBuffers } from "./sample-buffers";
import { earliestPresentation, timingAt, totalDuration } from "./sample-timing";

type TimeOf = (pointer: number) => Promise<Time>;
/** How attachments change when and how fast a sample buffer is shown. */
export interface OutputEffects {
  readonly trimmedStart: Time;
  readonly trimmedEnd: Time;
  readonly speed: number;
  readonly reversed: boolean;
}
/** The times of whole sample buffers as their attachments trim and stretch them. */
export interface OutputTimes {
  readonly duration: TimeOf;
  readonly presentation: TimeOf;
  readonly decode: TimeOf;
  readonly effects: (pointer: number) => Promise<OutputEffects>;
}

export const stretched = (time: Time, { speed }: Pick<OutputEffects, "speed">): Time =>
  speed === 1 ? time : multiplyByDouble(time, 1 / speed);

export function outputTimes(host: MediaHost, samples: SampleBuffers): OutputTimes {
  const { attachments } = samples;
  const trim = async (pointer: number, key: string): Promise<Time> => {
    const dictionary = attachments.named(pointer, key);
    return dictionary ? dictionaryTime(host, dictionary) : ZERO_TIME;
  };
  const attachedNumber = (pointer: number, key: string) =>
    numberIn(host, attachments.named(pointer, key));
  const effects = async (pointer: number): Promise<OutputEffects> => ({
    trimmedStart: await trim(
      pointer,
      CoreMediaSymbols._kCMSampleBufferAttachmentKey_TrimDurationAtStart,
    ),
    trimmedEnd: await trim(
      pointer,
      CoreMediaSymbols._kCMSampleBufferAttachmentKey_TrimDurationAtEnd,
    ),
    speed: Number(
      attachedNumber(pointer, CoreMediaSymbols._kCMSampleBufferAttachmentKey_SpeedMultiplier) ?? 1,
    ),
    reversed: !!attachedNumber(pointer, CoreMediaSymbols._kCMSampleBufferAttachmentKey_Reverse),
  });
  const presentationOf = async (buffer: SampleBuffer, pointer: number): Promise<Time> => {
    if (buffer.outputTime) return buffer.outputTime;
    const start = earliestPresentation(buffer),
      { reversed, trimmedStart, trimmedEnd } = await effects(pointer);
    return reversed
      ? subtract(add(start, totalDuration(buffer)), trimmedEnd)
      : add(start, trimmedStart);
  };
  const returns =
    (read: (buffer: SampleBuffer, pointer: number) => Promise<Time>): TimeOf =>
    async (pointer) => {
      const buffer = samples.get(pointer);
      return buffer ? read(buffer, pointer) : INVALID;
    };
  return {
    effects,
    presentation: returns(presentationOf),
    duration: returns(async (buffer, pointer) => {
      const changes = await effects(pointer),
        shown = subtract(totalDuration(buffer), changes.trimmedStart);
      return stretched(subtract(shown, changes.trimmedEnd), changes);
    }),
    decode: returns(async (buffer, pointer) => {
      const decode = timingAt(buffer, 0)?.decode ?? INVALID,
        ahead = subtract(decode, earliestPresentation(buffer));
      return add(await presentationOf(buffer, pointer), stretched(ahead, await effects(pointer)));
    }),
  };
}
