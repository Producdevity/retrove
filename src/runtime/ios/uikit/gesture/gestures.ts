import type { TouchRecord, UiContext } from "../touch/context";
import type { PointLike } from "../touch/view-data";
import { PointerPhase, type PointerSample } from "../touch/pointer-queue";
import { Arbitration, truthy, Verdict } from "./arbitration";
import type { ContinuousTracker } from "./continuous";
import { createRecognizer, tracker, type Recognizer } from "./recognizer";
import { GestureState } from "./states";
import { MAX_INTERVAL_SECONDS } from "./tap-tracker";
import type { GestureTracker } from "./tracker";

const SHOULD_BEGIN = "gestureRecognizerShouldBegin:";
const SHOULD_RECEIVE = "gestureRecognizer:shouldReceiveTouch:";
/** Only UIControl implements it. */
const CONTROL_SELECTOR = "allControlEvents";

function completes(gesture: GestureTracker, { type, id, point, time }: PointerSample): boolean {
  switch (type) {
    case PointerPhase.Down:
      return gesture.begin(id, point, time);
    case PointerPhase.Move:
      return gesture.move(id, point, time);
    case PointerPhase.Up:
      return gesture.end(id, point, time);
    default:
      gesture.cancel(id);
      return false;
  }
}

/** Gesture recognizers by object, and the views they are attached to. */
export class Gestures {
  private readonly recognizers = new Map<number, Recognizer>();
  private readonly views = new Map<number, number[]>();
  /** Taps that wait for the recognizers they require to fail, by the time they may fire. */
  private readonly waiting = new Map<number, number>();
  readonly arbitration: Arbitration;
  constructor(private readonly ctx: UiContext) {
    this.arbitration = new Arbitration(ctx, (self) => this.recognizers.get(self));
  }

  get(self: number): Recognizer {
    let recognizer = this.recognizers.get(self);
    if (!recognizer) {
      recognizer = createRecognizer();
      this.recognizers.set(self, recognizer);
    }
    return recognizer;
  }
  has(self: number): boolean {
    return this.recognizers.has(self);
  }
  remove(self: number): void {
    this.recognizers.delete(self);
    this.waiting.delete(self);
    for (const recognizer of this.recognizers.values()) recognizer.requires.delete(self);
  }
  attached(view: number): readonly number[] {
    return this.views.get(view) ?? [];
  }
  async attach(view: number, self: number): Promise<void> {
    const recognizer = this.get(self);
    if (recognizer.view === view) return;
    this.ctx.retain(self);
    if (recognizer.view) await this.detach(recognizer.view, self);
    recognizer.view = view;
    this.views.set(view, [...this.attached(view), self]);
  }
  async detach(view: number, self: number): Promise<void> {
    const attached = this.attached(view);
    if (!attached.includes(self)) return;
    this.views.set(
      view,
      attached.filter((other) => other !== self),
    );
    const recognizer = this.get(self);
    recognizer.view = 0;
    this.waiting.delete(self);
    this.reset(recognizer);
    await this.ctx.releaseFromHost(self);
  }
  async removeView(view: number): Promise<void> {
    for (const self of this.attached(view)) await this.detach(view, self);
    this.views.delete(view);
  }
  fingers(self: number): readonly PointLike[] {
    const recognizer = this.get(self);
    return recognizer.continuous?.points ?? tracker(recognizer).fingers;
  }
  private reset(recognizer: Recognizer): void {
    if (recognizer.continuous) {
      recognizer.continuous.reset();
      recognizer.continuous.settle();
    } else tracker(recognizer).reset();
    recognizer.state = GestureState.Possible;
  }

  /** The recognizers on the touched view and its ancestors that accept the touch, deepest first. */
  async receivers(touch: TouchRecord): Promise<number[]> {
    const { kit, helpers } = this.ctx;
    const accepted: number[] = [];
    let insideControl = false;
    for (let view = touch.target; view; view = kit.data(view).parent) {
      for (const self of this.attached(view)) {
        const { enabled, delegate, tap, swipe, continuous } = this.get(self);
        // A control's own action wins over a single tap on one of its ancestors.
        const yields = !swipe && !continuous && tap.taps === 1 && tap.touches === 1;
        if (!enabled || (insideControl && yields)) continue;
        if (await this.allows(delegate, SHOULD_RECEIVE, [self, touch.ptr])) accepted.push(self);
      }
      insideControl ||= helpers.responds(view, CONTROL_SELECTOR);
    }
    return accepted;
  }
  /** Feeds a touch to its recognizers; true when one recognized it and cancels it in its view. */
  async handle(touch: TouchRecord, sample: PointerSample): Promise<boolean> {
    let claimed = false;
    const recognized: number[] = [];
    for (const self of touch.recognizers) {
      const recognizer = this.recognizers.get(self);
      if (!recognizer?.view) continue;
      if (recognizer.continuous) {
        const idle = touch.pan || !recognizer.enabled;
        const states = idle ? recognizer.continuous.reset() : recognizer.continuous.feed(sample);
        claimed =
          (await this.report(self, recognizer.continuous, states, touch.recognizers)) || claimed;
        continue;
      }
      const gesture = tracker(recognizer);
      if (touch.pan || !recognizer.enabled) gesture.reset();
      if (completes(gesture, sample)) recognized.push(self);
    }
    recognized.sort((a, b) => this.get(b).tap.taps - this.get(a).tap.taps);
    for (const self of recognized) {
      if (!(await this.shouldBegin(self))) continue;
      const verdict = await this.arbitration.verdict(self, touch.recognizers);
      if (verdict === Verdict.Fail) continue;
      if (verdict === Verdict.Defer) {
        this.waiting.set(self, sample.time + MAX_INTERVAL_SECONDS);
        return claimed;
      }
      return (await this.fire(self)) || claimed;
    }
    return claimed;
  }
  /** Whether the clock matters to a recognizer. */
  ticks(): boolean {
    if (this.waiting.size) return true;
    if (!this.recognizers.size) return false;
    for (const { continuous, view, enabled } of this.recognizers.values())
      if (continuous && view && enabled) return true;
    return false;
  }
  /** Advances the clock: long presses begin and waiting taps fire. Returns the recognizers that began. */
  async tick(now: number): Promise<number[]> {
    const began: number[] = [];
    for (const [self, recognizer] of this.recognizers) {
      const gesture = recognizer.continuous;
      if (!gesture || !recognizer.view || !recognizer.enabled) continue;
      const states = gesture.tick(now);
      const peers = this.attached(recognizer.view);
      if ((await this.report(self, gesture, states, peers)) && states.length) began.push(self);
    }
    for (const [self, due] of [...this.waiting]) {
      if (now < due) continue;
      this.waiting.delete(self);
      if (this.recognizers.get(self)?.view) await this.fire(self);
    }
    return began;
  }

  private async report(
    self: number,
    gesture: ContinuousTracker,
    states: readonly number[],
    peers: readonly number[],
  ): Promise<boolean> {
    const recognizer = this.get(self);
    let claimed = false;
    for (const state of states) {
      if (state === GestureState.Began && !(await this.mayBegin(self, peers))) {
        gesture.reset();
        break;
      }
      if (state === GestureState.Failed) break;
      if (state === GestureState.Began) await this.preempt(self, peers);
      await this.notify(self, state);
      if (state === GestureState.Began || state === GestureState.Changed)
        claimed ||= recognizer.cancelsTouchesInView;
      if (state >= GestureState.Ended) break;
    }
    if (gesture.state >= GestureState.Ended) {
      gesture.settle();
      recognizer.state = GestureState.Possible;
    }
    return claimed;
  }
  private async mayBegin(self: number, peers: readonly number[]): Promise<boolean> {
    return (
      (await this.shouldBegin(self)) && (await this.arbitration.verdict(self, peers)) === Verdict.Go
    );
  }
  /** The recognizer's view and its delegate can both hold it back. */
  private async shouldBegin(self: number): Promise<boolean> {
    const { view, delegate } = this.get(self);
    return (
      (await this.allows(view, SHOULD_BEGIN, [self])) &&
      (await this.allows(delegate, SHOULD_BEGIN, [self]))
    );
  }
  private async preempt(self: number, peers: readonly number[]): Promise<void> {
    for (const other of await this.arbitration.preempted(self, peers)) {
      const recognizer = this.get(other);
      if (recognizer.view) this.reset(recognizer);
    }
  }
  private async allows(delegate: number, selector: string, args: number[]): Promise<boolean> {
    if (!this.ctx.helpers.responds(delegate, selector)) return true;
    return truthy(await this.ctx.send(delegate, selector, args));
  }
  private async notify(self: number, state: number): Promise<void> {
    const { retain, releaseFromHost, selectorName, send } = this.ctx;
    const recognizer = this.get(self);
    retain(self);
    recognizer.state = state;
    try {
      for (const { target, selector } of [...recognizer.actions]) {
        const name = selectorName(selector);
        await send(target, name, name.includes(":") ? [self] : []);
      }
    } finally {
      await releaseFromHost(self);
    }
  }
  private async fire(self: number): Promise<boolean> {
    const recognizer = this.get(self);
    const { cancelsTouchesInView } = recognizer;
    for (const [other, peer] of this.recognizers) {
      if (peer.requires.has(self)) this.waiting.delete(other);
    }
    try {
      await this.notify(self, GestureState.Ended);
    } finally {
      recognizer.state = GestureState.Possible;
    }
    return cancelsTouchesInView;
  }
}
