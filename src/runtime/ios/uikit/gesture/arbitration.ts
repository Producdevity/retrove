import type { HostResult } from "../../objc/host";
import type { UiContext } from "../touch/context";
import { GestureState } from "./states";
import type { Recognizer } from "./recognizer";

const BOOL_MASK = 0xff;
const SIMULTANEOUS = "gestureRecognizer:shouldRecognizeSimultaneouslyWithGestureRecognizer:";
const REQUIRE_DELEGATE = "gestureRecognizer:shouldRequireFailureOfGestureRecognizer:";
const REQUIRED_DELEGATE = "gestureRecognizer:shouldBeRequiredToFailByGestureRecognizer:";
const REQUIRE = "shouldRequireFailureOfGestureRecognizer:";
const REQUIRED = "shouldBeRequiredToFailByGestureRecognizer:";

export const Verdict = { Go: 0, Fail: 1, Defer: 2 } as const;
export type Verdict = (typeof Verdict)[keyof typeof Verdict];

export const truthy = (value: HostResult): boolean =>
  typeof value === "number" && !!(value & BOOL_MASK);
export const isActive = (recognizer: Recognizer): boolean =>
  recognizer.state === GestureState.Began || recognizer.state === GestureState.Changed;

/**
 * Decides which of the recognizers on one touch may recognize: failure requirements from the app,
 * its delegates and subclasses, and the exclusion between recognizers that do not run together.
 */
export class Arbitration {
  constructor(
    private readonly ctx: UiContext,
    private readonly lookup: (self: number) => Recognizer | undefined,
  ) {}

  private async ask(target: number, selector: string, args: number[]): Promise<boolean> {
    return this.ctx.helpers.responds(target, selector)
      ? truthy(await this.ctx.send(target, selector, args))
      : false;
  }
  async simultaneous(a: number, b: number): Promise<boolean> {
    for (const [self, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const delegate = this.lookup(self)?.delegate;
      if (delegate && (await this.ask(delegate, SIMULTANEOUS, [self, other]))) return true;
    }
    return false;
  }
  /** The peers `self` must wait out. */
  async required(self: number, peers: readonly number[]): Promise<number[]> {
    const recognizer = this.lookup(self);
    if (!recognizer) return [];
    const result = new Set(recognizer.requires);
    for (const other of peers) {
      const peer = this.lookup(other);
      if (other === self || !peer || result.has(other)) continue;
      const wanted =
        (recognizer.delegate &&
          (await this.ask(recognizer.delegate, REQUIRE_DELEGATE, [self, other]))) ||
        (peer.delegate && (await this.ask(peer.delegate, REQUIRED_DELEGATE, [other, self]))) ||
        truthy(await this.ctx.send(self, REQUIRE, [other])) ||
        truthy(await this.ctx.send(other, REQUIRED, [self]));
      if (wanted) result.add(other);
    }
    return [...result];
  }
  async verdict(self: number, peers: readonly number[]): Promise<Verdict> {
    const recognizer = this.lookup(self);
    if (!recognizer) return Verdict.Fail;
    for (const other of await this.required(self, peers)) {
      const peer = this.lookup(other);
      if (!peer) continue;
      if (isActive(peer)) return Verdict.Fail;
      const taps = !recognizer.continuous && !recognizer.swipe && !peer.continuous && !peer.swipe;
      if (taps && peer.tap.taps > recognizer.tap.taps) return Verdict.Defer;
    }
    for (const other of peers) {
      const peer = this.lookup(other);
      if (other !== self && peer && isActive(peer) && !(await this.simultaneous(self, other)))
        return Verdict.Fail;
    }
    return Verdict.Go;
  }
  /** The peers that give up because `self` began. */
  async preempted(self: number, peers: readonly number[]): Promise<number[]> {
    const result: number[] = [];
    for (const other of peers) {
      const peer = this.lookup(other);
      if (other === self || !peer || peer.state !== GestureState.Possible) continue;
      if (await this.simultaneous(self, other)) continue;
      if (
        truthy(await this.ctx.send(self, "canPreventGestureRecognizer:", [other])) &&
        truthy(await this.ctx.send(other, "canBePreventedByGestureRecognizer:", [self]))
      )
        result.push(other);
    }
    return result;
  }
}
