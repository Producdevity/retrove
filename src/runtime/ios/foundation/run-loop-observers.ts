import { WORD_BYTES } from "../abi/scalars";
import type { FoundationHost } from "../objc/host";
import { BLOCK_INVOKE_OFFSET } from "./host/constants";
import { registrationKey, type RunLoopModes } from "./run-loop-modes";
import { RunLoopMode } from "./ports";

/** CFRunLoopActivity. */
export const RunLoopActivity = {
  Entry: 1,
  BeforeTimers: 2,
  BeforeSources: 4,
  BeforeWaiting: 32,
  AfterWaiting: 64,
  Exit: 128,
} as const;
/** Word offsets in CFRunLoopObserverContext. */
const Context = { Info: 1, Retain: 2, Release: 3 } as const;
export const OBSERVER_CONTEXT_WORDS = 5;
const OBSERVER_CLASS = "__CFRunLoopObserver";

export interface BlockService {
  copy(block: number): Promise<number>;
  release(block: number): Promise<void>;
}
export interface ObserverHost extends FoundationHost {
  read(address: number): number;
  callGuest(fn: number, args: number[]): Promise<number>;
  blocks(): BlockService;
  /** The mode names a CFString or CFArray of strings stands for. */
  modeNames(modes: number): string[];
}
export interface ObserverOptions {
  readonly activities: number;
  readonly repeats: boolean;
  readonly order: number;
  /** A guest callout, or a block that receives the observer and the activity. */
  readonly callout: number;
  readonly block: number;
  /** The CFRunLoopObserverContext words, with `info` already retained. */
  readonly context: readonly number[];
}
interface Observer extends ObserverOptions {
  readonly sequence: number;
  valid: boolean;
  /** Whether a run loop holds a reference to it. */
  held: boolean;
  /** Registration key to the mode string the guest passed. */
  readonly registrations: Map<string, number>;
}
interface PendingBlock {
  readonly loop: number;
  readonly modes: readonly string[];
  readonly block: number;
}

/** CFRunLoopObserver and the blocks CFRunLoopPerformBlock queues, driven by the turns of a run loop. */
export class RunLoopObservers {
  private readonly observers = new Map<number, Observer>();
  /** By loop. It keeps a loop that waits no longer: a set that loses and gets it again grows anew. */
  private readonly waiting = new Map<number, boolean>();
  private pending: PendingBlock[] = [];
  private sequence = 0;
  private readonly klass: number;
  constructor(
    private readonly host: ObserverHost,
    private readonly commonModes: RunLoopModes,
  ) {
    this.klass = host.hostClass(OBSERVER_CLASS, "NSObject");
    host.method(OBSERVER_CLASS, false, "dealloc", async (self) => {
      await this.invalidate(self);
      const observer = this.observers.get(self);
      this.observers.delete(self);
      if (observer?.context[Context.Release])
        await host.callGuest(observer.context[Context.Release] ?? 0, [
          observer.context[Context.Info] ?? 0,
        ]);
      if (observer?.block) await host.blocks().release(observer.block);
      host.destroy(self);
    });
  }
  /** The observer, or undefined for a pointer that is not one. */
  get(pointer: number): Observer | undefined {
    return this.observers.get(pointer);
  }
  create(options: ObserverOptions): number {
    const pointer = this.host.alloc(this.klass);
    this.observers.set(pointer, {
      ...options,
      sequence: this.sequence++,
      valid: true,
      held: false,
      registrations: new Map(),
    });
    return pointer;
  }
  copyBlock(block: number): Promise<number> {
    return this.host.blocks().copy(block);
  }
  /** Reads a context and retains its info, as CFRunLoopObserverCreate does. */
  async copyContext(context: number): Promise<readonly number[]> {
    const words = Array.from({ length: OBSERVER_CONTEXT_WORDS }, (_, index) =>
      context ? this.host.read(context + index * WORD_BYTES) : 0,
    );
    const retain = words[Context.Retain] ?? 0;
    if (retain) words[Context.Info] = await this.host.callGuest(retain, [words[Context.Info] ?? 0]);
    return words;
  }
  add(loop: number, pointer: number, mode: number): void {
    const observer = this.observers.get(pointer);
    if (!observer?.valid) return;
    for (const name of this.commonModes.expand(loop, this.host.text(mode)))
      observer.registrations.set(registrationKey(loop, name), mode);
    if (!observer.held && observer.registrations.size) {
      observer.held = true;
      this.host.retain(pointer);
    }
  }
  async remove(loop: number, pointer: number, mode: number): Promise<void> {
    const observer = this.observers.get(pointer);
    if (!observer) return;
    for (const name of this.commonModes.expand(loop, this.host.text(mode)))
      observer.registrations.delete(registrationKey(loop, name));
    await this.letGo(pointer, observer);
  }
  contains(loop: number, pointer: number, mode: string): boolean {
    const observer = this.observers.get(pointer);
    return (
      Boolean(observer?.valid) &&
      this.commonModes
        .expand(loop, mode)
        .every((name) => observer?.registrations.has(registrationKey(loop, name)))
    );
  }
  async invalidate(pointer: number): Promise<void> {
    const observer = this.observers.get(pointer);
    if (!observer?.valid) return;
    observer.valid = false;
    observer.registrations.clear();
    await this.letGo(pointer, observer);
  }
  /** Takes the observers and blocks off the run loop of a thread that has ended. */
  async forget(loop: number): Promise<void> {
    const prefix = `${loop}:`;
    for (const [pointer, observer] of [...this.observers]) {
      for (const entry of [...observer.registrations.keys()])
        if (entry.startsWith(prefix)) observer.registrations.delete(entry);
      await this.letGo(pointer, observer);
    }
    const left = this.pending.filter((entry) => entry.loop === loop);
    this.pending = this.pending.filter((entry) => entry.loop !== loop);
    for (const { block } of left) await this.host.blocks().release(block);
    this.waiting.delete(loop);
  }
  /** Gives up the run loops' reference once the observer is on none of them. */
  private async letGo(pointer: number, observer: Observer): Promise<void> {
    if (!observer.held || observer.registrations.size) return;
    observer.held = false;
    await this.host.release(pointer);
  }
  /** Registers observers that were added to the common modes in the mode just made common. */
  registerCommonMode(loop: number, mode: string): void {
    for (const observer of this.observers.values()) {
      const common = [...observer.registrations].find(
        ([entry, registered]) =>
          entry.startsWith(`${loop}:`) && this.host.text(registered) === RunLoopMode.Common,
      );
      if (observer.valid && common)
        observer.registrations.set(registrationKey(loop, mode), common[1]);
    }
  }
  isWaiting(loop: number): boolean {
    return this.waiting.get(loop) ?? false;
  }
  /** Delivers `activity` to the valid observers registered in the mode, lowest order first. */
  notify(loop: number, mode: string, activity: number): Promise<void> | undefined {
    if (!this.observers.size) return undefined;
    for (const { valid, activities } of this.observers.values())
      if (valid && activities & activity) return this.notifyAll(loop, mode, activity);
    return undefined;
  }
  private async notifyAll(loop: number, mode: string, activity: number): Promise<void> {
    const entry = registrationKey(loop, mode);
    const due = [...this.observers]
      .filter(([, o]) => o.valid && o.activities & activity && o.registrations.has(entry))
      .toSorted(([, a], [, b]) => a.order - b.order || a.sequence - b.sequence);
    for (const [pointer, observer] of due) {
      if (!observer.valid || !observer.registrations.has(entry)) continue;
      this.host.retain(pointer);
      try {
        await this.callout(pointer, observer, activity);
        if (!observer.repeats) await this.invalidate(pointer);
      } finally {
        await this.host.release(pointer);
      }
    }
  }
  private async callout(pointer: number, observer: Observer, activity: number): Promise<void> {
    if (observer.block)
      await this.host.callGuest(this.host.read(observer.block + BLOCK_INVOKE_OFFSET), [
        observer.block,
        pointer,
        activity,
      ]);
    else
      await this.host.callGuest(observer.callout, [
        pointer,
        activity,
        observer.context[Context.Info] ?? 0,
      ]);
  }
  entry(loop: number, mode: string): Promise<void> | undefined {
    return this.notify(loop, mode, RunLoopActivity.Entry);
  }
  exit(loop: number, mode: string): Promise<void> | undefined {
    return this.notify(loop, mode, RunLoopActivity.Exit);
  }
  beforeWaiting(loop: number, mode: string): Promise<void> | undefined {
    const told = this.notify(loop, mode, RunLoopActivity.BeforeWaiting);
    if (told)
      return told.then(() => {
        this.waiting.set(loop, true);
      });
    this.waiting.set(loop, true);
    return undefined;
  }
  afterWaiting(loop: number, mode: string): Promise<void> | undefined {
    this.waiting.set(loop, false);
    return this.notify(loop, mode, RunLoopActivity.AfterWaiting);
  }
  /** Queues a copy of `block` for the next turn of the loop in any of the modes. */
  async queue(loop: number, modes: number, block: number): Promise<void> {
    const names = this.host.modeNames(modes).flatMap((name) => this.commonModes.expand(loop, name)),
      copy = await this.host.blocks().copy(block);
    // Copying runs the app's code, and `pending` may be another list by then.
    this.pending.push({ loop, modes: names, block: copy });
  }
  hasBlocks(loop: number, mode: string): boolean {
    if (!this.pending.length) return false;
    for (const entry of this.pending)
      if (entry.loop === loop && entry.modes.includes(mode)) return true;
    return false;
  }
  /** Runs the blocks queued before this call for the mode. */
  performBlocks(loop: number, mode: string): Promise<void> | undefined {
    return this.hasBlocks(loop, mode) ? this.performAll(loop, mode) : undefined;
  }
  private async performAll(loop: number, mode: string): Promise<void> {
    const due = this.pending.filter((entry) => entry.loop === loop && entry.modes.includes(mode));
    this.pending = this.pending.filter((entry) => !due.includes(entry));
    for (const { block } of due) {
      await this.host.callGuest(this.host.read(block + BLOCK_INVOKE_OFFSET), [block]);
      await this.host.blocks().release(block);
    }
  }
}
