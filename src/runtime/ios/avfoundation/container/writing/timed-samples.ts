import { isNumeric } from "../../../media/time/arithmetic";
import type { Time } from "../../../media/time/rational";
import { ticksAt } from "../../timeline/timeline";
import type { MovieEdit } from "../movie";
import type { TrackFile } from "./movie-file";
import type { SampleRun } from "./sample-tables";

/** One compressed sample, or many samples of uncompressed sound, at a time of the app's clock. */
export interface TimedSample {
  readonly data: Blob;
  readonly count: number;
  readonly presentation: Time;
  /** Invalid where it follows from the order of the samples. */
  readonly decode?: Time | undefined;
  /** How long each sample lasts, in ticks of the track; undefined until the next one is shown. */
  readonly duration: number | undefined;
  readonly key: boolean;
  readonly description: number;
}
/** When a file starts, and when it ends if the app said so. */
export interface Session {
  readonly start: Time;
  readonly end: Time | undefined;
}

const largest = (values: readonly number[], least: number): number =>
  values.reduce((most, value) => Math.max(most, value), least);
const byValue = (left: number, right: number): number => left - right;

/** Collects samples in decoding order and lays them out once all of them are known. */
export class TimedSamples {
  readonly #samples: TimedSample[] = [];
  constructor(readonly track: TrackFile) {}
  add(sample: TimedSample): void {
    this.#samples.push(sample);
  }
  get bytes(): number {
    return this.#samples.reduce((total, { data }) => total + data.size, 0);
  }

  /** Puts the samples into the track, with the edits that show what the session holds. */
  finish(session: Session, movieScale: number): void {
    const { track } = this,
      { timescale } = track.shape,
      at = (time: Time): number => ticksAt(time, timescale),
      shown = this.#samples.map(({ presentation }) => at(presentation)),
      decoded = this.#decoded(shown, at),
      [first] = decoded;
    if (first === undefined) return;
    // A file cannot say that a sample is shown before it is decoded.
    const late = largest(
        shown.map((time, index) => (decoded[index] ?? 0) - time),
        0,
      ),
      durations = this.#durations(decoded, session.end && at(session.end)),
      last = largest(
        shown.map(
          (time, index) => time + (durations[index] ?? 0) * (this.#samples[index]?.count ?? 1),
        ),
        first,
      );
    this.#samples.forEach((sample, index) => {
      const run: SampleRun = {
        data: sample.data,
        count: sample.count,
        bytes: sample.data.size,
        duration: durations[index] ?? 0,
        shift: (shown[index] ?? 0) - (decoded[index] ?? 0) + late,
        key: sample.key,
        description: sample.description,
      };
      track.add(run);
    });
    const start = at(session.start),
      end = session.end ? Math.min(last, at(session.end)) : last;
    track.edits = edits({ first, start, end, last, late }, movieScale / timescale);
  }

  /** The decoding times, which are the sorted display times unless the samples bring their own. */
  #decoded(shown: readonly number[], at: (time: Time) => number): number[] {
    const own = this.#samples.flatMap(({ decode }) =>
      decode && isNumeric(decode) ? [at(decode)] : [],
    );
    return own.length === shown.length ? own : shown.toSorted(byValue);
  }
  #durations(decoded: readonly number[], end: number | undefined): number[] {
    const durations: number[] = [];
    this.#samples.forEach(({ duration }, index) => {
      const begins = decoded[index] ?? 0,
        next = decoded[index + 1];
      if (next !== undefined && this.#samples[index]?.count === 1)
        durations.push(Math.max(0, next - begins));
      else if (end !== undefined && end > begins && duration === undefined)
        durations.push(end - begins);
      else durations.push(duration ?? durations.at(-1) ?? 1);
    });
    return durations;
  }
}

interface Placed {
  /** The first sample, and the start and end of what is shown. */
  readonly first: number;
  readonly start: number;
  readonly end: number;
  readonly last: number;
  readonly late: number;
}
/** Nothing where the whole track is shown from the start. */
function edits({ first, start, end, last, late }: Placed, scale: number): MovieEdit[] {
  if (start === first && end === last && !late) return [];
  const begins = Math.max(start, first),
    whole = (value: number) => Math.round(value * scale),
    list: MovieEdit[] = [];
  if (begins > start) list.push({ start: undefined, duration: whole(begins - start), rate: 1 });
  if (end > begins)
    list.push({ start: begins - first + late, duration: whole(end - begins), rate: 1 });
  return list;
}
