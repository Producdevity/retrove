import type { Point } from "../uikit/touch/view-data";
import { HALF } from "./constants";
import type { MapHost } from "./host";
import type { Maps, MapState, Motion } from "./map-state";
import type { MapRect } from "./projection";
import { Viewport, type Insets } from "./viewport";

const TARGET_CLASS = "_MKMapFrameTarget";
const FRAME_SELECTOR = "_mapFrame:";
const RUN_LOOP_MODES = ["kCFRunLoopDefaultMode", "UITrackingRunLoopMode"];
const MILLISECONDS = 1000;
const ANIMATION_SECONDS = 0.35;
/** A map let go slides on, and its speed falls to 1/e in this time. */
const SLIDE_DECAY_SECONDS = 0.325;
const SLIDE_SECONDS = 1.5;
/** Screen points per second below which a map stops where it is let go. */
const SLIDE_MINIMUM_SPEED = 50;
const EASE_POWER = 3;
const EASE_FACTOR = 4;

const now = (): number => performance.now() / MILLISECONDS;
/** Eases in and out of a motion. */
const eased = (part: number): number =>
  part < HALF
    ? EASE_FACTOR * part ** EASE_POWER
    : 1 - EASE_FACTOR * (1 - Math.min(1, part)) ** EASE_POWER;

/** Changes what maps show, at once or over time, and tells their delegates. */
export class RegionControl {
  readonly #targets = new Map<number, MapState>();
  readonly #links = new Map<MapState, { readonly link: number; readonly target: number }>();
  constructor(
    private readonly host: MapHost,
    private readonly maps: Maps,
    /** Places everything on the map again. */
    private readonly moved: (state: MapState) => Promise<void>,
  ) {
    host.hostClass(TARGET_CLASS, "NSObject");
    host.method(TARGET_CLASS, false, FRAME_SELECTOR, async (target) => {
      const state = this.#targets.get(target);
      if (state) await this.#frame(state);
    });
  }

  async show(state: MapState, rect: MapRect, animated: boolean, insets?: Insets): Promise<void> {
    const { width, height } = state.viewport;
    const target = Viewport.fitting([width, height], rect, insets);
    await this.set(state, target, animated, insets ? undefined : rect);
  }
  /** Shows `target`, unless a gesture of the user's or the state of the map prevents it. */
  async set(state: MapState, target: Viewport, animated: boolean, wanted?: MapRect): Promise<void> {
    await this.stop(state);
    // Before the delegate hears of it, which may choose another region.
    state.wanted = wanted;
    if (state.viewport.same(target)) return;
    const from = state.viewport;
    const moves = animated && (await this.host.object(state.pointer, "window")) !== 0;
    await this.begin(state, animated);
    if (moves) {
      const at = (seconds: number) => from.toward(target, eased(seconds / ANIMATION_SECONDS));
      await this.#start(state, { start: now(), seconds: ANIMATION_SECONDS, at, animated });
      return;
    }
    await this.move(state, target);
    if (!state.gestures.size) await this.end(state, animated);
  }
  /** Shows a viewport between `begin` and `end`. */
  async move(state: MapState, viewport: Viewport): Promise<void> {
    state.viewport = viewport;
    await this.moved(state);
  }
  async begin(state: MapState, animated: boolean): Promise<void> {
    if (state.changing) return;
    state.changing = true;
    await this.maps.tell(state, "mapView:regionWillChangeAnimated:", [Number(animated)]);
  }
  async end(state: MapState, animated: boolean): Promise<void> {
    if (!state.changing) return;
    state.changing = false;
    await this.maps.tell(state, "mapView:regionDidChangeAnimated:", [Number(animated)]);
  }
  /** Lets the map slide on from the speed, in screen points a second, of the finger that left it. */
  async slide(state: MapState, [vx, vy]: Readonly<Point>): Promise<void> {
    if (Math.hypot(vx, vy) < SLIDE_MINIMUM_SPEED) {
      await this.end(state, false);
      return;
    }
    const from = state.viewport;
    const at = (seconds: number) => {
      const distance = SLIDE_DECAY_SECONDS * (1 - Math.exp(-seconds / SLIDE_DECAY_SECONDS));
      return from.panned([vx * distance, vy * distance]);
    };
    await this.#start(state, { start: now(), seconds: SLIDE_SECONDS, at, animated: true });
  }
  /** Ends a motion where it is. */
  async stop(state: MapState): Promise<void> {
    const { motion } = state;
    if (!motion) return;
    state.motion = undefined;
    await this.#unlink(state);
    if (!state.gestures.size) await this.end(state, motion.animated);
  }
  /** Drops a motion of a map that goes away. */
  async close(state: MapState): Promise<void> {
    state.motion = undefined;
    await this.#unlink(state);
  }

  async #frame(state: MapState): Promise<void> {
    const { motion } = state;
    if (!motion) return;
    const seconds = Math.min(motion.seconds, now() - motion.start);
    await this.move(state, motion.at(seconds));
    if (seconds >= motion.seconds && state.motion === motion) await this.stop(state);
  }
  async #start(state: MapState, motion: Motion): Promise<void> {
    const { host } = this;
    state.motion = motion;
    if (this.#links.has(state)) return;
    const target = host.alloc(host.classNamed(TARGET_CLASS));
    this.#targets.set(target, state);
    const link = await host.create("CADisplayLink", "displayLinkWithTarget:selector:", [
      target,
      host.selector(FRAME_SELECTOR),
    ]);
    this.#links.set(state, { link: host.retain(link), target });
    const loop = await host.create("NSRunLoop", "mainRunLoop");
    for (const mode of RUN_LOOP_MODES)
      await host.send(link, "addToRunLoop:forMode:", [loop, host.string(mode)]);
  }
  async #unlink(state: MapState): Promise<void> {
    const { host } = this,
      running = this.#links.get(state);
    if (!running) return;
    this.#links.delete(state);
    this.#targets.delete(running.target);
    await host.send(running.link, "invalidate");
    await host.release(running.link);
    await host.release(running.target);
  }
}
