import { RunLoopMode } from "./ports";

const TRACKING_MODE = "UITrackingRunLoopMode";

export function registrationKey(loop: number, mode: string): string {
  return `${loop}:${mode}`;
}

/** The mode an NSString names; nil stands for the default mode. */
export function modeName(host: { text(pointer: number): string }, mode: number): string {
  return mode ? host.text(mode) : RunLoopMode.Default;
}

/** The modes kCFRunLoopCommonModes covers: two by default, plus CFRunLoopAddCommonMode additions. */
export class RunLoopModes {
  private readonly added = new Map<number, Set<string>>();
  common(loop: number): string[] {
    return [RunLoopMode.Default, TRACKING_MODE, ...(this.added.get(loop) ?? [])];
  }
  expand(loop: number, mode: string): readonly string[] {
    return mode === RunLoopMode.Common ? this.common(loop) : [mode];
  }
  /** Whether something registered in these modes takes part in a run of the loop in `mode`. */
  covers(loop: number, registered: ReadonlySet<string>, mode: string): boolean {
    if (registered.has(mode)) return true;
    const common = this.common(loop);
    if (mode === RunLoopMode.Common) return common.some((name) => registered.has(name));
    return registered.has(RunLoopMode.Common) && common.includes(mode);
  }
  /** Drops the additions of a thread that has ended. */
  forget(loop: number): void {
    this.added.delete(loop);
  }
  /** Whether `mode` was not yet one of the common modes. */
  add(loop: number, mode: string): boolean {
    if (this.common(loop).includes(mode)) return false;
    const modes = this.added.get(loop) ?? new Set<string>();
    modes.add(mode);
    this.added.set(loop, modes);
    return true;
  }
}
