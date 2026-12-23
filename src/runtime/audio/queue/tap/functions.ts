import { write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import { LINEAR_PCM, streamDescription } from "../../files/audio-file-format";
import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { QueueStatus } from "../audio-queue-state";
import type { AudioQueue } from "../audio-queue-state";
import { deviceTime } from "./device-time";
import { ProcessingTap, TAP_FRAMES, TapFlag } from "./processing-tap";

const Status = { TooManyTaps: -66670, InvalidContext: -66669, InvalidType: -66667 } as const;
const New = { Queue: 0, Callback: 1, Client: 2, Flags: 3, Maximum: 4, Format: 5, Tap: 6 } as const;
const Source = { Tap: 0, Frames: 1, Flags: 3, Produced: 4, List: 5 } as const;
const Time = { Sample: 1, Frames: 2 } as const;
const FIRST_TAP = 0x7a90000;
const BITS = 32;
const SAMPLE_BYTES = 4;
/** Packed, planar native floats. */
const FLOAT_FLAGS = 41;

const processingFormat = ({ f }: AudioQueue): Uint8Array =>
  streamDescription({
    rate: f.rate,
    format: LINEAR_PCM,
    flags: FLOAT_FLAGS,
    packetBytes: SAMPLE_BYTES,
    packetFrames: 1,
    frameBytes: SAMPLE_BYTES,
    channels: f.channels,
    bits: BITS,
  });

function processingTaps(host: ToolboxHost): ToolboxFunctions {
  const { runtime } = host,
    { cpu } = runtime,
    taps = new Map<number, ProcessingTap>();
  let next = FIRST_TAP;
  const create = (args: GuestArguments): number => {
    const queue = host.queues.open.get(args(New.Queue)),
      [proc, client, flags, output] = [
        args(New.Callback),
        args(New.Client),
        args(New.Flags),
        args(New.Tap),
      ];
    if (!queue || !proc || !output) return QueueStatus.Invalid;
    if (!(flags & TapFlag.PreEffects) === !(flags & TapFlag.PostEffects)) return Status.InvalidType;
    if (queue.process) return Status.TooManyTaps;
    const tap = new ProcessingTap(runtime, queue, next, { proc, client, flags });
    if (!tap.ready) return QueueStatus.Memory;
    queue.process = (item) => tap.process(item);
    taps.set(next, tap);
    if (args(New.Maximum)) write32(cpu, args(New.Maximum), TAP_FRAMES);
    if (args(New.Format)) cpu.write(args(New.Format), processingFormat(queue));
    write32(cpu, output, next++);
    return 0;
  };
  return {
    _AudioQueueProcessingTapNew: create,
    _AudioQueueProcessingTapDispose: (args) => {
      const tap = taps.get(args(0));
      if (!tap) return QueueStatus.Invalid;
      taps.delete(args(0));
      tap.close();
      return 0;
    },
    _AudioQueueProcessingTapGetSourceAudio: (args) => {
      const tap = taps.get(args(Source.Tap)),
        list = args(Source.List);
      if (!tap || !list) return QueueStatus.Invalid;
      const given = tap.source(args(Source.Frames), list);
      if (!given) return Status.InvalidContext;
      if (args(Source.Flags)) write32(cpu, args(Source.Flags), given.flags);
      if (args(Source.Produced)) write32(cpu, args(Source.Produced), given.frames);
      return 0;
    },
    _AudioQueueProcessingTapGetQueueTime: (args) => {
      const tap = taps.get(args(0));
      if (!tap) return QueueStatus.Invalid;
      const { time } = tap;
      if (!time) return Status.InvalidContext;
      if (args(Time.Sample))
        cpu.write(args(Time.Sample), new Uint8Array(Float64Array.of(time.sample).buffer));
      if (args(Time.Frames)) write32(cpu, args(Time.Frames), time.frames);
      return 0;
    },
  };
}

export const queueFunctions = (host: ToolboxHost): ToolboxFunctions => ({
  ...processingTaps(host),
  ...deviceTime(host),
});
