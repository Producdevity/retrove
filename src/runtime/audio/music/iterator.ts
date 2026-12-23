import type { MusicEvent } from "./events";
import type { Track } from "./track";

/** A MusicEventIterator. It stays on its event while others are added or removed. */
export class EventIterator {
  #index = 0;
  #event: MusicEvent | undefined;
  constructor(readonly track: Track) {
    this.#place(0);
  }
  /** Past the end this is the number of events. */
  get index(): number {
    const { events } = this.track;
    if (this.#event && events[this.#index] !== this.#event) {
      const moved = events.indexOf(this.#event);
      if (moved >= 0) this.#index = moved;
      else this.#place(this.#index);
    }
    // Events added at the end come after one that was past it.
    if (!this.#event) this.#index = events.length;
    return this.#index;
  }
  get current(): MusicEvent | undefined {
    return this.track.events[this.index];
  }
  get hasNext(): boolean {
    return this.index + 1 < this.track.events.length;
  }
  get hasPrevious(): boolean {
    return this.index > 0;
  }
  #place(index: number): void {
    this.#index = Math.min(index, this.track.events.length);
    this.#event = this.track.events[this.#index];
  }
  /** Goes to the first event at or after `time`. */
  seek(time: number): void {
    this.#place(this.track.indexAt(time));
  }
  /** False when the iterator was past the last event already. */
  next(): boolean {
    const { index } = this;
    if (index >= this.track.events.length) return false;
    this.#place(index + 1);
    return true;
  }
  previous(): boolean {
    const { index } = this;
    if (!index) return false;
    this.#place(index - 1);
    return true;
  }
  /** Puts `event` in the place of the current one. */
  replace(event: MusicEvent): void {
    const { index } = this;
    this.track.events[index] = event;
    this.#place(index);
  }
}
