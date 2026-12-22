import type { VisibilitySource } from "../uikit/application/display-refresh";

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
const VISIBILITY = "visibilitychange";

function isPad(value: unknown): value is BrowserPad {
  return (
    !!value && typeof value === "object" && "index" in value && "mapping" in value && "id" in value
  );
}

/** Collects the browser's controller events until the run loop takes them, and reads values. */
export class BrowserPads {
  readonly #events: PadEvent[] = [];
  #listening = false;
  /** Whether events may have been lost: before the start, or while the page was hidden. */
  #uncertain = false;
  constructor(
    private readonly page: PadPage | undefined,
    private readonly visibility: VisibilitySource | undefined,
  ) {}

  readonly #changed = (event: Event): void => {
    const pad: unknown = "gamepad" in event ? event.gamepad : undefined;
    if (isPad(pad)) this.#events.push({ connected: event.type === CONNECTED, pad });
  };
  readonly #shown = (): void => {
    if (!this.hidden) this.#uncertain = true;
  };
  start(): void {
    if (this.#listening) return;
    this.#listening = true;
    this.page?.addEventListener(CONNECTED, this.#changed);
    this.page?.addEventListener(DISCONNECTED, this.#changed);
    this.visibility?.addEventListener(VISIBILITY, this.#shown);
    this.#uncertain = true;
  }
  stop(): void {
    this.#listening = false;
    this.page?.removeEventListener(CONNECTED, this.#changed);
    this.page?.removeEventListener(DISCONNECTED, this.#changed);
    this.visibility?.removeEventListener(VISIBILITY, this.#shown);
    this.#uncertain = false;
    this.#events.length = 0;
  }
  get hidden(): boolean {
    return this.visibility?.hidden ?? false;
  }
  get pending(): boolean {
    return this.#uncertain || this.#events.length > 0;
  }
  /** The oldest event, until `finish` removes it. */
  get next(): PadEvent | undefined {
    return this.#events[0];
  }
  finish(): void {
    this.#events.shift();
  }
  /** Compares the `known` controllers with the browser's if events may be lost, and adds those. */
  recover(known: readonly BrowserPad[]): void {
    if (!this.#uncertain) return;
    this.#uncertain = false;
    const pads = this.read();
    if (!pads) return;
    for (const pad of known)
      if (!pads.some((shown) => shown?.index === pad.index))
        this.#events.push({ connected: false, pad });
    for (const pad of pads) if (pad) this.#events.push({ connected: true, pad });
  }
  /** The browser's list, or nothing if the page may not have it. */
  read(): PadList | undefined {
    try {
      return this.page?.navigator?.getGamepads?.();
    } catch {
      // A page may be denied the API by its permissions policy.
      return undefined;
    }
  }
}
