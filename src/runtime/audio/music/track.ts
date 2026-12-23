import type { GuestMemory } from "../../memory/guest-memory";
import type { ToolboxHost } from "../toolbox/host";
import { EventType, holdPreset } from "./events";
import type { MusicEvent } from "./events";
import type { Sequence } from "./sequence";

export interface Occurrence {
  readonly time: number;
  readonly event: MusicEvent;
}

/** A MusicTrack: its events in the order of their times, and how they are played. */
export class Track {
  events: MusicEvent[] = [];
  /** The last `loop.beats` of the track repeat; zero counts are for ever. */
  loop = { beats: 0, count: 1 };
  offset = 0;
  mute = false;
  solo = false;
  automated = 0;
  /** The length that was set in place of the end of the last event. */
  fixedLength: number | undefined;
  /** The graph node that plays the track; zero is the default one. */
  node = 0;

  constructor(
    readonly id: number,
    readonly sequence: Sequence,
  ) {}
  get isTempo(): boolean {
    return this.sequence.tempo === this;
  }
  accepts(type: number): boolean {
    if (type === EventType.Meta || type === EventType.User) return true;
    return this.isTempo === (type === EventType.Tempo);
  }
  length(cpu: GuestMemory): number {
    if (this.fixedLength !== undefined) return this.fixedLength;
    return this.events.reduce(
      (length, event) => Math.max(length, event.time + event.duration(cpu)),
      0,
    );
  }

  /** The index of the first event at or after `time`. */
  indexAt(time: number): number {
    let low = 0,
      high = this.events.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.events[middle]?.time ?? Infinity) < time) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  /** Puts the event after all others of its time. */
  insert(event: MusicEvent): void {
    let index = this.indexAt(event.time);
    while (this.events[index]?.time === event.time) index++;
    this.events.splice(index, 0, event);
  }
  between(start: number, end: number): MusicEvent[] {
    return this.events.slice(this.indexAt(start), this.indexAt(end));
  }
  sort(): void {
    this.events.sort((left, right) => left.time - right.time);
  }
  async remove(host: ToolboxHost, events: readonly MusicEvent[]): Promise<void> {
    const gone = new Set(events);
    this.events = this.events.filter((event) => !gone.has(event));
    for (const event of events) {
      await holdPreset(host, event, false);
      event.free(host);
    }
  }
  /** Moves the events from `time` on by `beats`. */
  shift(time: number, beats: number): void {
    for (const event of this.events.slice(this.indexAt(time))) event.time += beats;
  }
  /** Copies part of `source` into this track at `at`. */
  async copyFrom(host: ToolboxHost, events: readonly MusicEvent[], move: number): Promise<void> {
    for (const event of events) {
      const copy = event.copy(host.runtime.cpu, event.time + move);
      await holdPreset(host, copy, true);
      this.insert(copy);
    }
  }

  /** What the player meets from `from` up to `to`, with the loop unrolled, in order. */
  occurrences(cpu: GuestMemory, from: number, to: number): Occurrence[] {
    const [start, end] = [from - this.offset, to - this.offset],
      { beats, count } = this.loop,
      placed = (events: readonly MusicEvent[], shift: number) =>
        events.map((event) => ({ event, time: event.time + shift + this.offset }));
    if (!(beats > 0)) return placed(this.between(start, end), 0);
    const length = this.length(cpu),
      loopStart = Math.max(0, length - beats),
      rounds = count > 0 ? count : Infinity,
      found = placed(this.between(start, Math.min(end, loopStart)), 0);
    const first = Math.max(0, Math.floor((start - loopStart) / beats)),
      last = Math.min(rounds, Math.ceil((end - loopStart) / beats));
    for (let round = first; round < last; round++) {
      const shift = round * beats;
      found.push(
        ...placed(
          this.between(Math.max(loopStart, start - shift), Math.min(length, end - shift)),
          shift,
        ),
      );
    }
    return found;
  }
}
