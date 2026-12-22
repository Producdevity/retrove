import type { NodeState } from "../nodes/node-state";
import type { ViewSurface } from "../render/surface";
import type { Transition } from "./transitions";

/** Two scenes changing places; the incoming one is already the view's scene. */
export interface RunningTransition {
  readonly transition: Transition;
  readonly outgoing: NodeState;
  elapsed: number;
}

/** What an SKView keeps beside its UIView data. */
export class ViewState {
  /** The presented scene, which the view retains. */
  scene: NodeState | undefined;
  running: RunningTransition | undefined;
  paused = false;
  /** Something changed while no frames run, so the next one must draw. */
  stale = true;
  frameInterval = 1;
  ignoresSiblingOrder = false;
  asynchronous = true;
  noDepthStencil = false;
  showsFps = false;
  showsNodes = false;
  showsDraws = false;
  /** The CADisplayLink and its target, or nil. */
  link = 0;
  target = 0;
  /** When the last frame ran, in seconds; undefined after a pause, which takes no scene time. */
  last: number | undefined;
  /** A frame is waiting for the app or for textures. */
  busy = false;
  surface: ViewSurface | undefined;
  constructor(readonly pointer: number) {}
}
