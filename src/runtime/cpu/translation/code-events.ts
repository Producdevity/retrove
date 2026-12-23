/**
 * One round of arming, spell of dropping or flush of translated code, as the report shows it;
 * times in milliseconds.
 */
export interface CodeEvent {
  readonly kind: "arm" | "drop" | "flush";
  /** When it started, since the page started. */
  atMs: number;
  /** From its first step to its last. */
  spanMs: number;
  /** Time spent in its steps, the longest step, and how many there were. */
  workMs: number;
  longestStepMs: number;
  steps: number;
  /** Function table slots armed, dropped or emptied. */
  slots: number;
  /**
   * From its start until 500 ms after its last step: armed modules put back and the time that
   * took, and dropped functions translated again and the time that took.
   */
  restored: number;
  restoreMs: number;
  refetched: number;
  refetchMs: number;
}
export interface CodeEpisode {
  readonly shown: CodeEvent;
  readonly at: number;
  last: number;
  work: number;
  longest: number;
  restoreTime: number;
  refetchTime: number;
  open: boolean;
}

export const CODE_EVENTS_KEPT = 32;
const FOLLOWING_MS = 500;
const TENTHS = 10;
const tenths = (ms: number): number => Math.round(ms * TENTHS) / TENTHS;

/** The latest arming, dropping and flushing of translated code, kept in `shown` for the report. */
export class CodeEventLog {
  readonly #episodes: CodeEpisode[] = [];
  constructor(private readonly shown: CodeEvent[]) {}
  start(kind: CodeEvent["kind"], at: number): CodeEpisode {
    const shown: CodeEvent = {
        kind,
        atMs: Math.round(at),
        spanMs: 0,
        workMs: 0,
        longestStepMs: 0,
        steps: 0,
        slots: 0,
        restored: 0,
        restoreMs: 0,
        refetched: 0,
        refetchMs: 0,
      },
      episode = {
        shown,
        at,
        last: at,
        work: 0,
        longest: 0,
        restoreTime: 0,
        refetchTime: 0,
        open: true,
      };
    this.#episodes.push(episode);
    this.shown.push(shown);
    if (this.#episodes.length > CODE_EVENTS_KEPT) {
      this.#episodes.shift();
      this.shown.shift();
    }
    return episode;
  }
  /** Records a step of `episode` from `started` to `ended` that armed, dropped or emptied `slots`. */
  step(episode: CodeEpisode, started: number, ended: number, slots: number): void {
    const { shown } = episode,
      ms = ended - started;
    episode.last = ended;
    episode.work += ms;
    episode.longest = Math.max(episode.longest, ms);
    shown.spanMs = tenths(ended - episode.at);
    shown.workMs = tenths(episode.work);
    shown.longestStepMs = tenths(episode.longest);
    shown.steps++;
    shown.slots += slots;
  }
  finish(episode: CodeEpisode): void {
    episode.open = false;
  }
  /** Records one whole event from `started` to `ended`. */
  once(kind: CodeEvent["kind"], started: number, ended: number, slots: number): void {
    const episode = this.start(kind, started);
    this.step(episode, started, ended, slots);
    this.finish(episode);
  }
  /** Credits a module put back from `started` to `ended` to the events it may follow from. */
  restored(started: number, ended: number): void {
    for (const episode of this.#following(started)) {
      episode.restoreTime += ended - started;
      episode.shown.restored++;
      episode.shown.restoreMs = tenths(episode.restoreTime);
    }
  }
  /** Credits a dropped function translated again at `at`, which took `milliseconds`. */
  refetched(at: number, milliseconds: number): void {
    for (const episode of this.#following(at)) {
      episode.refetchTime += milliseconds;
      episode.shown.refetched++;
      episode.shown.refetchMs = tenths(episode.refetchTime);
    }
  }
  #following(at: number): CodeEpisode[] {
    return this.#episodes.filter((episode) => episode.open || at <= episode.last + FOLLOWING_MS);
  }
}
