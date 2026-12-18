const MILLISECONDS = 1000;
const MIN_PERIOD_MS = 4;
/** How often playback is compared with boundary times. */
export const BOUNDARY_POLL_MS = 20;

interface Periodic {
  readonly interval: number;
  readonly fire: (seconds: number) => void;
  timer: ReturnType<typeof setInterval> | undefined;
}
interface Boundary {
  readonly times: readonly number[];
  readonly fire: () => void;
}

/**
 * The periodic and boundary time observers of one player. Periodic observers also fire when
 * playback starts, stops or jumps; boundary observers fire only when playback crosses a time.
 */
export class TimeObservers {
  readonly #periodic = new Map<number, Periodic>();
  readonly #boundary = new Map<number, Boundary>();
  #next = 1;
  #playing = false;
  #previous = 0;
  #poll: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly position: () => number) {}

  addPeriodic(interval: number, fire: (seconds: number) => void): number {
    const id = this.#next++;
    const observer: Periodic = { interval, fire, timer: undefined };
    this.#periodic.set(id, observer);
    if (this.#playing) this.#schedule(observer);
    return id;
  }

  addBoundary(times: readonly number[], fire: () => void): number {
    const id = this.#next++;
    this.#boundary.set(id, { times, fire });
    if (this.#playing) this.#startPolling();
    return id;
  }

  remove(id: number): boolean {
    const observer = this.#periodic.get(id);
    if (observer) this.#unschedule(observer);
    const removed = this.#periodic.delete(id) || this.#boundary.delete(id);
    if (this.#boundary.size === 0) this.#stopPolling();
    return removed;
  }

  started(): void {
    if (this.#playing) return;
    this.#playing = true;
    this.#previous = this.position();
    for (const observer of this.#periodic.values()) {
      observer.fire(this.position());
      this.#schedule(observer);
    }
    if (this.#boundary.size > 0) this.#startPolling();
  }

  stopped(): void {
    if (!this.#playing) return;
    this.#playing = false;
    for (const observer of this.#periodic.values()) this.#unschedule(observer);
    this.#stopPolling();
    for (const observer of this.#periodic.values()) observer.fire(this.position());
  }

  jumped(): void {
    this.#previous = this.position();
    for (const observer of this.#periodic.values()) observer.fire(this.#previous);
  }

  close(): void {
    for (const observer of this.#periodic.values()) this.#unschedule(observer);
    this.#stopPolling();
    this.#periodic.clear();
    this.#boundary.clear();
  }

  #schedule(observer: Periodic): void {
    observer.timer ??= setInterval(
      () => observer.fire(this.position()),
      Math.max(observer.interval * MILLISECONDS, MIN_PERIOD_MS),
    );
  }

  #unschedule(observer: Periodic): void {
    if (observer.timer !== undefined) clearInterval(observer.timer);
    observer.timer = undefined;
  }

  #startPolling(): void {
    this.#poll ??= setInterval(this.#check, BOUNDARY_POLL_MS);
  }

  #stopPolling(): void {
    if (this.#poll !== undefined) clearInterval(this.#poll);
    this.#poll = undefined;
  }

  readonly #check = (): void => {
    const now = this.position();
    const before = this.#previous;
    this.#previous = now;
    if (now < before) return;
    for (const observer of [...this.#boundary.values()])
      if (observer.times.some((time) => before < time && time <= now)) observer.fire();
  };
}
