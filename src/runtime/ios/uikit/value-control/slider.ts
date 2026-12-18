import { Argument } from "../../objc/host";
import { GeometryField } from "../../abi/scalars";
import { CONTROL_CLASS, type Controls } from "../control-host";
import { ControlEvent } from "../control-actions";
import { valueAtCentre, Slider } from "./model";
import { drawSlider } from "./slider-draw";
import { SLIDER_CLASS, installSliderProperties } from "./slider-properties";
import { Sliders, IMAGE_KINDS, type ValueControlHost } from "./slider-state";

export interface ValueControls {
  has(pointer: number): boolean;
  draw(pointer: number, context: CanvasRenderingContext2D): void;
}

/** UISlider: dragging starts only on the thumb, as on iOS. */
export function installSliders(host: ValueControlHost, controls: Controls): ValueControls {
  host.hostClass(SLIDER_CLASS, CONTROL_CLASS);
  const sliders = new Sliders(host, controls);
  installSliderProperties(sliders);
  installSliderTracking(sliders);
  host.method(SLIDER_CLASS, false, "dealloc", async (self) => {
    const state = sliders.states.get(self);
    sliders.states.delete(self);
    controls.remove(self);
    if (state) {
      await state.held.clear();
      for (const kind of IMAGE_KINDS)
        for (const image of state.images[kind].values()) await host.release(image);
    }
    await host.deallocateView(self);
  });
  return {
    has: (pointer) => sliders.states.has(pointer),
    draw: (pointer, context) => drawSlider(sliders, pointer, context),
  };
}

function installSliderTracking(sliders: Sliders): void {
  const { host, controls } = sliders;
  const point = (self: number) => host.touchPoint(sliders.get(self).touches, self);
  host.method(SLIDER_CLASS, false, "beginTrackingWithTouch:withEvent:", (self) => {
    const state = sliders.get(self),
      at = point(self);
    if (!at) return 0;
    const [x, y, width, height] = sliders.thumb(self, sliders.track(self), state.value);
    if (at[0] < x || at[0] > x + width || at[1] < y || at[1] > y + height) return 0;
    state.grab = at[0] - (x + width * Slider.Half);
    return 1;
  });
  host.method(SLIDER_CLASS, false, "continueTrackingWithTouch:withEvent:", async (self, args) => {
    const state = sliders.get(self),
      at = point(self);
    if (!at || state.grab === undefined) return 0;
    const track = sliders.track(self);
    const moved = sliders.setValue(
      self,
      valueAtCentre(
        at[0] - state.grab,
        state,
        track[GeometryField.X],
        track[GeometryField.Width],
        sliders.thumbSize(self)[0],
      ),
    );
    if (moved && state.continuous)
      await controls.dispatch(self, ControlEvent.ValueChanged, args(Argument.Second));
    return 1;
  });
  for (const [selector, kind] of [
    ["touchesBegan:withEvent:", "begin"],
    ["touchesMoved:withEvent:", "move"],
    ["touchesCancelled:withEvent:", "cancel"],
  ] as const)
    host.method(SLIDER_CLASS, false, selector, (self, args) => {
      sliders.get(self).touches = args(Argument.First);
      return controls.touch(self, kind, args(Argument.First), args(Argument.Second));
    });
  host.method(SLIDER_CLASS, false, "touchesEnded:withEvent:", async (self, args) => {
    const state = sliders.get(self),
      grabbed = state.grab !== undefined;
    state.touches = args(Argument.First);
    await controls.touch(self, "end", args(Argument.First), args(Argument.Second));
    state.grab = undefined;
    if (grabbed && !state.continuous)
      await controls.dispatch(self, ControlEvent.ValueChanged, args(Argument.Second));
  });
}
