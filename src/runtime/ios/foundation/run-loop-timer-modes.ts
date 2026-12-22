import { REFERENCE_DATE_UNIX_SECONDS } from "./dates";
import { RunLoopMode } from "./ports";
import { registrationKey, type RunLoopModes } from "./run-loop-modes";

const MS_PER_SECOND = 1000;

export interface TimerSchedule {
  readonly commonModes: RunLoopModes;
  timerDue(timer: number): number | undefined;
  scheduledTimers(loop: number): number[];
  addTimer(loop: number, timer: number, mode: number): Promise<void>;
  removeTimer(timer: number): Promise<void>;
  text(pointer: number): string;
}

/** The modes CFRunLoopAddTimer put timers in; a timer scheduled any other way is in the default mode. */
export class RunLoopTimerModes {
  private readonly modes = new Map<number, Set<string>>();
  constructor(private readonly host: TimerSchedule) {}
  async add(loop: number, timer: number, mode: number): Promise<void> {
    for (const known of this.modes.keys())
      if (known !== timer && this.host.timerDue(known) === undefined) this.modes.delete(known);
    const registered = this.modes.get(timer) ?? new Set<string>();
    for (const name of this.host.commonModes.expand(loop, this.host.text(mode)))
      registered.add(registrationKey(loop, name));
    this.modes.set(timer, registered);
    await this.host.addTimer(loop, timer, mode);
  }
  async remove(loop: number, timer: number, mode: number): Promise<void> {
    const registered = this.modes.get(timer);
    for (const name of this.host.commonModes.expand(loop, this.host.text(mode)))
      registered?.delete(registrationKey(loop, name));
    if (registered?.size) return;
    this.modes.delete(timer);
    await this.host.removeTimer(timer);
  }
  private in(loop: number, timer: number, name: string): boolean {
    const registered = this.modes.get(timer);
    return registered ? registered.has(registrationKey(loop, name)) : name === RunLoopMode.Default;
  }
  contains(loop: number, timer: number, mode: string): boolean {
    return (
      this.host.timerDue(timer) !== undefined &&
      this.host.commonModes.expand(loop, mode).every((name) => this.in(loop, timer, name))
    );
  }
  /** The CFAbsoluteTime the earliest timer in the mode fires at, or 0 without one. */
  nextFireDate(loop: number, mode: string): number {
    const names = this.host.commonModes.expand(loop, mode);
    const due = this.host
      .scheduledTimers(loop)
      .filter((timer) => names.some((name) => this.in(loop, timer, name)))
      .flatMap((timer) => this.host.timerDue(timer) ?? []);
    if (!due.length) return 0;
    const wait = (Math.min(...due) - performance.now()) / MS_PER_SECOND;
    return Date.now() / MS_PER_SECOND - REFERENCE_DATE_UNIX_SECONDS + wait;
  }
}
