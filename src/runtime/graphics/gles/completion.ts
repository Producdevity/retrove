import { nextTask } from "../../cpu/worker/next-task";

/**
 * Something the GPU finishes on its own. WebGL tells about it only after the event loop ran, so
 * a guest that asks again and again without a pause is given one turn of the loop for each answer.
 */
export class Completion {
  #done = false;
  #missed = false;
  constructor(private readonly poll: () => boolean) {}

  get done(): boolean {
    return (this.#done ||= this.poll());
  }
  /** Whether it finished; only an answer after an earlier "no" waits, and for one turn. */
  check(): boolean | Promise<boolean> {
    if (this.done) return true;
    if (this.#missed) return nextTask().then(() => this.done);
    this.#missed = true;
    return false;
  }
  /** Whether it finishes within `milliseconds`. */
  async within(milliseconds: number): Promise<boolean> {
    const deadline = performance.now() + milliseconds;
    while (!this.done) {
      if (performance.now() >= deadline) return false;
      await nextTask();
    }
    return true;
  }
}

/** Passes on an answer, at once where it is known. */
export function whenKnown(
  answer: boolean | Promise<boolean>,
  use: (done: boolean) => void,
): void | Promise<void> {
  return typeof answer === "boolean" ? use(answer) : answer.then(use);
}
