import type { GuestMemory } from "../../memory/guest-memory";
import type { AudioQueue } from "./audio-queue-state";

export const TIMESTAMP_BYTES = 64;
const Stamp = { SampleTime: 0, Flags: 56 } as const;
/** kAudioTimeStampSampleTimeValid. */
const SAMPLE_TIME_VALID = 1;

/** The queue's sample timeline: frames played so far, frames enqueued so far, and when it began running. */
export interface QueueClock {
  origin: number | undefined;
  carried: number;
  paused: boolean;
  enqueued: number;
}

export const newClock = (): QueueClock => ({
  origin: undefined,
  carried: 0,
  paused: false,
  enqueued: 0,
});

/** Frames of the queue's timeline that have passed at the audio clock time `now`. */
export function playedFrames(queue: AudioQueue, now: number): number {
  const { origin, carried } = queue.clock;
  return origin === undefined ? carried : carried + Math.max(0, now - origin) * queue.f.rate;
}

export function startClock(queue: AudioQueue, now: number): void {
  queue.clock.origin ??= now;
  queue.clock.paused = false;
}

export function pauseClock(queue: AudioQueue, now: number): void {
  if (queue.clock.origin === undefined) return;
  queue.clock.carried = playedFrames(queue, now);
  queue.clock.origin = undefined;
  queue.clock.paused = true;
}

/** Begins the timeline again from zero, still running when `now` is given. */
export function resetClock(queue: AudioQueue, now: number | undefined): void {
  queue.clock = { origin: now, carried: 0, paused: false, enqueued: 0 };
}

/** Frames after which a buffer enqueued now would play: after the queued ones, or at once if they are done. */
export function nextStartFrames(queue: AudioQueue, now: number | undefined): number {
  const { enqueued } = queue.clock;
  return queue.clock.origin === undefined || now === undefined
    ? enqueued
    : Math.max(enqueued, playedFrames(queue, now));
}

export function writeStamp(cpu: GuestMemory, pointer: number, frames: number): void {
  const bytes = new Uint8Array(TIMESTAMP_BYTES),
    view = new DataView(bytes.buffer);
  view.setFloat64(Stamp.SampleTime, frames, true);
  view.setUint32(Stamp.Flags, SAMPLE_TIME_VALID, true);
  cpu.write(pointer, bytes);
}

/** The requested start frame of an AudioTimeStamp, or undefined when it names no sample time. */
export function readStamp(cpu: GuestMemory, pointer: number): number | undefined {
  const bytes = cpu.read(pointer, TIMESTAMP_BYTES),
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!(view.getUint32(Stamp.Flags, true) & SAMPLE_TIME_VALID)) return undefined;
  return view.getFloat64(Stamp.SampleTime, true);
}
