import { floatFromBits } from "../../abi/scalars";
import type { FoundationHost } from "../../objc/host";
import {
  CONTENTS_KEY_PATH,
  modelValue,
  present,
  type Presented,
  type PresentedLayer,
  type Track,
} from "./presentation";
import { activeDuration, progressAt, type Schedule } from "./progress";
import { LINEAR } from "./timing-functions";

export const AnimationSymbols = {
  _kCAFillModeForwards: "forwards",
  _kCAFillModeBackwards: "backwards",
  _kCAFillModeBoth: "both",
  _kCAFillModeRemoved: "removed",
} as const;
const FILLS_FORWARD = new Set<string>([
  AnimationSymbols._kCAFillModeForwards,
  AnimationSymbols._kCAFillModeBoth,
]);
const DEFAULT_DURATION = 0.25;
const MILLISECONDS_PER_SECOND = 1000;
export const ObjectValue = [
  "fromValue",
  "toValue",
  "byValue",
  "delegate",
  "values",
  "keyTimes",
] as const;
export type ObjectValue = (typeof ObjectValue)[number];
export interface AnimationState extends Record<ObjectValue, number> {
  keyPath: string;
  schedule: Schedule;
  removedOnCompletion: boolean;
  fillMode: string;
  /** Objects the app attached with setValue:forKey:. */
  readonly extra: Map<string, number>;
}
interface Running {
  readonly layer: number;
  /** A finite animation keeps its layer until it ends; the layer owns the others. */
  keepsLayer: boolean;
  readonly key: string;
  readonly animation: number;
  readonly start: number;
  readonly schedule: Schedule;
  readonly track: Track | undefined;
  done: boolean;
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

const initial = (): AnimationState => ({
  keyPath: "",
  schedule: {
    duration: DEFAULT_DURATION,
    speed: 1,
    repeatCount: 0,
    autoreverses: false,
    curve: LINEAR,
  },
  removedOnCompletion: true,
  fillMode: AnimationSymbols._kCAFillModeRemoved,
  fromValue: 0,
  toValue: 0,
  byValue: 0,
  delegate: 0,
  values: 0,
  keyTimes: 0,
  extra: new Map(),
});

/** The animations added to layers: what they show each frame and when they end. */
export class LayerAnimations {
  readonly #states = new Map<number, AnimationState>();
  readonly #running: Running[] = [];
  #shown = new Map<PresentedLayer, Presented>();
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
    const track = await this.#track(layer, state);
    const keepsLayer = Number.isFinite(activeDuration(state.schedule));
    if (keepsLayer) host.retain(layer);
    this.#running.push({
      layer,
      keepsLayer,
      key,
      animation: host.retain(animation),
      start: host.now(),
      schedule: state.schedule,
      track,
      done: false,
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
    const current = modelValue(host.layer(layer), keyPath);
    if (current === undefined) return undefined;
    if (state.values) {
      const frames = await this.#numbers(state.values);
      return frames.length ? { keyPath, frames, times } : undefined;
    }
    const by = byValue ? await this.#number(byValue) : undefined;
    const to = toValue ? await this.#number(toValue) : undefined;
    const from = fromValue
      ? await this.#number(fromValue)
      : to !== undefined && by !== undefined
        ? to - by
        : current;
    const end = to ?? (by === undefined ? current : from + by);
    return { keyPath, frames: [from, end], times: [] };
  }

  #present(): void {
    const { host } = this,
      now = host.now(),
      shown = new Map<PresentedLayer, Presented>();
    for (const item of this.#running) {
      if (!item.track) continue;
      const layer =
        item.track.keyPath === CONTENTS_KEY_PATH
          ? host.picture(item.layer)
          : host.layer(item.layer);
      let values = shown.get(layer);
      if (!values) shown.set(layer, (values = {}));
      const elapsed = (now - item.start) / MILLISECONDS_PER_SECOND;
      present(values, layer, item.track, progressAt(item.schedule, elapsed));
    }
    for (const layer of new Set([...this.#shown.keys(), ...shown.keys()])) {
      const values = shown.get(layer);
      if (layer.presented?.contents !== values?.contents)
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
    for (const item of removed) await this.host.release(item.animation);
  }
  find(layer: number, key: string): number {
    return this.#running.find((item) => item.layer === layer && item.key === key)?.animation ?? 0;
  }
  async pump(): Promise<void> {
    if (!this.#running.length) return;
    const now = this.host.now();
    const ended = this.#running.filter(
      (item) =>
        !item.done && now >= item.start + activeDuration(item.schedule) * MILLISECONDS_PER_SECOND,
    );
    const stays = new Set<Running>();
    for (const item of ended) {
      const state = this.state(item.animation);
      item.done = true;
      if (!state.removedOnCompletion && FILLS_FORWARD.has(state.fillMode)) stays.add(item);
      else this.#drop(item);
    }
    this.#present();
    for (const item of ended) {
      try {
        await this.#stopped(item, true);
      } finally {
        if (!stays.has(item)) await this.#release(item);
        else await this.#releaseLayer(item);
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
  async #stopped({ animation }: Running, finished: boolean): Promise<void> {
    const { delegate } = this.state(animation);
    if (delegate && this.host.responds(delegate, "animationDidStop:finished:"))
      await this.host.send(delegate, "animationDidStop:finished:", [animation, Number(finished)]);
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
