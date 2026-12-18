import { DispatchObject } from "./dispatch-objects";

/** A dispatch group: enter and leave calls balance, and notifications run when it empties. */
export class DispatchGroup extends DispatchObject {
  #count = 0;
  #notifications: (() => void)[] = [];
  get empty(): boolean {
    return this.#count === 0;
  }
  enter(): void {
    this.#count++;
  }
  leave(): void {
    if (!this.#count) throw new Error("Unbalanced call to dispatch_group_leave()");
    if (--this.#count) return;
    const ready = this.#notifications;
    this.#notifications = [];
    for (const notify of ready) notify();
  }
  /** Runs `notify` when the group is empty, at once if it already is. */
  notify(notify: () => void): void {
    if (this.#count) this.#notifications.push(notify);
    else notify();
  }
}
