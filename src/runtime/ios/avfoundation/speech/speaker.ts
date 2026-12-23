import { voiceFor } from "./voices";

/** Longer than a browser that may speak takes to start. */
const START_WAIT = 1000;
const MILLISECONDS = 1000;
const TAPS = ["pointerup", "touchend", "keydown"] as const;
const CAPTURE = { capture: true } as const;
const WORD = /\S+/y;

export type SpeechEvent =
  | { readonly kind: "start" | "finish" | "pause" | "continue" | "cancel" }
  /** The text was stopped before its turn came. */
  | { readonly kind: "drop" }
  /** The word that comes next, by its place in the text. */
  | { readonly kind: "word"; readonly at: number; readonly length: number };
export interface SpokenText {
  readonly text: string;
  /** Empty for the language of the browser. */
  readonly language: string;
  readonly rate: number;
  readonly pitch: number;
  readonly volume: number;
  /** Seconds of silence around the text. */
  readonly before: number;
  readonly after: number;
}
export interface SpeechJob {
  readonly owner: number;
  readonly spoken: SpokenText;
  tell(event: SpeechEvent): void;
}
export interface SpeakerPage {
  readonly speech: SpeechSynthesis | undefined;
  readonly events: EventTarget;
  /** Asks the player for a tap, without which a browser may refuse to speak. */
  needTap(needed: boolean): void;
  note(message: string): void;
}
type Halt = "stop" | "pause";

/** Speaks one text after another: a browser has one voice for all synthesizers of an app. */
export class Speaker {
  #jobs: SpeechJob[] = [];
  #active: SpeechJob | undefined;
  /** Kept because some browsers drop the events of an utterance that nothing refers to. */
  #utterance: SpeechSynthesisUtterance | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #atWord: Halt | undefined;
  #paused = false;
  #tapped = false;
  constructor(private readonly page: SpeakerPage) {}

  isSpeaking(owner: number): boolean {
    return this.#jobs.some((job) => job.owner === owner);
  }
  isPaused(owner: number): boolean {
    return this.#paused && this.#active?.owner === owner;
  }
  add(job: SpeechJob): void {
    this.#jobs.push(job);
    this.#next();
  }
  /** Drops all that `owner` has to say; false when there was nothing. */
  stop(owner: number, atWord: boolean): boolean {
    if (!this.isSpeaking(owner)) return false;
    const active = this.#active?.owner === owner ? this.#active : undefined;
    const dropped = this.#jobs.filter((job) => job.owner === owner && job !== active);
    this.#jobs = this.#jobs.filter((job) => !dropped.includes(job));
    for (const job of dropped) job.tell({ kind: "drop" });
    if (active && atWord && !this.#paused) this.#atWord = "stop";
    else if (active) this.#end(active, "cancel");
    return true;
  }
  pause(owner: number, atWord: boolean): boolean {
    if (this.#active?.owner !== owner || this.#paused) return false;
    if (atWord) this.#atWord = "pause";
    else this.#pause(this.#active);
    return true;
  }
  resume(owner: number): boolean {
    if (!this.isPaused(owner)) return false;
    this.#paused = false;
    this.page.speech?.resume();
    this.#active?.tell({ kind: "continue" });
    return true;
  }

  #pause(job: SpeechJob): void {
    this.#paused = true;
    this.page.speech?.pause();
    job.tell({ kind: "pause" });
  }
  #next(): void {
    const [job] = this.#jobs;
    if (this.#active || !job) return;
    this.#active = job;
    this.#wait(job.spoken.before, () => this.#speak(job));
  }
  #wait(seconds: number, then: () => void): void {
    clearTimeout(this.#timer);
    if (seconds > 0) this.#timer = setTimeout(then, seconds * MILLISECONDS);
    else then();
  }
  /** Leaves `job`, whose browser events no longer count, and goes on with the next one. */
  #end(job: SpeechJob, kind: "finish" | "cancel"): void {
    if (this.#active !== job) return;
    clearTimeout(this.#timer);
    this.#active = this.#utterance = this.#atWord = undefined;
    this.#jobs = this.#jobs.filter((other) => other !== job);
    if (kind === "cancel") this.page.speech?.cancel();
    if (this.#paused) this.page.speech?.resume();
    this.#paused = false;
    job.tell({ kind });
    this.#next();
  }
  #speak(job: SpeechJob): void {
    const { speech } = this.page,
      { spoken } = job;
    if (!speech) {
      this.page.note("This browser has no voices, so the app stays silent.");
      this.#end(job, "cancel");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(spoken.text);
    Object.assign(utterance, { rate: spoken.rate, pitch: spoken.pitch, volume: spoken.volume });
    if (spoken.language) utterance.lang = spoken.language;
    utterance.voice = voiceFor(speech.getVoices(), spoken.language) ?? null;
    this.#utterance = utterance;
    const during = <E extends Event>(run: (event: E) => void) => {
      return (event: E) => {
        if (this.#active === job && this.#utterance === utterance) run(event);
      };
    };
    utterance.onstart = during(() => {
      clearTimeout(this.#timer);
      this.#tapped = true;
      job.tell({ kind: "start" });
    });
    utterance.onboundary = during((event: SpeechSynthesisEvent) => this.#word(job, event));
    utterance.onend = during(() => this.#wait(spoken.after, () => this.#end(job, "finish")));
    utterance.onerror = during((event: SpeechSynthesisErrorEvent) => {
      if (event.error === "not-allowed") this.#blocked(job);
      else this.#end(job, "cancel");
    });
    speech.speak(utterance);
    // Safari on an iPhone ignores speech before the first tap without a word.
    this.#timer = setTimeout(() => {
      if (!speech.speaking && !speech.pending) this.#blocked(job);
    }, START_WAIT);
  }
  #word(job: SpeechJob, { name, charIndex }: SpeechSynthesisEvent): void {
    if (name !== "word") return;
    if (this.#atWord) {
      const halt = this.#atWord;
      this.#atWord = undefined;
      if (halt === "stop") this.#end(job, "cancel");
      else this.#pause(job);
      if (halt === "stop") return;
    }
    WORD.lastIndex = charIndex;
    const length = WORD.exec(job.spoken.text)?.[0].length ?? 0;
    job.tell({ kind: "word", at: charIndex, length });
  }
  /** Speaks again after a tap; gives up when that does not help. */
  #blocked(job: SpeechJob): void {
    clearTimeout(this.#timer);
    this.#utterance = undefined;
    if (this.#tapped) {
      this.page.note("The browser did not speak a text.");
      this.#end(job, "cancel");
      return;
    }
    this.page.needTap(true);
    const again = () => {
      for (const name of TAPS) this.page.events.removeEventListener(name, again, CAPTURE);
      this.page.needTap(false);
      this.#tapped = true;
      if (this.#active === job) this.#speak(job);
    };
    for (const name of TAPS) this.page.events.addEventListener(name, again, CAPTURE);
  }
}
