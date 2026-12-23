import { RunLoopMode } from "./ports";

const COMMON_MODES: readonly string[] = [RunLoopMode.Default, "UITrackingRunLoopMode"];

export function registrationKey(loop: number, mode: string): string {
  return `${loop}:${mode}`;
}

/** The mode an NSString names; nil stands for the default mode. */
export function modeName(host: { text(pointer: number): string }, mode: number): string {
  return mode ? host.text(mode) : RunLoopMode.Default;
}

/** The modes kCFRunLoopCommonModes covers: two by default, plus CFRunLoopAddCommonMode additions. */
export class RunLoopModes {
  /** The common modes of the loops that have more than the two. */
  private readonly extended = new Map<number, readonly string[]>();
  common(loop: number): readonly string[] {
    return this.extended.get(loop) ?? COMMON_MODES;
  }
  expand(loop: number, mode: string): readonly string[] {
    return mode === RunLoopMode.Common ? this.common(loop) : [mode];
  }
  /** Whether something registered in these modes takes part in a run of the loop in `mode`. */
  covers(loop: number, registered: ReadonlySet<string>, mode: string): boolean {
    if (registered.has(mode)) return true;
    if (mode === RunLoopMode.Common) return this.takesPart(loop, registered, mode);
    return registered.has(RunLoopMode.Common) && this.common(loop).includes(mode);
  }
  /** Whether one of the modes `mode` stands for is in `names`. */
  takesPart(loop: number, names: ReadonlySet<string>, mode: string): boolean {
    if (mode !== RunLoopMode.Common) return names.has(mode);
    for (const name of this.common(loop)) if (names.has(name)) return true;
    return false;
  }
  /** Drops the additions of a thread that has ended. */
  forget(loop: number): void {
    this.extended.delete(loop);
  }
  /** Whether `mode` was not yet one of the common modes. */
  add(loop: number, mode: string): boolean {
    const common = this.common(loop);
    if (common.includes(mode)) return false;
    this.extended.set(loop, [...common, mode]);
    return true;
  }
}
