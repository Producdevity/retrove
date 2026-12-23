import { add, multiplyByDouble, subtract } from "../time/arithmetic";
import type { Time } from "../time/rational";
import type { TimebaseTimer } from "./timebase-timers";

/** CMClock. Every clock here counts the host's time, as mach_absolute_time does. */
export interface Clock {
  readonly kind: "clock";
  /** Whether the clock runs off hardware other than the host's own. */
  readonly drifts: boolean;
  valid: boolean;
}
/** CMTimebase: a timeline that moves `rate` times as fast as its master. */
export interface Timebase {
  readonly kind: "timebase";
  master: number;
  rate: number;
  /** A time of the timebase and the time of the master at the same moment. */
  anchor: Time;
  masterAnchor: Time;
  /** By the address of the run loop timer or dispatch source. */
  readonly timers: Map<number, TimebaseTimer>;
}
export type TimeSource = Clock | Timebase;

const scaled = (time: Time, rate: number): Time =>
  rate === 1 ? time : multiplyByDouble(time, rate);

/** The time of a timebase when its master shows `master`. */
export const fromMaster = ({ rate, anchor, masterAnchor }: Timebase, master: Time): Time =>
  rate === 0 ? anchor : add(anchor, scaled(subtract(master, masterAnchor), rate));

/** The time of its master when a timebase shows `time`; undefined for one that stands still. */
export const toMaster = ({ rate, anchor, masterAnchor }: Timebase, time: Time): Time | undefined =>
  rate === 0 ? undefined : add(masterAnchor, scaled(subtract(time, anchor), 1 / rate));
