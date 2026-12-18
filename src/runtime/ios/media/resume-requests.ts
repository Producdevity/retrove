/** The players that wait for a tap, reported to the page as one flag. */
export class ResumeRequests {
  readonly #waiting = new Set<unknown>();
  constructor(private readonly report: ((needed: boolean) => void) | undefined) {}
  set(owner: unknown, needed: boolean): void {
    if (needed) this.#waiting.add(owner);
    else this.#waiting.delete(owner);
    this.report?.(this.#waiting.size > 0);
  }
}
