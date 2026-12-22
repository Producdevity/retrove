const OFF_KEY = "retrove.skip-crash-offer";
const HANDLED_KEY = "retrove.handled-crashes";
const HANDLED_LIMIT = 100;

export type OfferStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function browserStorage(): OfferStorage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

/** Whether to ask about crashes, and which ones were already reported or dismissed. */
export class CrashOffers {
  /** What this page chose, also when the browser keeps no storage. */
  readonly #handled = new Set<string>();
  #enabled: boolean | undefined;
  constructor(private readonly storage: OfferStorage | undefined = browserStorage()) {}
  get enabled(): boolean {
    if (this.#enabled !== undefined) return this.#enabled;
    try {
      return !this.storage?.getItem(OFF_KEY);
    } catch {
      return true;
    }
  }
  enable(enabled: boolean): void {
    this.#enabled = enabled;
    try {
      if (enabled) this.storage?.removeItem(OFF_KEY);
      else this.storage?.setItem(OFF_KEY, "1");
    } catch {
      /* Applies until the page closes. */
    }
  }
  wants(crash: string): boolean {
    return this.enabled && !this.#handled.has(crash) && !this.stored().includes(crash);
  }
  handled(crash: string): void {
    this.#handled.add(crash);
    const list = [crash, ...this.stored().filter((item) => item !== crash)];
    try {
      this.storage?.setItem(HANDLED_KEY, JSON.stringify(list.slice(0, HANDLED_LIMIT)));
    } catch {
      /* Remembered until the page closes. */
    }
  }
  private stored(): string[] {
    try {
      const value: unknown = JSON.parse(this.storage?.getItem(HANDLED_KEY) ?? "[]");
      return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
    } catch {
      return [];
    }
  }
}
