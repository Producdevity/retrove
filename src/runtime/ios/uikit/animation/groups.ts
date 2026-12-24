import { doubleFromBits } from "../../abi/scalars";
import type { FoundationHost, HostResult } from "../../objc/host";
const VIEW_CLASS = "UIView";
const DEFAULT_DURATION = 0.2;
const MILLISECONDS_PER_SECOND = 1000;
const CURVES = ["ease-in-out", "ease-in", "ease-out", "linear"] as const;
interface Timing {
  duration: number;
  delay: number;
  curve: string;
  start: number;
}
interface Group {
  readonly identifier: number;
  readonly context: number;
  readonly timing: Timing;
  delegate: number;
  willStart: string;
  didStop: string;
}
interface AnimationHost extends Pick<FoundationHost, "method" | "retain" | "release"> {
  thread(): number;
  now(): number;
  selectorName(pointer: number): string;
  send(self: number, selector: string, args: number[]): Promise<HostResult>;
}
class AnimationGroups {
  readonly stacks = new Map<number, Group[]>();
  readonly waiting: { group: Group; deadline: number }[] = [];
  enabled = true;
  /** By thread, the timing of the animation block that runs. */
  readonly #blocks = new Map<number, Timing>();
  constructor(readonly host: AnimationHost) {}
  current() {
    return this.stacks.get(this.host.thread())?.at(-1);
  }
  begin(identifier: number, context: number) {
    const thread = this.host.thread();
    let stack = this.stacks.get(thread);
    if (!stack) {
      stack = [];
      this.stacks.set(thread, stack);
    }
    stack.push({
      identifier: this.host.retain(identifier),
      context,
      timing: { duration: DEFAULT_DURATION, delay: 0, curve: CURVES[0], start: this.host.now() },
      delegate: 0,
      willStart: "",
      didStop: "",
    });
  }
  async dispose(group: Group) {
    await this.host.release(group.identifier);
    await this.host.release(group.delegate);
  }
  async commit() {
    const thread = this.host.thread(),
      stack = this.stacks.get(thread),
      group = stack?.pop();
    if (!group) return;
    if (!stack?.length) this.stacks.delete(thread);
    group.timing.start = this.host.now();
    if (!this.enabled) group.timing.duration = 0;
    try {
      if (group.delegate && group.willStart)
        await this.host.send(group.delegate, group.willStart, [group.identifier, group.context]);
    } catch (error) {
      await this.dispose(group);
      throw error;
    }
    this.waiting.push({
      group,
      deadline:
        group.timing.start + (group.timing.delay + group.timing.duration) * MILLISECONDS_PER_SECOND,
    });
  }
  /** Runs an animation block, whose timing is for the changes its own thread makes. */
  async within<T>(timing: Timing, changes: () => Promise<T>): Promise<T> {
    const thread = this.host.thread(),
      outer = this.#blocks.get(thread);
    this.#blocks.set(thread, timing);
    try {
      return await changes();
    } finally {
      if (outer) this.#blocks.set(thread, outer);
      else this.#blocks.delete(thread);
    }
  }
  context(): Timing | undefined {
    return (
      this.#blocks.get(this.host.thread()) ?? (this.enabled ? this.current()?.timing : undefined)
    );
  }
  pump(): Promise<void> | undefined {
    if (!this.waiting.length) return undefined;
    const now = this.host.now();
    for (const { deadline } of this.waiting) if (deadline <= now) return this.finish(now);
    return undefined;
  }
  private async finish(now: number): Promise<void> {
    const due = this.waiting.filter((value) => value.deadline <= now);
    for (const item of due) {
      const index = this.waiting.indexOf(item);
      if (index < 0) continue;
      this.waiting.splice(index, 1);
      const group = item.group;
      try {
        if (group.delegate && group.didStop)
          await this.host.send(group.delegate, group.didStop, [group.identifier, 1, group.context]);
      } finally {
        await this.dispose(group);
      }
    }
  }
  pending() {
    return this.waiting.length > 0;
  }
}
/** Settings made outside an animation block have no effect, as in UIKit. */
export function installAnimationGroups(host: AnimationHost) {
  const groups = new AnimationGroups(host);
  host.method(VIEW_CLASS, true, "beginAnimations:context:", (_, args) =>
    groups.begin(args(0), args(1)),
  );
  for (const [name, key] of [
    ["setAnimationDuration:", "duration"],
    ["setAnimationDelay:", "delay"],
  ] as const)
    host.method(VIEW_CLASS, true, name, (_, args) => {
      const value = doubleFromBits(args(0), args(1));
      const group = groups.current();
      if (group) group.timing[key] = Number.isFinite(value) ? Math.max(0, value) : 0;
    });
  host.method(VIEW_CLASS, true, "setAnimationCurve:", (_, args) => {
    const curve = CURVES[args(0)],
      group = groups.current();
    if (curve && group) group.timing.curve = curve;
  });
  host.method(VIEW_CLASS, true, "setAnimationDelegate:", async (_, args) => {
    const group = groups.current();
    if (!group) return;
    const old = group.delegate;
    group.delegate = host.retain(args(0));
    await host.release(old);
  });
  for (const [name, key] of [
    ["setAnimationWillStartSelector:", "willStart"],
    ["setAnimationDidStopSelector:", "didStop"],
  ] as const)
    host.method(VIEW_CLASS, true, name, (_, args) => {
      const group = groups.current();
      if (group) group[key] = args(0) ? host.selectorName(args(0)) : "";
    });
  // The views change at once; only the group's timing and callbacks follow the transition.
  host.method(VIEW_CLASS, true, "setAnimationTransition:forView:cache:", () => undefined);
  // Animations render as CSS transitions, which already start from the in-flight value YES asks for.
  host.method(VIEW_CLASS, true, "setAnimationBeginsFromCurrentState:", () => undefined);
  host.method(VIEW_CLASS, true, "setAnimationsEnabled:", (_, args) => {
    groups.enabled = Boolean(args(0));
  });
  host.method(VIEW_CLASS, true, "areAnimationsEnabled", () => Number(groups.enabled));
  host.method(VIEW_CLASS, true, "commitAnimations", () => groups.commit());
  return groups;
}
