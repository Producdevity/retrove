import { Argument } from "../../objc/host";
import { GeometryField, doubleBits, doubleFromBits, floatFromBits } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { CONTROL_CLASS, type Controls } from "../control-host";
import { ControlEvent } from "../control-actions";
import { Held } from "./held";
import { Slider, Stepper, clampValue, stepValue } from "./model";
import { drawStepper, type Side } from "./stepper-draw";
import type { ValueControlHost } from "./slider-state";
import type { ValueControls } from "./slider";

const CLASS = "UIStepper";
const doubleArgument = (args: (index: number) => number) =>
  doubleFromBits(args(Argument.First), args(Argument.Second));
const IMAGE_SETTERS = [
  ["background", "setBackgroundImage:forState:", "backgroundImageForState:"],
  ["increment", "setIncrementImage:forState:", "incrementImageForState:"],
  ["decrement", "setDecrementImage:forState:", "decrementImageForState:"],
] as const;
const DIVIDER_SETTER = "setDividerImage:forLeftSegmentState:rightSegmentState:";
const DIVIDER_GETTER = "dividerImageForLeftSegmentState:rightSegmentState:";
const dividerSlot = (args: (index: number) => number, from: number) =>
  `divider:${args(from)}:${args(from + Argument.Second)}`;
const FLAGS = ["continuous", "autorepeat", "wraps"] as const;
interface StepperState {
  value: number;
  minimum: number;
  maximum: number;
  step: number;
  continuous: boolean;
  autorepeat: boolean;
  wraps: boolean;
  pressed: Side | undefined;
  touches: number;
  readonly held: Held;
  readonly images: Map<string, number>;
}

/** UIStepper: a press on either half takes one step when the touch lifts inside. */
export function installSteppers(host: ValueControlHost, controls: Controls): ValueControls {
  host.hostClass(CLASS, CONTROL_CLASS);
  const states = new Map<number, StepperState>();
  const get = (self: number): StepperState => {
    let state = states.get(self);
    if (!state) {
      state = {
        value: 0,
        minimum: 0,
        maximum: 100,
        step: 1,
        continuous: true,
        autorepeat: true,
        wraps: false,
        pressed: undefined,
        touches: 0,
        held: new Held(host),
        images: new Map(),
      };
      states.set(self, state);
    }
    return state;
  };
  installStepperProperties(host, controls, get);
  installStepperImages(host, controls, get);
  host.method(CLASS, false, "initWithFrame:", (self, args) => {
    get(self);
    return host.setFrame(self, [
      floatFromBits(args(GeometryField.X)),
      floatFromBits(args(GeometryField.Y)),
      Stepper.Width,
      Stepper.Height,
    ]);
  });
  host.method(CLASS, false, "init", (self) => {
    get(self);
    return host.setFrame(self, [0, 0, Stepper.Width, Stepper.Height]);
  });
  installStepperTracking(host, controls, get);
  host.method(CLASS, false, "dealloc", async (self) => {
    const state = states.get(self);
    states.delete(self);
    controls.remove(self);
    if (state) {
      await state.held.clear();
      for (const image of state.images.values()) await host.release(image);
    }
    await host.deallocateView(self);
  });
  return {
    has: (pointer) => states.has(pointer),
    draw: (pointer, context) =>
      drawStepper(
        context,
        host.view(pointer).bounds,
        get(pointer).pressed,
        controls.get(pointer).enabled,
        undefined,
      ),
  };
}

function installStepperProperties(
  host: ValueControlHost,
  controls: Controls,
  get: (self: number) => StepperState,
): void {
  host.method(CLASS, false, "value", (self) => doubleBits(get(self).value));
  host.method(CLASS, false, "setValue:", (self, args) => {
    const state = get(self);
    state.value = clampValue(doubleArgument(args), state);
    controls.changed(self);
  });
  for (const key of ["minimum", "maximum"] as const) {
    const name = `${key}Value`;
    host.method(CLASS, false, name, (self) => doubleBits(get(self)[key]));
    host.method(
      CLASS,
      false,
      `set${name.charAt(0).toUpperCase()}${name.slice(1)}:`,
      (self, args) => {
        const state = get(self),
          value = doubleArgument(args),
          other = key === "minimum" ? state.maximum : state.minimum;
        if (key === "minimum" ? value >= other : value <= other)
          throw new GuestRaise(
            ExceptionName.InvalidArgument,
            `Attempting to set the stepper's ${name} to ${value}, which conflicts with its ${key === "minimum" ? "maximumValue" : "minimumValue"}`,
          );
        state[key] = value;
        state.value = clampValue(state.value, state);
        controls.changed(self);
      },
    );
  }
  host.method(CLASS, false, "stepValue", (self) => doubleBits(get(self).step));
  host.method(CLASS, false, "setStepValue:", (self, args) => {
    const value = doubleArgument(args);
    if (!(value > 0))
      throw new GuestRaise(ExceptionName.InvalidArgument, "The stepValue must be greater than 0");
    get(self).step = value;
  });
  for (const key of FLAGS) {
    const name = key === "continuous" ? "isContinuous" : key;
    host.method(CLASS, false, name, (self) => Number(get(self)[key]));
    host.method(CLASS, false, `set${key.charAt(0).toUpperCase()}${key.slice(1)}:`, (self, args) => {
      get(self)[key] = Boolean(args(Argument.First));
    });
  }
}

function installStepperImages(
  host: ValueControlHost,
  controls: Controls,
  get: (self: number) => StepperState,
): void {
  host.method(CLASS, false, DIVIDER_SETTER, (self, args) =>
    keepImage(self, dividerSlot(args, Argument.Second), args(Argument.First)),
  );
  host.method(
    CLASS,
    false,
    DIVIDER_GETTER,
    (self, args) => get(self).images.get(dividerSlot(args, Argument.First)) ?? 0,
  );
  const keepImage = async (self: number, slot: string, image: number) => {
    const state = get(self),
      old = state.images.get(slot);
    if (image) state.images.set(slot, host.retain(image));
    else state.images.delete(slot);
    if (old) await host.release(old);
    controls.changed(self);
  };
  for (const [key, setter, getter] of IMAGE_SETTERS) {
    host.method(CLASS, false, setter, async (self, args) => {
      const state = get(self),
        slot = `${key}:${args(Argument.Second)}`,
        old = state.images.get(slot),
        image = args(Argument.First);
      if (image) state.images.set(slot, host.retain(image));
      else state.images.delete(slot);
      if (old) await host.release(old);
      controls.changed(self);
    });
    host.method(
      CLASS,
      false,
      getter,
      (self, args) => get(self).images.get(`${key}:${args(Argument.First)}`) ?? 0,
    );
  }
}

function installStepperTracking(
  host: ValueControlHost,
  controls: Controls,
  get: (self: number) => StepperState,
): void {
  const side = (self: number): Side | undefined => {
    const at = host.touchPoint(get(self).touches, self);
    if (!at) return undefined;
    const [x, , width] = host.view(self).bounds;
    return at[0] < (x ?? 0) + (width ?? 0) * Slider.Half ? "decrement" : "increment";
  };
  host.method(CLASS, false, "beginTrackingWithTouch:withEvent:", (self) => {
    get(self).pressed = side(self);
    return 1;
  });
  host.method(CLASS, false, "continueTrackingWithTouch:withEvent:", (self) => {
    get(self).pressed = side(self);
    controls.changed(self);
    return 1;
  });
  for (const [selector, kind] of [
    ["touchesBegan:withEvent:", "begin"],
    ["touchesMoved:withEvent:", "move"],
    ["touchesCancelled:withEvent:", "cancel"],
  ] as const)
    host.method(CLASS, false, selector, async (self, args) => {
      get(self).touches = args(Argument.First);
      await controls.touch(self, kind, args(Argument.First), args(Argument.Second));
      if (kind === "cancel") get(self).pressed = undefined;
    });
  host.method(CLASS, false, "touchesEnded:withEvent:", async (self, args) => {
    const state = get(self),
      tracking = controls.get(self).tracking;
    state.touches = args(Argument.First);
    const pressed = side(self);
    await controls.touch(self, "end", args(Argument.First), args(Argument.Second));
    state.pressed = undefined;
    controls.changed(self);
    if (!tracking || !pressed || !host.touchInside(args(Argument.First), self)) return;
    const next = stepValue(
      state.value,
      pressed === "increment" ? 1 : -1,
      state.step,
      state,
      state.wraps,
    );
    if (next === state.value) return;
    state.value = next;
    await controls.dispatch(self, ControlEvent.ValueChanged, args(Argument.Second));
  });
}
