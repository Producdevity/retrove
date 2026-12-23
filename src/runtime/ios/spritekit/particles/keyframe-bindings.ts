import { floatBits, floatFromBits } from "../../abi/scalars";
import { SkCoder } from "../archiving/coder";
import { isFields } from "../archiving/fields";
import { SkClass } from "../constants";
import { float, Properties, type SkHost } from "../host";
import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { Keyframes, type Keyframe } from "./keyframes";

const CLASS = SkClass.Keyframes;
const COLOR = "UIColor";
/** After a value and a time. */
const FRAME_INDEX_ARGUMENT = 2;

/** The state behind every SKKeyframeSequence. */
export class KeyframeStore {
  readonly #sequences = new Map<number, Keyframes>();
  constructor(private readonly host: SkHost) {}

  of(pointer: number): Keyframes {
    let sequence = this.#sequences.get(pointer);
    if (!sequence) {
      if (!this.host.isKind(pointer, CLASS))
        this.host.invalid("The object is not an SKKeyframeSequence");
      this.#sequences.set(pointer, (sequence = new Keyframes()));
    }
    return sequence;
  }
  async #frame(value: number, time: number): Promise<Keyframe> {
    const { host } = this;
    if (!value) return host.invalid("A keyframe needs a value");
    const numbers = host.isKind(value, COLOR)
      ? host.rgba(value)
      : [floatFromBits(await host.object(value, "floatValue"))];
    return { time, value: host.retain(value), numbers };
  }
  #at(pointer: number, index: number): Keyframe {
    return (
      this.of(pointer).frames[index] ?? this.host.invalid(`There is no keyframe at index ${index}`)
    );
  }
  async #add(pointer: number, value: number, time: number): Promise<void> {
    this.of(pointer).frames.push(await this.#frame(value, time));
  }
  async #replace(pointer: number, index: number, value: number, time: number): Promise<void> {
    const old = this.#at(pointer, index),
      next = await this.#frame(value, time),
      previous = old.value;
    Object.assign(old, next);
    await this.host.release(previous);
  }
  async #remove(pointer: number, index: number): Promise<void> {
    const { value } = this.#at(pointer, index);
    this.of(pointer).frames.splice(index, 1);
    await this.host.release(value);
  }
  async #fill(pointer: number, values: number, times: number): Promise<void> {
    const { host } = this,
      list = [...host.items(values)],
      at = [...host.items(times)];
    if (list.length !== at.length)
      host.invalid("A keyframe sequence needs as many times as values");
    for (const [index, value] of list.entries()) {
      const time = floatFromBits(await host.object(at[index] ?? 0, "floatValue"));
      await this.#add(pointer, value, time);
    }
  }

  install(): void {
    const { host } = this;
    const properties = new Properties<Keyframes>(host, CLASS, (self) => this.of(self));
    properties.method("initWithCapacity:", (self) => self);
    properties.method("initWithKeyframeValues:times:", async (self, args) => {
      await this.#fill(self, args(0), args(1));
      return self;
    });
    properties.method("count", (self) => this.of(self).frames.length);
    properties.method("addKeyframeValue:time:", (self, args) =>
      this.#add(self, args(0), float(args, 1)),
    );
    properties.method("removeLastKeyframe", (self) =>
      this.#remove(self, this.of(self).frames.length - 1),
    );
    properties.method("removeKeyframeAtIndex:", (self, args) => this.#remove(self, args(0)));
    properties.method("setKeyframeValue:forIndex:", (self, args) =>
      this.#replace(self, args(1), args(0), this.#at(self, args(1)).time),
    );
    properties.method("setKeyframeTime:forIndex:", (self, args) => {
      this.#at(self, args(1)).time = float(args, 0);
    });
    properties.method("setKeyframeValue:time:forIndex:", (self, args) =>
      this.#replace(self, args(FRAME_INDEX_ARGUMENT), args(0), float(args, 1)),
    );
    properties.method("getKeyframeValueForIndex:", (self, args) => this.#at(self, args(0)).value);
    properties.method("getKeyframeTimeForIndex:", (self, args) =>
      floatBits(this.#at(self, args(0)).time),
    );
    properties.method("sampleAtTime:", (self, args) => this.#sample(self, float(args, 0)));
    for (const [name, field] of [
      ["interpolationMode", "interpolation"],
      ["repeatMode", "repeat"],
    ] as const)
      properties.integer(
        name,
        (sequence) => sequence[field],
        (sequence, mode) => {
          sequence[field] = mode;
        },
      );
    properties.method("dealloc", async (self) => {
      const sequence = this.#sequences.get(self);
      this.#sequences.delete(self);
      for (const { value } of sequence?.frames ?? []) await host.release(value);
      await host.deallocAs("NSObject", self);
    });
    this.#installCoding();
  }
  async #sample(pointer: number, time: number): Promise<number> {
    const numbers: number[] = [];
    return this.of(pointer).sample(time, numbers) ? this.#object(numbers) : 0;
  }
  /** An autoreleased NSNumber, or a UIColor for more than one number. */
  async #object(numbers: readonly number[]): Promise<number> {
    const { host } = this;
    const [red = 0, green, blue = 0, alpha = 1] = numbers;
    if (green !== undefined) {
      const color: RGBA = [red, green, blue, alpha];
      return host.color(color);
    }
    return host.object(host.classNamed("NSNumber"), "numberWithFloat:", [floatBits(red)]);
  }
  #installCoding(): void {
    const { host } = this;
    host.method(CLASS, false, "copyWithZone:", (self) => {
      const { frames, interpolation, repeat } = this.of(self);
      const pointer = host.alloc(host.read(self)),
        copy = this.of(pointer);
      for (const frame of frames) {
        host.retain(frame.value);
        copy.frames.push({ ...frame });
      }
      Object.assign(copy, { interpolation, repeat });
      return pointer;
    });
    host.method(CLASS, false, "encodeWithCoder:", async (self, args) => {
      const coder = new SkCoder(host, args(0)),
        { frames, interpolation, repeat } = this.of(self);
      const saved = frames.map(({ time, numbers }) => ({ time, numbers }));
      await coder.setFields({ frames: saved, interpolation, repeat });
    });
    host.method(CLASS, false, "initWithCoder:", async (self, args) => {
      const coder = new SkCoder(host, args(0)),
        sequence = this.of(self);
      if (!(await coder.native())) {
        await this.#fill(self, await coder.object("_values"), await coder.object("_times"));
        sequence.interpolation =
          (await coder.number("_interpolationMode")) ?? sequence.interpolation;
        sequence.repeat = (await coder.number("_repeatMode")) ?? sequence.repeat;
        return self;
      }
      const { frames, interpolation, repeat } = await coder.fields(CLASS);
      const list: unknown[] = Array.isArray(frames) ? frames : [];
      for (const frame of list)
        if (isFields(frame) && Array.isArray(frame["numbers"]))
          await this.#add(
            self,
            await this.#object(frame["numbers"].map(Number)),
            Number(frame["time"]),
          );
      sequence.interpolation = Number(interpolation);
      sequence.repeat = Number(repeat);
      return self;
    });
  }
}
