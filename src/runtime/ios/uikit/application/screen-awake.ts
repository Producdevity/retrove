import type { Diagnostic } from "../../package/ipa";
import type { VisibilitySource } from "./display-refresh";

type ScreenLock = Pick<WakeLockSentinel, "released" | "release" | "addEventListener">;
/** The browser's navigator, which may be without the Screen Wake Lock API. */
export interface AwakeNavigator {
  readonly wakeLock?: { request(type: "screen"): Promise<ScreenLock> };
}
/** How long a controller counts as used after its last input. */
const CONTROLLER_IDLE_MS = 180_000;
/** A browser that saves power refuses every request, so taps do not repeat it all the time. */
const RETRY_MS = 5000;
const VISIBILITY = "visibilitychange";
/** The events that give a page the right to ask for what needs a gesture. */
const GESTURES = ["pointerup", "touchend", "keydown"] as const;

async function release(lock: ScreenLock): Promise<void> {
  try {
    await lock.release();
  } catch {
    // The browser has let go of it already.
  }
}

/**
 * Keeps the screen on while the app has disabled the idle timer, or while a controller is in use:
 * iOS counts that as activity, and browsers do not.
 */
export class ScreenAwake {
  #running = false;
  #disabled = false;
  #controllerAt = -Infinity;
  #controllerTimer: ReturnType<typeof setTimeout> | undefined;
  #lock: ScreenLock | undefined;
  #requesting = false;
  /** The page was hidden or shown during a request, whose failure then says nothing. */
  #changed = false;
  #waiting = false;
  #retriedAt = -Infinity;
  #reported = false;
  constructor(
    private readonly navigator: AwakeNavigator | undefined,
    private readonly page: VisibilitySource | undefined,
    private readonly diagnostic: Diagnostic,
  ) {}
  get idleTimerDisabled(): boolean {
    return this.#disabled;
  }
  set idleTimerDisabled(disabled: boolean) {
    if (disabled === this.#disabled) return;
    this.#disabled = disabled;
    this.#update();
  }
  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.page?.addEventListener(VISIBILITY, this.#visibility);
    this.#update();
  }
  close(): void {
    if (!this.#running) return;
    this.#running = false;
    this.page?.removeEventListener(VISIBILITY, this.#visibility);
    clearTimeout(this.#controllerTimer);
    this.#controllerTimer = undefined;
    this.#update();
  }
  /** The player has done something with a controller. */
  controllerUsed(): void {
    this.#controllerAt = performance.now();
    if (!this.#running || this.#controllerTimer !== undefined) return;
    this.#controllerTimer = setTimeout(this.#controllerIdle, CONTROLLER_IDLE_MS);
    this.#update();
  }
  readonly #controllerIdle = (): void => {
    const left = this.#controllerAt + CONTROLLER_IDLE_MS - performance.now();
    this.#controllerTimer = left > 0 ? setTimeout(this.#controllerIdle, left) : undefined;
    this.#update();
  };
  get #wanted(): boolean {
    return this.#running && (this.#disabled || this.#controllerTimer !== undefined);
  }
  readonly #visibility = (): void => {
    this.#changed = true;
    this.#update();
  };
  #update(): void {
    if (!this.#wanted) {
      this.#waitForGesture(false);
      if (this.#lock) void release(this.#lock);
      this.#lock = undefined;
      return;
    }
    if (this.#requesting || this.page?.hidden || (this.#lock && !this.#lock.released)) return;
    void this.#request();
  }
  async #request(): Promise<void> {
    if (!this.navigator?.wakeLock) {
      this.#report("The browser cannot keep the screen on");
      return;
    }
    this.#requesting = true;
    this.#changed = false;
    let lock: ScreenLock | undefined;
    try {
      lock = await this.navigator.wakeLock.request("screen");
      this.#hold(lock);
    } catch (error) {
      if (this.#wanted && !this.#changed) {
        this.#report("The browser refused to keep the screen on", { message: String(error) });
        this.#waitForGesture(true);
      }
    }
    this.#requesting = false;
    if (this.#changed || !this.#wanted) this.#update();
  }
  #hold(lock: ScreenLock): void {
    this.#lock = lock;
    this.#waitForGesture(false);
    lock.addEventListener(
      "release",
      () => {
        if (this.#lock !== lock) return;
        this.#lock = undefined;
        // Released on a page in view, to save power: a new request at once would do no good.
        if (!this.page?.hidden) this.#waitForGesture(true);
      },
      { once: true },
    );
  }
  readonly #gesture = (): void => {
    const now = performance.now();
    if (now - this.#retriedAt < RETRY_MS) return;
    this.#retriedAt = now;
    this.#update();
  };
  #waitForGesture(waiting: boolean): void {
    if (waiting === this.#waiting) return;
    this.#waiting = waiting;
    for (const name of GESTURES)
      if (waiting) this.page?.addEventListener(name, this.#gesture, { capture: true });
      else this.page?.removeEventListener(name, this.#gesture, { capture: true });
  }
  #report(message: string, details?: unknown): void {
    if (this.#reported) return;
    this.#reported = true;
    this.diagnostic("info", "uikit", message, details);
  }
}
