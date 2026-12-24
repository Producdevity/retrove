import { doubleFromBits } from "../abi/scalars";
import { BlockField } from "../threads/block-runtime";
import type { RunLoopHost } from "./run-loop-host";

const MS_PER_SECOND = 1000;
const COMPLETION_FINISHED = 1;
const Animate = { DurationLow: 0, DurationHigh: 1, DelayLow: 2, DelayHigh: 3 } as const;
const WithDelay = { Options: 4, Changes: 5, Completion: 6 } as const;
const Plain = { Changes: 2, Completion: 3 } as const;
const Short = { Changes: 2 } as const;
const UIVIEW = "UIView";
/** UIViewAnimationOptions: the curve is in bits 16-17, ShowHideTransitionViews is bit 8. */
const CURVE_MASK = 0x30000;
const EASE_OUT = 0x20000;
const SHOW_HIDE_TRANSITION = 0x100;
const Spring = { Options: 6, Changes: 7, Completion: 8 } as const;
const Transition = {
  DurationLow: 2,
  DurationHigh: 3,
  Options: 4,
  Changes: 5,
  Completion: 6,
} as const;
const Swap = {
  From: 0,
  To: 1,
  DurationLow: 2,
  DurationHigh: 3,
  Options: 4,
  Completion: 5,
} as const;
const Keyframe = { Changes: 4 } as const;
const Block = { First: 0 } as const;

interface PendingCompletion {
  readonly block: number;
  readonly at: number;
}

export class ViewAnimations {
  private readonly completions: PendingCompletion[] = [];
  constructor(private readonly host: RunLoopHost) {
    const duration = (a: (index: number) => number): number =>
      doubleFromBits(a(Animate.DurationLow), a(Animate.DurationHigh));
    host.method(UIVIEW, true, "animateWithDuration:delay:options:animations:completion:", (_, a) =>
      this.animate(
        duration(a),
        doubleFromBits(a(Animate.DelayLow), a(Animate.DelayHigh)),
        a(WithDelay.Options),
        a(WithDelay.Changes),
        a(WithDelay.Completion),
      ),
    );
    host.method(UIVIEW, true, "animateWithDuration:animations:completion:", (_, a) =>
      this.animate(duration(a), 0, 0, a(Plain.Changes), a(Plain.Completion)),
    );
    host.method(UIVIEW, true, "animateWithDuration:animations:", (_, a) =>
      this.animate(duration(a), 0, 0, a(Short.Changes), 0),
    );
    this.installSprings();
    this.installTransitions();
  }

  // A spring has no CSS equivalent here, so it settles with an ease-out of the same duration.
  private installSprings(): void {
    const { host } = this;
    host.method(
      UIVIEW,
      true,
      "animateWithDuration:delay:usingSpringWithDamping:initialSpringVelocity:options:animations:completion:",
      (_, a) =>
        this.animate(
          doubleFromBits(a(Animate.DurationLow), a(Animate.DurationHigh)),
          doubleFromBits(a(Animate.DelayLow), a(Animate.DelayHigh)),
          (a(Spring.Options) & ~CURVE_MASK) | EASE_OUT,
          a(Spring.Changes),
          a(Spring.Completion),
        ),
    );
  }

  // Transitions between views apply their end state at once, as the other animations do.
  private installTransitions(): void {
    const { host } = this;
    const seconds = (a: (index: number) => number, low: number, high: number): number =>
      doubleFromBits(a(low), a(high));
    host.method(
      UIVIEW,
      true,
      "transitionWithView:duration:options:animations:completion:",
      (_, a) =>
        this.animate(
          seconds(a, Transition.DurationLow, Transition.DurationHigh),
          0,
          a(Transition.Options),
          a(Transition.Changes),
          a(Transition.Completion),
        ),
    );
    host.method(
      UIVIEW,
      true,
      "transitionFromView:toView:duration:options:completion:",
      async (_, a) => {
        const from = a(Swap.From);
        const to = a(Swap.To);
        if (a(Swap.Options) & SHOW_HIDE_TRANSITION) {
          await host.send(from, "setHidden:", [1]);
          await host.send(to, "setHidden:", [0]);
        } else {
          const parent = await host.send(from, "superview");
          if (typeof parent === "number" && parent)
            await host.send(parent, "insertSubview:aboveSubview:", [to, from]);
          await host.send(from, "removeFromSuperview");
        }
        await this.animate(
          seconds(a, Swap.DurationLow, Swap.DurationHigh),
          0,
          a(Swap.Options),
          0,
          a(Swap.Completion),
        );
      },
    );
    host.method(
      UIVIEW,
      true,
      "animateKeyframesWithDuration:delay:options:animations:completion:",
      (_, a) =>
        this.animate(
          doubleFromBits(a(Animate.DurationLow), a(Animate.DurationHigh)),
          doubleFromBits(a(Animate.DelayLow), a(Animate.DelayHigh)),
          a(WithDelay.Options),
          a(WithDelay.Changes),
          a(WithDelay.Completion),
        ),
    );
    host.method(
      UIVIEW,
      true,
      "addKeyframeWithRelativeStartTime:relativeDuration:animations:",
      (_, a) =>
        host.callGuest(host.read(a(Keyframe.Changes) + BlockField.Invoke), [a(Keyframe.Changes)]),
    );
    host.method(UIVIEW, true, "performWithoutAnimation:", async (_, a) => {
      await host.withAnimation(0, 0, 0, () =>
        host.callGuest(host.read(a(Block.First) + BlockField.Invoke), [a(Block.First)]),
      );
    });
  }

  get pending(): number {
    return this.completions.length;
  }

  // UIView immediately applies model changes. The completion block runs on
  // the main run loop after both the requested delay and the duration.
  private async animate(
    seconds: number,
    delay: number,
    options: number,
    changes: number,
    completion: number,
  ): Promise<void> {
    const { host } = this;
    const service = host.getDispatch();
    const saved = completion ? await service.copy(completion) : 0;
    try {
      if (changes)
        await host.withAnimation(seconds, delay, options, () =>
          host.callGuest(host.read(changes + BlockField.Invoke), [changes]),
        );
      if (saved)
        this.completions.push({
          block: saved,
          at: performance.now() + Math.max(0, seconds + delay) * MS_PER_SECOND,
        });
    } catch (error) {
      if (saved) await service.release(saved);
      throw error;
    }
  }

  pumpDue(now: number): Promise<void> | undefined {
    if (!this.completions.length) return undefined;
    for (const { at } of this.completions) if (at <= now) return this.completeAll(now);
    return undefined;
  }
  private async completeAll(now: number): Promise<void> {
    const { host } = this;
    for (const completion of this.completions.slice()) {
      const index = this.completions.indexOf(completion);
      // A completion that runs the loop makes the ones after it there.
      if (completion.at > now || index < 0) continue;
      this.completions.splice(index, 1);
      try {
        await host.callGuest(host.read(completion.block + BlockField.Invoke), [
          completion.block,
          COMPLETION_FINISHED,
        ]);
      } finally {
        await host.getDispatch().release(completion.block);
      }
    }
  }
}
