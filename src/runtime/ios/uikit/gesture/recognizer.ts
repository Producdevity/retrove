import type { ContinuousTracker } from "./continuous";
import { GestureState } from "./states";
import type { SwipeTracker } from "./swipe-tracker";
import { TapTracker } from "./tap-tracker";
import type { GestureTracker } from "./tracker";

export interface GestureAction {
  readonly target: number;
  readonly selector: number;
}
export interface Recognizer {
  actions: GestureAction[];
  view: number;
  delegate: number;
  state: number;
  enabled: boolean;
  cancelsTouchesInView: boolean;
  delaysTouchesBegan: boolean;
  delaysTouchesEnded: boolean;
  readonly tap: TapTracker;
  /** Recognizers that must fail before this one may recognize. */
  readonly requires: Set<number>;
  /** Set for a swipe recognizer, which tracks this instead of taps. */
  swipe?: SwipeTracker;
  /** Set for a pan, pinch, rotation or long press recognizer. */
  continuous?: ContinuousTracker;
  /** UIRectEdge mask of a screen edge pan recognizer. */
  edges?: number;
}

export const tracker = ({ tap, swipe }: Recognizer): GestureTracker => swipe ?? tap;
export function createRecognizer(): Recognizer {
  return {
    actions: [],
    view: 0,
    delegate: 0,
    state: GestureState.Possible,
    enabled: true,
    cancelsTouchesInView: true,
    delaysTouchesBegan: false,
    delaysTouchesEnded: true,
    tap: new TapTracker(),
    requires: new Set(),
  };
}
