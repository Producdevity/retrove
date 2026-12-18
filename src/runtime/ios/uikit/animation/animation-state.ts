import type { Schedule } from "./progress";
import { LINEAR } from "./timing-functions";

export const AnimationSymbols = {
  _kCAFillModeForwards: "forwards",
  _kCAFillModeBackwards: "backwards",
  _kCAFillModeBoth: "both",
  _kCAFillModeRemoved: "removed",
} as const;
const DEFAULT_DURATION = 0.25;
export const ObjectValue = [
  "fromValue",
  "toValue",
  "byValue",
  "delegate",
  "values",
  "keyTimes",
  "animations",
] as const;
export type ObjectValue = (typeof ObjectValue)[number];
export interface AnimationState extends Record<ObjectValue, number> {
  keyPath: string;
  schedule: Schedule;
  /** Seconds on the parent's clock, or 0 to start at once. */
  beginTime: number;
  removedOnCompletion: boolean;
  fillMode: string;
  /** Objects the app attached with setValue:forKey:. */
  readonly extra: Map<string, number>;
}
export const initial = (): AnimationState => ({
  keyPath: "",
  schedule: {
    duration: DEFAULT_DURATION,
    speed: 1,
    repeatCount: 0,
    autoreverses: false,
    curve: LINEAR,
  },
  beginTime: 0,
  removedOnCompletion: true,
  fillMode: AnimationSymbols._kCAFillModeRemoved,
  fromValue: 0,
  toValue: 0,
  byValue: 0,
  delegate: 0,
  values: 0,
  keyTimes: 0,
  animations: 0,
  extra: new Map(),
});
