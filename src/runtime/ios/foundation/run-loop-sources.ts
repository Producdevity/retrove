import { WORD_BYTES } from "../abi/scalars";
import type { Eventually } from "../libc/files/eventually";
import { RunLoopMode } from "./ports";
import { registrationKey as key } from "./run-loop-modes";
import type { RunLoopSourceHost, Source } from "./run-loop-source-model";

/** Word offsets in CFRunLoopSourceContext version 0. */
const Context = { Version: 0, Info: 1, Retain: 2, Release: 3, Schedule: 7, Cancel: 8, Perform: 9 };
const SOURCE_CONTEXT_WORDS = 10;
const SOURCE_CLASS = "__CFRunLoopSource";

/** CFRunLoopSource version 0, and the loops and modes each one is registered in. */
export class RunLoopSources {
  private readonly sources = new Map<number, Source>();
  private readonly klass: number;
  constructor(private readonly host: RunLoopSourceHost) {
    this.klass = host.hostClass(SOURCE_CLASS, "NSObject");
    host.method(SOURCE_CLASS, false, "dealloc", async (self) => {
      await this.invalidate(self);
      const source = this.sources.get(self);
      this.sources.delete(self);
      if (source?.release) await host.callGuest(source.release, [source.info]);
      host.destroy(self);
    });
  }
  order(pointer: number): number {
    return this.sources.get(pointer)?.order ?? 0;
  }
  isValid(pointer: number): boolean {
    return this.sources.get(pointer)?.valid ?? false;
  }
  /** The CFRunLoopSourceContext words of the source, with the retained info. */
  context(pointer: number): readonly number[] {
    return this.sources.get(pointer)?.context ?? [];
  }
  /** Registers sources that were added to the common modes in the mode just made common. */
  async registerCommonMode(loop: number, mode: string): Promise<void> {
    for (const source of this.sources.values()) {
      const common = [...source.registrations].find(
        ([entry, registered]) =>
          entry.startsWith(`${loop}:`) && this.host.text(registered) === RunLoopMode.Common,
      );
      if (!source.valid || !common) continue;
      source.registrations.set(key(loop, mode), common[1]);
      if (source.schedule)
        await this.host.callGuest(source.schedule, [source.info, loop, common[1]]);
    }
  }
  modeName(mode: number): string {
    return this.host.text(mode);
  }
  async create(order: number, context: number): Promise<number> {
    if (!context) return 0;
    const word = (index: number): number => this.host.read(context + index * WORD_BYTES);
    if (word(Context.Version) !== 0)
      throw new Error("Only version 0 CFRunLoopSource contexts are supported.");
    const retain = word(Context.Retain),
      info = retain ? await this.host.callGuest(retain, [word(Context.Info)]) : word(Context.Info),
      pointer = this.host.alloc(this.klass),
      words = Array.from({ length: SOURCE_CONTEXT_WORDS }, (_, index) => word(index));
    words[Context.Info] = info;
    this.sources.set(pointer, {
      order,
      context: words,
      info,
      release: word(Context.Release),
      schedule: word(Context.Schedule),
      cancel: word(Context.Cancel),
      perform: word(Context.Perform),
      signaled: false,
      valid: true,
      held: false,
      registrations: new Map(),
    });
    return pointer;
  }
  /** A source whose perform runs host code; the caller owns the returned reference. */
  createHost(run: () => Promise<void>): number {
    const pointer = this.host.alloc(this.klass);
    this.sources.set(pointer, {
      order: 0,
      context: [],
      info: 0,
      release: 0,
      schedule: 0,
      cancel: 0,
      perform: 0,
      run,
      signaled: false,
      valid: true,
      held: false,
      registrations: new Map(),
    });
    return pointer;
  }
  private async fire(source: Source): Promise<void> {
    if (source.run) await source.run();
    else if (source.perform) await this.host.callGuest(source.perform, [source.info]);
  }
  async add(loop: number, pointer: number, mode: number): Promise<void> {
    const source = this.sources.get(pointer);
    if (!source?.valid) return;
    for (const name of this.host.commonModes.expand(loop, this.host.text(mode))) {
      const entry = key(loop, name);
      if (source.registrations.has(entry)) continue;
      source.registrations.set(entry, mode);
      if (!source.held) this.host.retain(pointer);
      source.held = true;
      if (source.schedule) await this.host.callGuest(source.schedule, [source.info, loop, mode]);
    }
  }
  async remove(loop: number, pointer: number, mode: number): Promise<void> {
    const source = this.sources.get(pointer);
    if (!source) return;
    for (const name of this.host.commonModes.expand(loop, this.host.text(mode))) {
      if (!source.registrations.delete(key(loop, name))) continue;
      if (source.cancel) await this.host.callGuest(source.cancel, [source.info, loop, mode]);
    }
    await this.letGo(pointer, source);
  }
  /** Gives up the run loops' reference once the source is on none of them. */
  private async letGo(pointer: number, source: Source): Promise<void> {
    if (!source.held || source.registrations.size) return;
    source.held = false;
    await this.host.release(pointer);
  }
  /** Takes every source off the run loop of a thread that has ended. */
  async forget(loop: number): Promise<void> {
    const prefix = `${loop}:`;
    for (const [pointer, source] of [...this.sources]) {
      const modes = [...source.registrations].filter(([entry]) => entry.startsWith(prefix));
      for (const [entry, mode] of modes) {
        source.registrations.delete(entry);
        if (source.cancel) await this.host.callGuest(source.cancel, [source.info, loop, mode]);
      }
      if (modes.length) await this.letGo(pointer, source);
    }
  }
  async invalidate(pointer: number): Promise<void> {
    const source = this.sources.get(pointer);
    if (!source?.valid) return;
    source.valid = false;
    const entries = [...source.registrations];
    source.registrations.clear();
    for (const [entry, mode] of entries)
      if (source.cancel)
        await this.host.callGuest(source.cancel, [
          source.info,
          Number(entry.slice(0, entry.indexOf(":"))),
          mode,
        ]);
    await this.letGo(pointer, source);
  }
  signal(pointer: number): void {
    const source = this.sources.get(pointer);
    if (source?.valid) source.signaled = true;
  }
  isSignaled(pointer: number): number {
    return Number(this.sources.get(pointer)?.signaled ?? false);
  }
  private registered(loop: number, mode: string): [number, Source][] {
    const entry = key(loop, mode);
    return [...this.sources]
      .filter(([, source]) => source.valid && source.registrations.has(entry))
      .toSorted(([, left], [, right]) => left.order - right.order);
  }
  /** The modes the run loop has: the default mode and every mode a source is registered in. */
  modes(loop: number): string[] {
    const names = new Set<string>([RunLoopMode.Default]);
    const prefix = `${loop}:`;
    for (const source of this.sources.values())
      if (source.valid)
        for (const entry of source.registrations.keys())
          if (entry.startsWith(prefix)) names.add(entry.slice(prefix.length));
    return [...names];
  }
  contains(loop: number, pointer: number, mode: string): boolean {
    const source = this.sources.get(pointer);
    return (
      Boolean(source?.valid) &&
      this.host.commonModes
        .expand(loop, mode)
        .every((name) => source?.registrations.has(key(loop, name)))
    );
  }
  /** Whether a valid source is registered. */
  has(loop: number, mode: string): boolean {
    if (!this.sources.size) return false;
    const entry = key(loop, mode);
    for (const source of this.sources.values())
      if (source.valid && source.registrations.has(entry)) return true;
    return false;
  }
  signaled(loop: number, mode: string): boolean {
    if (!this.sources.size) return false;
    for (const source of this.sources.values())
      if (source.signaled && source.valid && source.registrations.has(key(loop, mode))) return true;
    return false;
  }
  /** Performs the signaled sources of the mode, or the first of them; true when there was one. */
  perform(loop: number, mode: string, first = false): Eventually<boolean> {
    return this.signaled(loop, mode) && this.performAll(loop, mode, first);
  }
  private async performAll(loop: number, mode: string, first: boolean): Promise<boolean> {
    let handled = false;
    for (const [pointer, source] of this.registered(loop, mode)) {
      // The callbacks before may have taken it off the loop.
      if (!source.signaled || !source.registrations.has(key(loop, mode))) continue;
      source.signaled = false;
      this.host.retain(pointer);
      try {
        await this.fire(source);
      } finally {
        await this.host.release(pointer);
      }
      handled = true;
      if (first) break;
    }
    return handled;
  }
}
