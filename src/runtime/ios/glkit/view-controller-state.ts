import { DEFAULT_FRAMES_PER_SECOND, SCREEN_REFRESH_HERTZ } from "./constants";

export interface ControllerState {
  delegate: number;
  preferredFramesPerSecond: number;
  pauseOnWillResignActive: boolean;
  resumeOnDidBecomeActive: boolean;
  paused: boolean;
  /** Paused by the application leaving the foreground, so becoming active resumes it. */
  pausedByApplication: boolean;
  appeared: boolean;
  link: number;
  target: number;
  observing: boolean;
  framesDisplayed: number;
  firstResume: number | undefined;
  lastResume: number;
  lastUpdate: number;
  lastDraw: number;
  sinceFirstResume: number;
  sinceLastResume: number;
  sinceLastUpdate: number;
  sinceLastDraw: number;
}
export function newState(): ControllerState {
  return {
    delegate: 0,
    preferredFramesPerSecond: DEFAULT_FRAMES_PER_SECOND,
    pauseOnWillResignActive: true,
    resumeOnDidBecomeActive: true,
    paused: false,
    pausedByApplication: false,
    appeared: false,
    link: 0,
    target: 0,
    observing: false,
    framesDisplayed: 0,
    firstResume: undefined,
    lastResume: 0,
    lastUpdate: 0,
    lastDraw: 0,
    sinceFirstResume: 0,
    sinceLastResume: 0,
    sinceLastUpdate: 0,
    sinceLastDraw: 0,
  };
}
const MILLISECONDS_PER_SECOND = 1000;
export const now = (): number => performance.now() / MILLISECONDS_PER_SECOND;
/** The display link frame interval whose rate is closest to the preferred one, without exceeding 60 Hz. */
export function frameInterval(preferred: number): number {
  const wanted = preferred > 0 ? preferred : DEFAULT_FRAMES_PER_SECOND;
  return Math.min(SCREEN_REFRESH_HERTZ, Math.max(1, Math.round(SCREEN_REFRESH_HERTZ / wanted)));
}

export const framesPerSecond = (preferred: number): number =>
  Math.round(SCREEN_REFRESH_HERTZ / frameInterval(preferred));
