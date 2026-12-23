import type { VisibilitySource } from "./display-refresh";
export const ApplicationState = { Active: 0, Inactive: 1, Background: 2 } as const;
type ApplicationState = (typeof ApplicationState)[keyof typeof ApplicationState];
export const LifecycleEvent = {
  Active: {
    selector: "applicationDidBecomeActive:",
    notification: "UIApplicationDidBecomeActiveNotification",
  },
  Inactive: {
    selector: "applicationWillResignActive:",
    notification: "UIApplicationWillResignActiveNotification",
  },
  Background: {
    selector: "applicationDidEnterBackground:",
    notification: "UIApplicationDidEnterBackgroundNotification",
  },
  Foreground: {
    selector: "applicationWillEnterForeground:",
    notification: "UIApplicationWillEnterForegroundNotification",
  },
} as const;
type LifecycleEvent = (typeof LifecycleEvent)[keyof typeof LifecycleEvent];
const LAUNCHED = "UIApplicationDidFinishLaunchingNotification";
interface LifecycleHost {
  delegate(selector: LifecycleEvent["selector"]): Promise<void>;
  notify(notification: LifecycleEvent["notification"] | typeof LAUNCHED): Promise<void>;
}
export class ApplicationLifecycle {
  readonly #host: LifecycleHost;
  readonly #pending: boolean[] = [];
  readonly #foreground: (() => void)[] = [];
  readonly #background: (() => Promise<void>)[] = [];
  #state: ApplicationState = ApplicationState.Inactive;
  #source: VisibilitySource | undefined;
  #started = false;
  #closed = false;
  #pumping = false;
  constructor(host: LifecycleHost) {
    this.#host = host;
  }
  get state(): ApplicationState {
    return this.#state;
  }
  get active(): boolean {
    return this.#state === ApplicationState.Active;
  }
  readonly #changed = (): void => {
    const visible = !this.#source?.hidden;
    if (this.#pending.at(-1) !== visible) this.#pending.push(visible);
  };
  async #emit(event: LifecycleEvent): Promise<void> {
    await this.#host.delegate(event.selector);
    await this.#host.notify(event.notification);
    if (event === LifecycleEvent.Background) for (const task of this.#background) await task();
  }
  /** Runs `task` each time the app has heard that it is in the background. */
  onBackground(task: () => Promise<void>): void {
    this.#background.push(task);
  }
  /** Runs `task` each time the app has returned from the background. */
  onForeground(task: () => void): void {
    this.#foreground.push(task);
  }
  launched(): Promise<void> {
    return this.#host.notify(LAUNCHED);
  }
  async start(source?: VisibilitySource): Promise<void> {
    if (this.#started || this.#closed) throw new Error("Application lifecycle cannot start twice.");
    this.#started = true;
    this.#source = source;
    source?.addEventListener("visibilitychange", this.#changed);
    this.#state = source?.hidden ? ApplicationState.Background : ApplicationState.Active;
    await this.#emit(source?.hidden ? LifecycleEvent.Background : LifecycleEvent.Active);
  }
  async #transition(visible: boolean): Promise<void> {
    if (visible && this.#state === ApplicationState.Background) {
      this.#state = ApplicationState.Inactive;
      await this.#host.notify(LifecycleEvent.Foreground.notification);
      await this.#host.delegate(LifecycleEvent.Foreground.selector);
      this.#state = ApplicationState.Active;
      await this.#emit(LifecycleEvent.Active);
      for (const task of this.#foreground) task();
    } else if (!visible && this.#state === ApplicationState.Active) {
      this.#state = ApplicationState.Inactive;
      await this.#emit(LifecycleEvent.Inactive);
      this.#state = ApplicationState.Background;
      await this.#emit(LifecycleEvent.Background);
    }
  }
  pump(): Promise<void> | undefined {
    if (!this.#started || this.#closed) return undefined;
    if (this.#pumping) throw new Error("Application lifecycle cannot be dispatched concurrently.");
    return this.#pending.length ? this.#deliver() : undefined;
  }
  async #deliver(): Promise<void> {
    this.#pumping = true;
    try {
      for (const visible of this.#pending.splice(0)) await this.#transition(visible);
    } finally {
      this.#pumping = false;
    }
  }
  /** Sends the app to the background for good; later visibility changes are dropped. */
  async leave(): Promise<void> {
    this.#source?.removeEventListener("visibilitychange", this.#changed);
    this.#pending.splice(0, this.#pending.length, false);
    await this.pump();
  }
  close(): void {
    this.#closed = true;
    this.#source?.removeEventListener("visibilitychange", this.#changed);
    this.#pending.length = 0;
  }
}
