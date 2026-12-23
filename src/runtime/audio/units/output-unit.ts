import { OutputLead } from "../stream-output";
import { preloadStreamWorklet } from "../worklet-stream";
import { AudioStatus } from "./audio-state";
import type { AudioRuntime, OutputUnit } from "./audio-state";
import { renderWork } from "./audio-render";
import { defaultStream, parseStream } from "./audio-stream";
import { UnitProperty, UnitScope } from "./audio-unit-properties";
import { announceProperty } from "./audio-unit-extras";
import { sourceMixer } from "./connections";
import { RenderBlock } from "./render-block";

const DEFAULT_MAXIMUM_FRAMES = 4096;
const MIN_FRAMES = 64;

export function newOutputUnit(): OutputUnit {
  const raw = defaultStream(),
    format = parseStream(raw);
  if (!format) throw new Error("Invalid default RemoteIO stream format");
  return {
    raw,
    format,
    maximum: DEFAULT_MAXIMUM_FRAMES,
    source: null,
    work: 0,
    block: null,
    planar: [],
    lastError: 0,
    load: null,
    frames: 0,
    samples: 0,
    peak: 0,
    underruns: 0,
    started: false,
    thread: undefined,
    announced: false,
    stopBy: 0,
    cut: false,
    time: 0,
    frame: 0,
    lead: new OutputLead(),
    resampler: null,
    settled: 0,
    sources: new Set(),
    stream: null,
    listeners: [],
    notifies: [],
  };
}

export function initializeOutput(runtime: AudioRuntime, unit: OutputUnit): number {
  if (unit.work) return 0;
  if (!unit.source) return AudioStatus.NoCallback;
  runtime.context ??= runtime.getAudioContext() ?? undefined;
  const { context } = runtime;
  if (!context || context.state === "closed") return AudioStatus.Allocation;
  preloadStreamWorklet(context);
  const maximum = Math.min(
    unit.maximum,
    sourceMixer(runtime, unit.source)?.maximum ?? unit.maximum,
  );
  const wanted = Math.min(maximum, Math.round(runtime.session.duration * unit.format.rate));
  let frames = MIN_FRAMES;
  while (frames < wanted && frames << 1 <= maximum) frames <<= 1;
  unit.frames = frames;
  unit.samples = 0;
  unit.work = runtime.heap.alloc(RenderBlock.bytes(unit.format, frames));
  if (!unit.work) return AudioStatus.Allocation;
  unit.block = new RenderBlock(unit.work, unit.format, frames);
  unit.planar = Array.from({ length: unit.format.channels }, () => new Float32Array(frames));
  return 0;
}

export function startOutput(runtime: AudioRuntime, unit: OutputUnit): number {
  if (!unit.work) return AudioStatus.Uninitialized;
  unit.thread ??= runtime.threads.start(renderWork(runtime, unit));
  if (!unit.thread) return AudioStatus.Allocation;
  if (!unit.started) {
    unit.time = 0;
    unit.frame = 0;
  }
  unit.started = true;
  unit.stopBy = 0;
  return 0;
}

/** Starts or stops `unit` through `change` and tells the guest listeners of IsRunning about it. */
export function changeRunning(
  runtime: AudioRuntime,
  id: number,
  unit: OutputUnit,
  change: () => number,
): number | Promise<number> {
  const status = change();
  if (status || unit.announced === unit.started) return status;
  unit.announced = unit.started;
  if (!unit.listeners.some((entry) => entry.property === UnitProperty.IsRunning)) return status;
  return announceProperty(runtime, id, UnitProperty.IsRunning, UnitScope.Global).then(() => status);
}
