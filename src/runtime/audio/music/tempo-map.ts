import type { GuestMemory } from "../../memory/guest-memory";
import { bytesView } from "../files/audio-file-format";
import { EventType, metaData } from "./events";
import type { MusicEvent } from "./events";

const DEFAULT_TEMPO = 120;
const SECONDS_PER_MINUTE = 60;
/** The meta event of a time signature: the numerator, and the denominator as a power of two. */
export const TIME_SIGNATURE = 0x58;
const BINARY = 2;
const QUARTERS_IN_WHOLE = 4;
const DEFAULT_BEATS = 4;

interface Segment {
  readonly beat: number;
  readonly seconds: number;
  readonly rate: number;
}

/** Converts between beats and seconds over the tempo events of a sequence. */
export class TempoMap {
  readonly #segments: Segment[];
  /** `rate` is beats per second until the first tempo event. */
  constructor(changes: readonly { beat: number; rate: number }[], rate: number) {
    let last: Segment = { beat: 0, seconds: 0, rate };
    this.#segments = [last];
    for (const change of changes) {
      last = { ...change, seconds: last.seconds + (change.beat - last.beat) / last.rate };
      this.#segments.push(last);
    }
  }
  #find(value: number, key: "beat" | "seconds"): Segment {
    const index = this.#segments.findLastIndex((segment) => segment[key] <= value);
    return this.#segments[Math.max(0, index)] ?? { beat: 0, seconds: 0, rate: 1 };
  }
  seconds(beats: number): number {
    const { beat, seconds, rate } = this.#find(beats, "beat");
    return seconds + (beats - beat) / rate;
  }
  beats(time: number): number {
    const { beat, seconds, rate } = this.#find(time, "seconds");
    return beat + (time - seconds) * rate;
  }
}
export function tempoOf(cpu: GuestMemory, event: MusicEvent): number {
  return bytesView(event.data(cpu)).getFloat64(0, true);
}
export function tempoMap(cpu: GuestMemory, events: readonly MusicEvent[]): TempoMap {
  const changes = events
    .filter((event) => event.type === EventType.Tempo)
    .map((event) => ({ beat: event.time, rate: tempoOf(cpu, event) / SECONDS_PER_MINUTE }))
    .filter(({ rate }) => rate > 0);
  return new TempoMap(changes, DEFAULT_TEMPO / SECONDS_PER_MINUTE);
}

/** A run of bars of one length; `beat` counts quarter notes, as sequences do. */
interface Meter {
  readonly beat: number;
  readonly bar: number;
  readonly beatsPerBar: number;
  /** Quarter notes in one of the meter's beats. */
  readonly unit: number;
}
export interface BarBeat {
  readonly bar: number;
  readonly beat: number;
  /** Part of a beat, from 0 to 1. */
  readonly part: number;
}
const WHOLE_PART = 1e-9;

/** The bars that time signature events make. Without one there are four quarter notes to a bar. */
export class MeterMap {
  readonly #meters: Meter[] = [{ beat: 0, bar: 1, beatsPerBar: DEFAULT_BEATS, unit: 1 }];
  constructor(cpu: GuestMemory, events: readonly MusicEvent[]) {
    for (const event of events) {
      if (event.type !== EventType.Meta) continue;
      const { kind, data } = metaData(event.data(cpu)),
        [beatsPerBar = 0, power = 0] = data;
      if (kind !== TIME_SIGNATURE || !beatsPerBar) continue;
      const { bar, beat, part } = this.at(event.time),
        // A signature inside a bar starts a new one.
        starts = beat > 1 || part > WHOLE_PART ? bar + 1 : bar;
      this.#meters.push({
        ...{ beat: event.time, bar: starts, beatsPerBar },
        unit: QUARTERS_IN_WHOLE / BINARY ** power,
      });
    }
  }
  #meter(matches: (meter: Meter) => boolean): Meter {
    const found = this.#meters.findLast(matches) ?? this.#meters[0];
    if (!found) throw new Error("A meter map has a first meter");
    return found;
  }
  at(beats: number): BarBeat {
    const meter = this.#meter(({ beat }) => beat <= beats),
      passed = (beats - meter.beat) / meter.unit + WHOLE_PART,
      whole = Math.floor(passed),
      bars = Math.floor(whole / meter.beatsPerBar);
    return {
      bar: meter.bar + bars,
      beat: whole - bars * meter.beatsPerBar + 1,
      part: Math.max(0, passed - whole - WHOLE_PART),
    };
  }
  beats({ bar, beat, part }: BarBeat): number {
    const meter = this.#meter((entry) => entry.bar <= bar);
    return meter.beat + ((bar - meter.bar) * meter.beatsPerBar + beat - 1 + part) * meter.unit;
  }
}
