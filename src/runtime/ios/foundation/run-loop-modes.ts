import { RunLoopMode } from "./ports";

const TRACKING_MODE = "UITrackingRunLoopMode";

export function registrationKey(loop: number, mode: string): string {
  return `${loop}:${mode}`;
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
  /** Whether `mode` was not yet one of the common modes. */
  add(loop: number, mode: string): boolean {
    if (this.common(loop).includes(mode)) return false;
    const modes = this.added.get(loop) ?? new Set<string>();
    modes.add(mode);
    this.added.set(loop, modes);
    return true;
  }
}
