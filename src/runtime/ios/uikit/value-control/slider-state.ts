import { GeometryField, floatFromBits } from "../../abi/scalars";
import type { ControlHost, Controls } from "../control-host";
import { ControlState } from "../control-actions";
import { Held } from "./held";
import { Slider, clampValue, thumbLeft, type Span } from "./model";

/** The states a slider image can be set for. */
export const IMAGE_KINDS = ["thumb", "minimumTrack", "maximumTrack"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];
export type Rect = readonly [number, number, number, number];
const IMAGE_GAP = 4;

export interface ValueControlHost extends ControlHost {
  touchPoint(touches: number, view: number): readonly [number, number] | undefined;
  css(color: number): string | undefined;
  imageSize(image: number): [number, number];
  drawImage(
    image: number,
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void;
}
export interface SliderState extends Span {
  value: number;
  minimum: number;
  maximum: number;
  continuous: boolean;
  grab: number | undefined;
  touches: number;
  readonly held: Held;
  readonly images: Record<ImageKind, Map<number, number>>;
}

export const frameArguments = (args: (index: number) => number, at = 0): Rect => [
  floatFromBits(args(at + GeometryField.X)),
  floatFromBits(args(at + GeometryField.Y)),
  floatFromBits(args(at + GeometryField.Width)),
  floatFromBits(args(at + GeometryField.Height)),
];

/** Per-slider values and the geometry derived from them. */
export class Sliders {
  readonly states = new Map<number, SliderState>();
  constructor(
    readonly host: ValueControlHost,
    readonly controls: Controls,
  ) {}
  get(self: number): SliderState {
    let state = this.states.get(self);
    if (!state) {
      state = {
        value: 0,
        minimum: 0,
        maximum: 1,
        continuous: true,
        grab: undefined,
        touches: 0,
        held: new Held(this.host),
        images: { thumb: new Map(), minimumTrack: new Map(), maximumTrack: new Map() },
      };
      this.states.set(self, state);
    }
    return state;
  }
  imageFor(self: number, kind: ImageKind): number {
    const images = this.get(self).images[kind];
    return images.get(this.controls.flags(self)) ?? images.get(ControlState.Normal) ?? 0;
  }
  thumbSize(self: number): readonly [number, number] {
    const image = this.imageFor(self, "thumb");
    return image ? this.host.imageSize(image) : [Slider.Thumb, Slider.Thumb];
  }
  track(self: number, bounds: Rect = this.host.view(self).bounds): Rect {
    const { held } = this.get(self);
    const [lowWidth] = this.host.imageSize(held.get("minimumValueImage")),
      [highWidth] = this.host.imageSize(held.get("maximumValueImage"));
    const left = lowWidth ? lowWidth + IMAGE_GAP : 0,
      right = highWidth ? highWidth + IMAGE_GAP : 0;
    return [
      bounds[GeometryField.X] + left,
      bounds[GeometryField.Y] + (bounds[GeometryField.Height] - Slider.Track) * Slider.Half,
      Math.max(0, bounds[GeometryField.Width] - left - right),
      Slider.Track,
    ];
  }
  thumb(self: number, track: Rect, value: number): Rect {
    const [width, height] = this.thumbSize(self);
    const x = thumbLeft(
      value,
      this.get(self),
      track[GeometryField.X],
      track[GeometryField.Width],
      width,
    );
    return [x, track[GeometryField.Y] + (Slider.Track - height) * Slider.Half, width, height];
  }
  setValue(self: number, value: number): boolean {
    const state = this.get(self),
      next = clampValue(value, state);
    if (next === state.value) return false;
    state.value = next;
    this.controls.changed(self);
    return true;
  }
}
