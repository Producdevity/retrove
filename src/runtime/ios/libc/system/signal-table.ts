import { write32, type GuestMemory } from "../../../memory/guest-memory";
import { GuestProcess } from "../../platform";
import type { GuestHeap } from "../guest-imports";
import type { CallGuest } from "./types";

export const MAX_SIGNAL = 31;
export const Signal = {
  Kill: 9,
  Urgent: 16,
  Stop: 17,
  Continue: 19,
  Child: 20,
  WindowChange: 28,
  Info: 29,
} as const;
export const Disposition = { Default: 0, Ignore: 1, Error: 0xffffffff } as const;
export const ActionFlag = {
  ResetHandler: 0x4,
  NoDefer: 0x10,
  Info: 0x40,
} as const;
const IGNORED_BY_DEFAULT: readonly number[] = [
  Signal.Urgent,
  Signal.Continue,
  Signal.Child,
  Signal.WindowChange,
  Signal.Info,
];
/** siginfo_t on 32-bit Darwin. */
const SIGINFO_BYTES = 64;
const UCONTEXT_BYTES = 768;
const SIGINFO_USER_CODE = 0x10001;
const MOBILE_USER = 501;
const Info = { Signal: 0, Code: 8, Pid: 12, Uid: 16 } as const;
const Argument = { Info: 1, Context: 2 } as const;

export interface SignalAction {
  handler: number;
  mask: number;
  flags: number;
}
const DEFAULT_ACTION: SignalAction = { handler: Disposition.Default, mask: 0, flags: 0 };
/** Signals that can never be blocked, caught or ignored. */
const UNBLOCKABLE = (1 << (Signal.Kill - 1)) | (1 << (Signal.Stop - 1));

export const signalBit = (number: number): number => 1 << (number - 1);
export const validSignal = (number: number): boolean => number >= 1 && number <= MAX_SIGNAL;

/** Per-process signal dispositions, per-thread masks and pending signals. */
export class SignalTable {
  readonly #actions = new Map<number, SignalAction>();
  readonly #masks = new Map<number, number>();
  #pending = 0;
  constructor(
    private readonly cpu: GuestMemory,
    private readonly heap: GuestHeap,
    private readonly callGuest: CallGuest,
    private readonly threadID: () => number,
  ) {}
  action(number: number): SignalAction {
    return { ...(this.#actions.get(number) ?? DEFAULT_ACTION) };
  }
  setAction(number: number, action: SignalAction): void {
    this.#actions.set(number, { ...action, mask: action.mask & ~UNBLOCKABLE });
  }
  get mask(): number {
    return this.#masks.get(this.threadID()) ?? 0;
  }
  set mask(value: number) {
    this.#masks.set(this.threadID(), value & ~UNBLOCKABLE);
  }
  get pending(): number {
    return this.#pending & this.mask;
  }
  /** Changes the mask, then delivers whatever the change unblocked. */
  async update(mask: number): Promise<void> {
    this.mask = mask;
    for (let number = 1; number <= MAX_SIGNAL; number++)
      if (this.#pending & signalBit(number) && !(this.mask & signalBit(number))) {
        this.#pending &= ~signalBit(number);
        await this.deliver(number);
      }
  }
  /** Runs the handler on the calling thread, or holds the signal while it is blocked. */
  async deliver(number: number): Promise<void> {
    if (this.mask & signalBit(number)) {
      this.#pending |= signalBit(number);
      return;
    }
    const action = this.action(number);
    if (action.handler === Disposition.Ignore) return;
    if (action.handler === Disposition.Default) {
      if (IGNORED_BY_DEFAULT.includes(number)) return;
      throw new Error(`Guest received Darwin signal ${number}`);
    }
    const saved = this.mask;
    this.mask = saved | action.mask | (action.flags & ActionFlag.NoDefer ? 0 : signalBit(number));
    if (action.flags & ActionFlag.ResetHandler) this.#actions.delete(number);
    try {
      await this.#invoke(action, number);
    } finally {
      await this.update(saved);
    }
  }
  async #invoke(action: SignalAction, number: number): Promise<void> {
    if (!(action.flags & ActionFlag.Info)) {
      await this.callGuest(action.handler, [number]);
      return;
    }
    const info = this.heap.zero(SIGINFO_BYTES + UCONTEXT_BYTES),
      context = info + SIGINFO_BYTES;
    if (!info) throw new Error("Guest heap exhausted delivering a signal");
    write32(this.cpu, info + Info.Signal, number);
    write32(this.cpu, info + Info.Code, SIGINFO_USER_CODE);
    write32(this.cpu, info + Info.Pid, GuestProcess.Identifier);
    write32(this.cpu, info + Info.Uid, MOBILE_USER);
    const args: number[] = [number];
    args[Argument.Info] = info;
    args[Argument.Context] = context;
    try {
      await this.callGuest(action.handler, args);
    } finally {
      this.heap.free(info);
    }
  }
}
