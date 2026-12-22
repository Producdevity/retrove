/** The part of the browser's Gamepad that the runtime reads. */
export interface BrowserPad {
  readonly index: number;
  readonly id: string;
  readonly mapping: string;
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly axes: readonly number[];
}
type PadList = readonly (BrowserPad | null | undefined)[];
/** The window, or a page without the Gamepad API. */
export interface PadPage extends EventTarget {
  readonly navigator?: { getGamepads?(): PadList } | undefined;
}
export interface PadEvent {
  readonly connected: boolean;
  readonly pad: BrowserPad;
}
const CONNECTED = "gamepadconnected";
const DISCONNECTED = "gamepaddisconnected";

function isPad(value: unknown): value is BrowserPad {
  return (
    !!value && typeof value === "object" && "index" in value && "mapping" in value && "id" in value
  );
}

/** Collects the browser's controller events until the run loop takes them, and reads values. */
export class BrowserPads {
  readonly #events: PadEvent[] = [];
  #listening = false;
  constructor(private readonly page: PadPage | undefined) {}

  readonly #changed = (event: Event): void => {
    const pad: unknown = "gamepad" in event ? event.gamepad : undefined;
    if (isPad(pad)) this.#events.push({ connected: event.type === CONNECTED, pad });
  };
  start(): void {
    if (this.#listening) return;
    this.#listening = true;
    this.page?.addEventListener(CONNECTED, this.#changed);
    this.page?.addEventListener(DISCONNECTED, this.#changed);
    this.rescan();
  }
  stop(): void {
    this.#listening = false;
    this.page?.removeEventListener(CONNECTED, this.#changed);
    this.page?.removeEventListener(DISCONNECTED, this.#changed);
    this.#events.length = 0;
  }
  /** Reports the controllers the browser already shows, whose event may have passed. */
  rescan(): void {
    if (!this.#listening) return;
    for (const pad of this.read()) if (pad) this.#events.push({ connected: true, pad });
  }
  get pending(): boolean {
    return this.#events.length > 0;
  }
  take(): readonly PadEvent[] {
    return this.#events.splice(0);
  }
  read(): PadList {
    try {
      return this.page?.navigator?.getGamepads?.() ?? [];
    } catch {
      // A page may be denied the API by its permissions policy.
      return [];
    }
  }
}
