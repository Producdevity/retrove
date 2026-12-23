import type { GuestArguments } from "../../../ios/objc/host";
import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import {
  hostNow,
  nanoseconds,
  readTimeStamp,
  seconds,
  stampFlags,
  Valid,
  writeTimeStamp,
} from "../../toolbox/time-stamp";
import type { TimeStamp } from "../../toolbox/time-stamp";
import { QueueStatus } from "../audio-queue-state";

const Argument = { Queue: 0, Stamp: 1, Flags: 2, Output: 2 } as const;

/** The clock of the output device: its sample time follows the audio context. */
interface Device {
  readonly rate: number;
  readonly now: Required<TimeStamp> & { sample: number; host: number };
}
/** Fills in whichever of the sample and host time `stamp` lacks. */
function complete({ now, rate }: Device, stamp: TimeStamp): TimeStamp | undefined {
  const { sample, host } = stamp;
  if (sample !== undefined)
    return { ...now, sample, host: host ?? now.host + nanoseconds((sample - now.sample) / rate) };
  if (host === undefined) return undefined;
  return { ...now, host, sample: now.sample + seconds(host - now.host) * rate };
}

/** The AudioQueue functions that ask about the output device's clock. */
export function deviceTime(host: ToolboxHost): ToolboxFunctions {
  const { cpu } = host.runtime;
  const withDevice = (args: GuestArguments, run: (device: Device) => number): number => {
    if (!host.queues.open.has(args(Argument.Queue)) || !args(Argument.Stamp))
      return QueueStatus.Invalid;
    const context = host.queues.audio();
    if (!context || context.state === "closed") return QueueStatus.NoDevice;
    const { sampleRate: rate, currentTime } = context;
    return run({ rate, now: { sample: currentTime * rate, host: hostNow(), rate: 1 } });
  };
  return {
    _AudioQueueDeviceGetCurrentTime: (args) =>
      withDevice(args, ({ now }) => {
        writeTimeStamp(cpu, args(Argument.Stamp), now);
        return 0;
      }),
    _AudioQueueDeviceGetNearestStartTime: (args) =>
      withDevice(args, (device) => {
        const at = args(Argument.Stamp),
          wanted = complete(device, readTimeStamp(cpu, at));
        if (args(Argument.Flags) || !wanted) return QueueStatus.Invalid;
        const passed = (wanted.sample ?? 0) < device.now.sample;
        writeTimeStamp(cpu, at, passed ? device.now : wanted);
        return 0;
      }),
    _AudioQueueDeviceTranslateTime: (args) =>
      withDevice(args, (device) => {
        const output = args(Argument.Output),
          time = complete(device, readTimeStamp(cpu, args(Argument.Stamp)));
        if (!output || !time) return QueueStatus.Invalid;
        // The flags of the output say which times the caller wants.
        const wanted = stampFlags(cpu, output);
        writeTimeStamp(cpu, output, {
          sample: wanted & Valid.Sample ? time.sample : undefined,
          host: wanted & Valid.Host ? time.host : undefined,
          rate: wanted & Valid.Rate ? time.rate : undefined,
        });
        return 0;
      }),
  };
}
