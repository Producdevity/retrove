import type { ObjcCore } from "./core";

const DARWIN_CENTER_CLASS = "__CFDarwinNotificationCenter";
interface DarwinObserver {
  readonly observer: number;
  readonly callback: number;
  readonly name: string;
}

/** The Darwin notification center of one process: names only, no object or user info. */
export class DarwinNotifications {
  #center = 0;
  readonly #observers: DarwinObserver[] = [];
  constructor(
    private readonly core: Pick<ObjcCore, "registry" | "ownership" | "strings" | "guest">,
  ) {
    core.registry.hostClass(DARWIN_CENTER_CLASS, "NSObject");
  }
  center(): number {
    const { registry, ownership } = this.core;
    this.#center ||= ownership.alloc(registry.names.get(DARWIN_CENTER_CLASS) ?? 0);
    return this.#center;
  }
  owns(center: number): boolean {
    return center !== 0 && center === this.#center;
  }
  add(observer: number, callback: number, name: number): void {
    if (!callback || !name) return;
    const text = this.core.strings.text(name);
    const known = this.#observers.some(
      (entry) => entry.observer === observer && entry.callback === callback && entry.name === text,
    );
    if (!known) this.#observers.push({ observer, callback, name: text });
  }
  remove(observer: number, name: number): void {
    const text = name ? this.core.strings.text(name) : undefined;
    for (let index = this.#observers.length - 1; index >= 0; index--) {
      const entry = this.#observers[index];
      if (entry?.observer === observer && (text === undefined || entry.name === text))
        this.#observers.splice(index, 1);
    }
  }
  async post(name: number): Promise<void> {
    if (!name) return;
    const text = this.core.strings.text(name);
    for (const entry of [...this.#observers])
      if (entry.name === text && this.#observers.includes(entry))
        await this.core.guest.callGuest(entry.callback, [this.#center, entry.observer, name, 0, 0]);
  }
}
