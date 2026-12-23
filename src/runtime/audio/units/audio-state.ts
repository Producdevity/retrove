import type { GuestMemory } from "../../memory/guest-memory";
import type { OutputLead, StreamResampler } from "../stream-output";
import type { WorkletStream } from "../worklet-stream";
import type { AudioContextSource, GuestCall, GuestHeap } from "../guest-host";
import type { GuestArguments, HostRepeat, HostWait } from "../../ios/objc/host";
import { CALLBACK_WAIT_MS, onceIdle, type AudioThread, type AudioThreads } from "../audio-threads";
import { tag } from "../files/audio-file-format";
import type { SessionObjects } from "./session-model";
import type { OutputFormat } from "./audio-stream";
import type { InputSource, MixerUnit } from "./mixer/mixer-state";
import type { RenderBlock } from "./render-block";
import type { RenderLoad } from "./render-load";

export const AudioStatus = {
  Parameter: -50,
  Rendering: -10863,
  InvalidProperty: -10879,
  BadScope: -10866,
  BadSize: -10851,
  ReadOnlyWhileInitialized: -10849,
  BadElement: -10877,
  BadFormat: -10868,
  NoCallback: -10876,
  Uninitialized: -10867,
  BadFrames: -10874,
  Allocation: -10875,
} as const;
export const SessionStatus = {
  NotInitialized: tag("!ini"),
  Initialized: tag("init"),
  BadProperty: tag("pty?"),
  BadSize: tag("!siz"),
  BadCategory: tag("!cat"),
  NotActive: tag("!act"),
} as const;

/** A status, or that the call has to wait before it can go on. */
export type AudioResult = number | HostWait;
export type AudioImport = (args: GuestArguments) => AudioResult | Promise<AudioResult>;

export interface UnitResampler {
  engine: StreamResampler;
  channels: number;
  rate: number;
}
export interface OutputUnit {
  raw: Uint8Array;
  format: OutputFormat;
  maximum: number;
  /** The render callback or connected unit that input 0 plays. */
  source: InputSource | null;
  /** Guest memory of `block`; zero until the unit is initialized. */
  work: number;
  block: RenderBlock | null;
  planar: Float32Array[];
  lastError: number;
  /** Measured only for the output unit of an AUGraph. */
  load: RenderLoad | null;
  frames: number;
  samples: number;
  peak: number;
  underruns: number;
  started: boolean;
  /** The thread that renders, from the first start until the unit is uninitialized. */
  thread: AudioThread | undefined;
  /** The running state the listeners last heard. */
  announced: boolean;
  /** When a call that stopped the unit waits for its callback no longer; zero when there is none. */
  stopBy: number;
  /** Whether the unit stopped during the render that runs, which then calls the app no more. */
  cut: boolean;
  time: number;
  frame: number;
  lead: OutputLead;
  resampler: UnitResampler | null;
  settled: number;
  sources: Set<AudioBufferSourceNode>;
  stream: WorkletStream | null;
  listeners: { property: number; proc: number; ref: number }[];
  notifies: { proc: number; ref: number }[];
}
export interface Session {
  ready: boolean;
  active: boolean;
  rate: number;
  duration: number;
  category: number;
  mode: number;
  /** AVAudioSessionCategoryOptions of the category. */
  options: number;
  /** Whether an end-of-interruption listener is running, when its type can be read. */
  resuming: boolean;
  interruptionCallback: number;
  ref: number;
}
/** An instance of an audio codec component; it has a decoder once it is initialized. */
export interface OpenCodec {
  readonly format: number;
  decoder: { close(): void } | undefined;
}
export interface AudioRuntime {
  cpu: GuestMemory;
  heap: GuestHeap;
  callGuest: GuestCall;
  getAudioContext: AudioContextSource;
  units: Map<number, OutputUnit>;
  mixers: Map<number, MixerUnit>;
  codecs: Map<number, OpenCodec>;
  /** The next AudioUnit or AUGraph handle. */
  nextHandle: number;
  /** Guest memory to free once no unit is rendering. */
  unused: number[];
  session: Session;
  /** The units whose render callbacks run, and on which thread; one that waits lets others go on. */
  rendering: Map<OutputUnit, number>;
  /** The mixers that render. */
  mixing: Set<MixerUnit>;
  readonly threads: AudioThreads;
  context: AudioContext | undefined;
  /** The Core Foundation values the session returns, once the Objective-C runtime exists. */
  objects: SessionObjects | undefined;
}

/** Ends the sound that is scheduled. */
export function silence(unit: OutputUnit): void {
  for (const node of unit.sources) {
    node.onended = null;
    node.stop();
    node.disconnect();
  }
  unit.sources.clear();
  unit.stream?.close();
  unit.stream = null;
}
export function stopSources(unit: OutputUnit): void {
  unit.started = false;
  unit.cut = true;
  silence(unit);
}

/** Whether the current thread is in the render callback of an output unit. */
export function inCallback({ rendering, threads }: AudioRuntime): boolean {
  return rendering.size > 0 && [...rendering.values()].includes(threads.current());
}
/** Whether the current thread is in a render that may call the app no more, as its unit stopped. */
export function cutShort({ rendering, threads }: AudioRuntime): boolean {
  if (!rendering.size) return false;
  const current = threads.current();
  for (const [unit, thread] of rendering) if (thread === current && unit.cut) return true;
  return false;
}
/** Whether a callback of `unit` runs on another thread. */
const rendersElsewhere = ({ rendering, threads }: AudioRuntime, unit: OutputUnit): boolean =>
  rendering.has(unit) && rendering.get(unit) !== threads.current();
/**
 * Stops `unit` at once and makes `call` when its callback is over, or has run for too long. Until
 * then it waits, for which the import is called again with `first` as its first argument.
 */
export function afterStop<T>(
  runtime: AudioRuntime,
  unit: OutputUnit | undefined,
  first: number,
  call: () => T,
): T | HostRepeat {
  if (!unit) return call();
  const until = unit.stopBy || performance.now() + CALLBACK_WAIT_MS;
  if (!unit.stopBy) stopSources(unit);
  unit.stopBy = 0;
  if (!rendersElsewhere(runtime, unit) || performance.now() >= until) return call();
  unit.stopBy = until;
  return { ...onceIdle(() => runtime.rendering.has(unit), until, first), again: true };
}
/** Success, once no callback of `unit`, which was released, runs or one has run for too long. */
export const afterRelease = (runtime: AudioRuntime, unit: OutputUnit): AudioResult =>
  rendersElsewhere(runtime, unit)
    ? onceIdle(() => runtime.rendering.has(unit), performance.now() + CALLBACK_WAIT_MS, 0)
    : 0;
const busy = ({ rendering, mixing }: AudioRuntime): boolean => rendering.size + mixing.size > 0;

/** Frees guest memory now, or once the render that may still use it ends. */
export function freeWhenIdle(runtime: AudioRuntime, address: number): void {
  if (busy(runtime)) runtime.unused.push(address);
  else runtime.heap.free(address);
}
export function freeUnused(runtime: AudioRuntime): void {
  if (!runtime.unused.length || busy(runtime)) return;
  for (const address of runtime.unused.splice(0)) runtime.heap.free(address);
}

export function release(runtime: AudioRuntime, unit: OutputUnit): void {
  stopSources(unit);
  unit.announced = false;
  unit.thread?.end();
  unit.thread = undefined;
  if (unit.work !== 0) freeWhenIdle(runtime, unit.work);
  unit.work = 0;
  unit.block = null;
}

export function withUnit<T>(
  runtime: AudioRuntime,
  args: GuestArguments,
  action: (unit: OutputUnit) => T,
): T | number {
  if (inCallback(runtime)) return AudioStatus.Rendering;
  const unit = runtime.units.get(args(0));
  return unit ? action(unit) : AudioStatus.Parameter;
}
