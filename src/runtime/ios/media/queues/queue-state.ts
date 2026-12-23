import { add, maximum, minimum } from "../time/arithmetic";
import { INVALID, ZERO_TIME } from "../time/rational";
import type { Time } from "../time/rational";
import type { BufferCallbacks } from "./buffer-callbacks";
import type { Trigger } from "./triggers";

interface Entry {
  readonly buffer: number;
  readonly decode: Time;
  readonly presentation: Time;
  readonly duration: Time;
  readonly size: number;
}
export interface Callback {
  readonly target: number;
  readonly refcon: number;
}
export interface BufferQueue {
  /** Zero for no limit. */
  readonly capacity: number;
  readonly callbacks: BufferCallbacks;
  entries: Entry[];
  ended: boolean;
  validation: Callback | undefined;
  readonly triggers: Map<number, Trigger>;
  /** The run loops of the threads that run a trigger callback now. */
  readonly firing: number[];
  observing: boolean;
}
export type ReadableQueue = Readonly<Omit<BufferQueue, "entries">> & {
  readonly entries: readonly Entry[];
};

const times = (queue: ReadableQueue, read: (entry: Entry) => Time): Time[] =>
  queue.entries.map(read);
const pick = (all: readonly Time[], better: (left: Time, right: Time) => Time): Time =>
  all.reduce(better, all[0] ?? INVALID);
export const totalOf = (queue: ReadableQueue): Time =>
  times(queue, ({ duration }) => duration).reduce(add, ZERO_TIME);
export const earliest = (queue: ReadableQueue, key: "decode" | "presentation"): Time =>
  pick(
    times(queue, (entry) => entry[key]),
    minimum,
  );
export const latest = (queue: ReadableQueue): Time =>
  pick(
    times(queue, ({ presentation }) => presentation),
    maximum,
  );
export const endOf = (queue: ReadableQueue): Time =>
  pick(
    times(queue, ({ presentation, duration }) => add(presentation, duration)),
    maximum,
  );
