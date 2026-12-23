import { uptime } from "../../threads/delayed-blocks";
import { CoreMediaSymbols } from "../core-media-symbols";
import { CMTimeFlags } from "../core-media-time";
import { post } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";
import { timeFields } from "../time/dictionaries";
import { ZERO_TIME } from "../time/rational";
import type { Time } from "../time/rational";
import { fromMaster, toMaster } from "./timebase-model";
import type { Clock, Timebase, TimeSource } from "./timebase-model";
import { TimebaseTimers } from "./timebase-timers";
import type { Pace } from "./timebase-timers";

const HOST_TIMESCALE = 1_000_000_000;

/** The host's time in nanoseconds, the unit of mach_absolute_time, as a CMTime. */
export const hostTime = (units: bigint): Time => ({
  value: units,
  timescale: HOST_TIMESCALE,
  flags: CMTimeFlags.Valid,
  epoch: 0n,
});
/** What a change does to a timebase, given its time and its master's time at that moment. */
type Change = (base: Timebase, now: Time, master: Time) => void;

/** CMClock and CMTimebase objects and the relations between their times. */
export class Clocks {
  readonly timers: TimebaseTimers;
  private readonly clocks: MediaObjects<Clock>;
  private readonly bases: MediaObjects<Timebase>;
  private readonly live = new Set<number>();
  private shared = 0;
  constructor(private readonly host: MediaHost) {
    this.timers = new TimebaseTimers(host);
    this.clocks = new MediaObjects<Clock>(host, "CMClock", {
      dispose: () => Promise.resolve(),
      describe: ({ drifts }) => (drifts ? "CMClock audio" : "CMClock host time"),
    });
    this.bases = new MediaObjects<Timebase>(host, "CMTimebase", {
      dispose: async ({ master, timers }, pointer) => {
        this.live.delete(pointer);
        for (const timer of timers.values()) await this.timers.release(timer);
        await host.release(master);
      },
      describe: ({ rate }) => `CMTimebase rate=${rate}`,
    });
  }
  /** The one host time clock, which the caller does not own. */
  hostClock(): number {
    this.shared ||= this.createClock(false);
    return this.shared;
  }
  createClock(drifts: boolean): number {
    return this.clocks.create({ kind: "clock", drifts, valid: true });
  }
  /** A timebase at time zero that stands still. */
  createTimebase(master: number): number {
    this.host.retain(master);
    const pointer = this.bases.create({
      kind: "timebase",
      master,
      rate: 0,
      anchor: ZERO_TIME,
      masterAnchor: this.now(master),
      timers: new Map(),
    });
    this.live.add(pointer);
    return pointer;
  }
  clock(pointer: number): Clock | undefined {
    return this.clocks.get(pointer);
  }
  timebase(pointer: number): Timebase | undefined {
    return this.bases.get(pointer);
  }
  source(pointer: number): TimeSource | undefined {
    return this.clocks.get(pointer) ?? this.bases.get(pointer);
  }
  /** The object, its master, and so on up to a clock. */
  chain(pointer: number): number[] {
    const chain = [pointer];
    for (let base = this.bases.get(pointer); base; base = this.bases.get(base.master))
      chain.push(base.master);
    return chain;
  }
  now(pointer: number, units = uptime()): Time {
    return this.descend(this.chain(pointer).slice(0, -1), hostTime(units));
  }
  /** The times that two clocks or timebases show at one moment. */
  together(of: number, to: number): { readonly shown: Time; readonly reference: Time } {
    const units = uptime();
    return { shown: this.now(of, units), reference: this.now(to, units) };
  }
  /** The rate against the host's time. */
  effectiveRate(pointer: number): number {
    return this.chain(pointer).reduce((rate, link) => rate * (this.bases.get(link)?.rate ?? 1), 1);
  }
  pace(pointer: number): Pace {
    return { now: this.now(pointer), rate: this.effectiveRate(pointer) };
  }
  /** The time of `to` when `from` shows `time`; undefined when a rate of zero leaves it open. */
  convert(time: Time, from: number, to: number): Time | undefined {
    const [up, down] = [this.chain(from), this.chain(to)],
      common = up.find((pointer) => down.includes(pointer));
    const below = (chain: readonly number[]) =>
      chain.slice(0, common === undefined ? -1 : chain.indexOf(common));
    let shown: Time | undefined = time;
    for (const pointer of below(up)) {
      const base = this.bases.get(pointer);
      shown = base && toMaster(base, shown);
      if (!shown) return undefined;
    }
    return this.descend(below(down), shown);
  }
  /** Changes a timebase, then tells the timers and observers of all that follow it. */
  async change(pointer: number, change: Change, jumps: boolean): Promise<void> {
    const base = this.bases.get(pointer);
    if (!base) return;
    const followers = [...this.live]
      .filter((other) => this.chain(other).includes(pointer))
      .map((other) => ({ other, rate: this.effectiveRate(other) }));
    const units = uptime();
    change(base, this.now(pointer, units), this.now(base.master, units));
    for (const { other } of followers)
      for (const timer of [...(this.bases.get(other)?.timers.values() ?? [])])
        await this.timers.follow(timer, this.pace(other));
    for (const { other, rate } of followers) {
      if (this.bases.get(other) && rate !== this.effectiveRate(other))
        await post(
          this.host,
          CoreMediaSymbols._kCMTimebaseNotification_EffectiveRateChanged,
          other,
        );
      if (jumps && this.bases.get(other))
        await post(this.host, CoreMediaSymbols._kCMTimebaseNotification_TimeJumped, other, {
          [CoreMediaSymbols._kCMTimebaseNotificationKey_EventTime]: timeFields(this.now(other)),
        });
    }
  }
  /** Gives a timebase another master without moving its time; false when it would drive itself. */
  async setMaster(pointer: number, master: number): Promise<boolean> {
    const base = this.bases.get(pointer);
    if (!base || this.chain(master).includes(pointer)) return false;
    const previous = base.master;
    this.host.retain(master);
    await this.change(
      pointer,
      (target, now) => {
        target.anchor = now;
        target.master = master;
        target.masterAnchor = this.now(master);
      },
      false,
    );
    await this.host.release(previous);
    return true;
  }
  /** The time of the first of the timebases, whose last one's master shows `time`. */
  private descend(bases: readonly number[], time: Time): Time {
    return bases.reduceRight((shown, pointer) => {
      const base = this.bases.get(pointer);
      return base ? fromMaster(base, shown) : shown;
    }, time);
  }
}
