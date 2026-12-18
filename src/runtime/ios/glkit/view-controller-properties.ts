import { doubleBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { BOOL_MASK, GlkClass } from "./constants";
import type { GlkHost } from "./host";
import { framesPerSecond, type ControllerState } from "./view-controller-state";

export interface ControllerAccess {
  readonly stateOf: (self: number) => ControllerState;
  readonly setPaused: (self: number, state: ControllerState, paused: boolean) => Promise<void>;
  readonly retime: (state: ControllerState) => Promise<void>;
}
type Timing = "sinceFirstResume" | "sinceLastResume" | "sinceLastUpdate" | "sinceLastDraw";
const TIMINGS: readonly (readonly [string, Timing])[] = [
  ["timeSinceFirstResume", "sinceFirstResume"],
  ["timeSinceLastResume", "sinceLastResume"],
  ["timeSinceLastUpdate", "sinceLastUpdate"],
  ["timeSinceLastDraw", "sinceLastDraw"],
];
type Flag = "pauseOnWillResignActive" | "resumeOnDidBecomeActive";
const FLAGS: readonly (readonly [string, string, Flag])[] = [
  ["pauseOnWillResignActive", "setPauseOnWillResignActive:", "pauseOnWillResignActive"],
  ["resumeOnDidBecomeActive", "setResumeOnDidBecomeActive:", "resumeOnDidBecomeActive"],
];

/** The GLKViewController properties that are plain state. */
export function installControllerProperties(host: GlkHost, access: ControllerAccess): void {
  const CLASS = GlkClass.ViewController;
  const { stateOf } = access;
  host.method(CLASS, false, "delegate", (self) => stateOf(self).delegate);
  host.method(CLASS, false, "setDelegate:", (self, args) => {
    stateOf(self).delegate = args(Argument.First);
  });
  host.method(
    CLASS,
    false,
    "preferredFramesPerSecond",
    (self) => stateOf(self).preferredFramesPerSecond,
  );
  host.method(CLASS, false, "setPreferredFramesPerSecond:", async (self, args) => {
    const state = stateOf(self);
    state.preferredFramesPerSecond = args(Argument.First) | 0;
    await access.retime(state);
  });
  host.method(CLASS, false, "framesPerSecond", (self) =>
    framesPerSecond(stateOf(self).preferredFramesPerSecond),
  );
  host.method(CLASS, false, "isPaused", (self) => Number(stateOf(self).paused));
  host.method(CLASS, false, "setPaused:", async (self, args) => {
    const state = stateOf(self);
    state.pausedByApplication = false;
    await access.setPaused(self, state, Boolean(args(Argument.First) & BOOL_MASK));
  });
  host.method(CLASS, false, "framesDisplayed", (self) => stateOf(self).framesDisplayed);
  for (const [getter, key] of TIMINGS)
    host.method(CLASS, false, getter, (self) => doubleBits(stateOf(self)[key]));
  for (const [getter, setter, key] of FLAGS) {
    host.method(CLASS, false, getter, (self) => Number(stateOf(self)[key]));
    host.method(CLASS, false, setter, (self, args) => {
      stateOf(self)[key] = Boolean(args(Argument.First) & BOOL_MASK);
    });
  }
}
