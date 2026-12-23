export const MAX_SIGNAL = 31;
export const Signal = {
  Abort: 6,
  Kill: 9,
  Bus: 10,
  Segment: 11,
  Urgent: 16,
  Stop: 17,
  Continue: 19,
  Child: 20,
  WindowChange: 28,
  Info: 29,
} as const;
export const Disposition = { Default: 0, Ignore: 1, Error: 0xffffffff } as const;
export const ActionFlag = {
  OnStack: 0x1,
  Restart: 0x2,
  ResetHandler: 0x4,
  NoDefer: 0x10,
} as const;
const IGNORED_BY_DEFAULT: readonly number[] = [
  Signal.Urgent,
  Signal.Continue,
  Signal.Child,
  Signal.WindowChange,
  Signal.Info,
];

export interface SignalAction {
  readonly handler: number;
  readonly mask: number;
  readonly flags: number;
}
const DEFAULT_ACTION: SignalAction = { handler: Disposition.Default, mask: 0, flags: 0 };
/** Signals that can never be blocked, caught or ignored. */
const UNBLOCKABLE = (1 << (Signal.Kill - 1)) | (1 << (Signal.Stop - 1));
/** Signals no thread was named for. */
const PROCESS = 0;

export const signalBit = (number: number): number => 1 << (number - 1);
export const validSignal = (number: number): boolean => number >= 1 && number <= MAX_SIGNAL;

/** Per-process signal dispositions, per-thread masks and pending signals. */
export class SignalTable {
  readonly #actions = new Map<number, SignalAction>();
  readonly #masks = new Map<number, number>();
  readonly #pending = new Map<number, number>();
  constructor(
    /** Hears of each mask set, which setjmp reads from guest memory. */
    private readonly keep: (thread: number, mask: number) => void,
  ) {}
  action(number: number): SignalAction {
    return this.#actions.get(number) ?? DEFAULT_ACTION;
  }
  setAction(number: number, action: SignalAction): void {
    this.#actions.set(number, { ...action, mask: action.mask & ~UNBLOCKABLE });
  }
  resetAction(number: number): void {
    this.#actions.delete(number);
  }
  /** The guest function that catches the signal, or 0. */
  handler(number: number): number {
    const { handler } = this.action(number);
    return handler === Disposition.Default || handler === Disposition.Ignore ? 0 : handler;
  }
  ignores(number: number): boolean {
    const { handler } = this.action(number);
    return (
      handler === Disposition.Ignore ||
      (handler === Disposition.Default && IGNORED_BY_DEFAULT.includes(number))
    );
  }
  mask(thread: number): number {
    return this.#masks.get(thread) ?? 0;
  }
  setMask(thread: number, mask: number): void {
    const allowed = (mask & ~UNBLOCKABLE) >>> 0;
    this.#masks.set(thread, allowed);
    this.keep(thread, allowed);
  }
  blocks(thread: number, number: number): boolean {
    return (this.mask(thread) & signalBit(number)) !== 0;
  }
  /** Keeps a signal for `thread`, or for whichever thread unblocks it first. */
  post(number: number, thread = PROCESS): void {
    this.#pending.set(thread, (this.#pending.get(thread) ?? 0) | signalBit(number));
  }
  /** Whether any signal waits for a thread. */
  get waiting(): boolean {
    return this.#pending.size > 0;
  }
  pending(thread: number): number {
    return (this.#pending.get(thread) ?? 0) | (this.#pending.get(PROCESS) ?? 0);
  }
  /** Removes the lowest signal in `set` that waits for the thread, or returns 0. */
  take(thread: number, set: number): number {
    const found = this.pending(thread) & set;
    if (!found) return 0;
    const bit = found & -found;
    for (const owner of [thread, PROCESS]) {
      const bits = this.#pending.get(owner) ?? 0;
      if (!(bits & bit)) continue;
      if (bits === bit) this.#pending.delete(owner);
      else this.#pending.set(owner, bits & ~bit);
      break;
    }
    return Math.clz32(0) - Math.clz32(bit);
  }
  /** A new thread starts with its creator's mask. */
  inherit(thread: number, creator: number): void {
    this.setMask(thread, this.mask(creator));
  }
  forget(thread: number): void {
    this.#masks.delete(thread);
    this.#pending.delete(thread);
  }
}
