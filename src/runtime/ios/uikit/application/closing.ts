/** Lets the player close an app the way iOS does: the app enters the background and can save. */
export class ApplicationClosing {
  #listening = false;
  #finish: (() => void) | undefined;
  get requested(): boolean {
    return this.#finish !== undefined;
  }
  /** The app's event loop runs, so it can answer a request. */
  listen(): void {
    this.#listening = true;
  }
  /** Resolves once the app is in the background, or at once when it has no event loop yet. */
  request(): Promise<void> {
    if (!this.#listening) return Promise.resolve();
    return new Promise((resolve) => {
      this.#finish = resolve;
    });
  }
  finish(): void {
    this.#finish?.();
  }
}
