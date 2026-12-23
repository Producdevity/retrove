import { floatFromBits } from "../../abi/scalars";
import type { FoundationHost } from "../../objc/host";
import {
  CONTENTS_KEY_PATH,
  modelValue,
  sameNumbers,
  storedValue,
  type Presented,
  type PresentedLayer,
  type Track,
} from "./presentation";
import { activeDuration, type Schedule } from "./progress";
import { presentPart, type TimelinePart } from "./timeline";
import { AnimationSymbols, initial, ObjectValue, type AnimationState } from "./animation-state";

const FILLS_FORWARD = new Set<string>([
  AnimationSymbols._kCAFillModeForwards,
  AnimationSymbols._kCAFillModeBoth,
]);
const FILLS_BACKWARD = new Set<string>([
  AnimationSymbols._kCAFillModeBackwards,
  AnimationSymbols._kCAFillModeBoth,
]);
const MILLISECONDS_PER_SECOND = 1000;
interface Running {
  readonly layer: number;
  /** A finite animation keeps its layer until it ends; the layer owns the others. */
  keepsLayer: boolean;
  readonly key: string;
  readonly animation: number;
  readonly start: number;
  readonly timeline: TimelinePart;
  done: boolean;
  /** Tells the transaction the animation was added in that it is over. */
  readonly settle: (() => Promise<void>) | undefined;
}
export interface AnimationHost extends Pick<
  FoundationHost,
  | "hostClass"
  | "method"
  | "alloc"
  | "destroy"
  | "retain"
  | "release"
  | "autorelease"
  | "text"
  | "string"
> {
  send(receiver: number, selector: string, args?: number[]): Promise<number>;
  responds(receiver: number, selector: string): boolean;
  /** The state that places and fades a layer: its view's, when it backs one. */
  layer(pointer: number): PresentedLayer;
  /** The state that holds the layer's picture. */
  picture(pointer: number): PresentedLayer & { needsDisplay?: boolean };
  isPicture(pointer: number): boolean;
  items(array: number): readonly number[];
  now(): number;
}

/** The animations added to layers: what they show each frame and when they end. */
export class LayerAnimations {
  readonly #states = new Map<number, AnimationState>();
  readonly #running: Running[] = [];
  /** Animations whose delegates are still to hear of their end, and whether they stay shown. */
  readonly #ended: { readonly item: Running; readonly stays: boolean }[] = [];
  #shown = new Map<PresentedLayer, Presented>();
  /** Runs when an animation object is destroyed, to let go of what other modules attached. */
  readonly onDestroy: ((pointer: number) => Promise<void>)[] = [];
  /** Enrols a new animation in the current CATransaction. */
  track: (() => () => Promise<void>) | undefined;
  constructor(readonly host: AnimationHost) {}

  state(pointer: number): AnimationState {
    let state = this.#states.get(pointer);
    if (!state) this.#states.set(pointer, (state = initial()));
    return state;
  }
  time(pointer: number, change: Partial<Schedule>): void {
    const state = this.state(pointer);
    state.schedule = { ...state.schedule, ...change };
  }
  async setObject(pointer: number, key: ObjectValue, value: number): Promise<void> {
    const state = this.state(pointer),
      old = state[key];
    state[key] = this.host.retain(value);
    await this.host.release(old);
  }
  async attach(pointer: number, key: string, value: number): Promise<void> {
    const { extra } = this.state(pointer),
      old = extra.get(key);
    if (value) extra.set(key, this.host.retain(value));
    else extra.delete(key);
    if (old) await this.host.release(old);
  }
  async destroy(pointer: number): Promise<void> {
    const state = this.#states.get(pointer);
    this.#states.delete(pointer);
    for (const cleanup of this.onDestroy) await cleanup(pointer);
    if (state) {
      for (const key of ObjectValue) await this.host.release(state[key]);
      for (const value of state.extra.values()) await this.host.release(value);
    }
    this.host.destroy(pointer);
  }

  async add(layer: number, animation: number, key: string): Promise<void> {
    if (key) await this.remove(layer, key);
    const { host } = this,
      state = this.state(animation);
    const timeline = await this.#part(layer, animation, true);
    const keepsLayer = Number.isFinite(activeDuration(state.schedule));
    if (keepsLayer) host.retain(layer);
    this.#running.push({
      layer,
      keepsLayer,
      key,
      animation: host.retain(animation),
      start: state.beginTime ? state.beginTime * MILLISECONDS_PER_SECOND : host.now(),
      timeline,
      done: false,
      settle: this.track?.(),
    });
    this.#present();
    if (state.delegate && host.responds(state.delegate, "animationDidStart:"))
      await host.send(state.delegate, "animationDidStart:", [animation]);
  }
  async #number(pointer: number): Promise<number> {
    return floatFromBits(await this.host.send(pointer, "floatValue"));
  }
  async #numbers(array: number): Promise<number[]> {
    const values: number[] = [];
    for (const item of array ? this.host.items(array) : []) values.push(await this.#number(item));
    return values;
  }
  async #part(layer: number, animation: number, outermost = false): Promise<TimelinePart> {
    const state = this.state(animation),
      parts: TimelinePart[] = [];
    for (const child of state.animations ? this.host.items(state.animations) : [])
      parts.push(await this.#part(layer, child));
    return {
      schedule: state.schedule,
      begin: outermost ? 0 : state.beginTime,
      showsBefore: FILLS_BACKWARD.has(state.fillMode),
      // An outermost animation that must not outlast its duration is dropped when it ends.
      showsAfter: outermost || FILLS_FORWARD.has(state.fillMode),
      track: await this.#track(layer, state),
      parts,
    };
  }
  async #track(layer: number, state: AnimationState): Promise<Track | undefined> {
    const { host } = this,
      { keyPath, fromValue, toValue, byValue } = state;
    const times = await this.#numbers(state.keyTimes);
    if (keyPath === CONTENTS_KEY_PATH) {
      const frames = (state.values ? host.items(state.values) : [fromValue, toValue]).filter(
        (picture) => picture && host.isPicture(picture),
      );
      return frames.length ? { keyPath, frames, times } : undefined;
    }
    const own = modelValue(host.layer(layer), keyPath);
    const current = own ?? storedValue(host.picture(layer), keyPath);
    if (current === undefined) return undefined;
    const stored = own === undefined ? { stored: true } : {};
    if (state.values) {
      const frames = await this.#numbers(state.values);
      return frames.length ? { keyPath, frames, times, ...stored } : undefined;
    }
    const by = byValue ? await this.#number(byValue) : undefined;
    const to = toValue ? await this.#number(toValue) : undefined;
    const from = fromValue
      ? await this.#number(fromValue)
      : to !== undefined && by !== undefined
        ? to - by
        : current;
    const end = to ?? (by === undefined ? current : from + by);
    return { keyPath, frames: [from, end], times: [], ...stored };
  }

  #present(): void {
    const { host } = this,
      now = host.now(),
      shown = new Map<PresentedLayer, Presented>();
    for (const item of this.#running) {
      const target = { layer: host.layer(item.layer), picture: host.picture(item.layer) };
      const elapsed = (now - item.start) / MILLISECONDS_PER_SECOND;
      presentPart(item.timeline, elapsed, target, shown);
    }
    for (const layer of new Set([...this.#shown.keys(), ...shown.keys()])) {
      const values = shown.get(layer);
      if (layer.presented?.contents !== values?.contents || !sameNumbers(layer.presented, values))
        Object.assign(layer, { needsDisplay: true });
      if (values) layer.presented = values;
      else delete layer.presented;
    }
    this.#shown = shown;
  }

  /** Stops a layer's animations, or only the one added for `key`. */
  async remove(layer: number, key?: string): Promise<void> {
    const removed = this.#running.filter(
      (item) => item.layer === layer && (key === undefined || item.key === key),
    );
    for (const item of removed) this.#drop(item);
    if (removed.length) this.#present();
    for (const item of removed) {
      try {
        if (!item.done) await this.#stopped(item, false);
      } finally {
        await this.#release(item);
      }
    }
  }
  /** Lets go of a layer that is being deallocated. */
  async forget(layer: number): Promise<void> {
    const removed = this.#running.filter((item) => item.layer === layer);
    for (const item of removed) this.#drop(item);
    if (removed.length) this.#present();
    for (const item of removed) {
      await this.host.release(item.animation);
      await item.settle?.();
    }
  }
  /** The keys the animations on a layer were added under. */
  keys(layer: number): string[] {
    return this.#running.filter((item) => item.layer === layer && item.key).map((item) => item.key);
  }
  find(layer: number, key: string): number {
    return this.#running.find((item) => item.layer === layer && item.key === key)?.animation ?? 0;
  }
  pump(): Promise<void> | undefined {
    if (this.#running.length) return this.#advance();
    return this.#ended.length ? this.#settle() : undefined;
  }
  async #advance(): Promise<void> {
    const now = this.host.now();
    const ended = this.#running.filter(
      (item) =>
        !item.done &&
        now >= item.start + activeDuration(item.timeline.schedule) * MILLISECONDS_PER_SECOND,
    );
    const stays = new Set<Running>();
    for (const item of ended) {
      const state = this.state(item.animation);
      item.done = true;
      if (!state.removedOnCompletion && FILLS_FORWARD.has(state.fillMode)) stays.add(item);
      else this.#drop(item);
    }
    this.#ended.push(...ended.map((item) => ({ item, stays: stays.has(item) })));
    this.#present();
    await this.#settle();
  }
  /** Tells the delegates of ended animations; one that runs the main loop has the rest told there. */
  async #settle(): Promise<void> {
    for (let next = this.#ended.shift(); next; next = this.#ended.shift()) {
      const { item, stays } = next;
      try {
        await this.#stopped(item, true);
      } finally {
        if (stays) await this.#releaseLayer(item);
        else await this.#release(item);
      }
    }
  }
  pending(): boolean {
    return this.#running.some((item) => !item.done);
  }

  #drop(item: Running): void {
    const index = this.#running.indexOf(item);
    if (index >= 0) this.#running.splice(index, 1);
  }
  async #stopped({ animation, settle }: Running, finished: boolean): Promise<void> {
    const { delegate } = this.state(animation);
    try {
      if (delegate && this.host.responds(delegate, "animationDidStop:finished:"))
        await this.host.send(delegate, "animationDidStop:finished:", [animation, Number(finished)]);
    } finally {
      await settle?.();
    }
  }
  async #release(item: Running): Promise<void> {
    await this.host.release(item.animation);
    await this.#releaseLayer(item);
  }
  async #releaseLayer(item: Running): Promise<void> {
    if (!item.keepsLayer) return;
    item.keepsLayer = false;
    await this.host.release(item.layer);
  }
}
