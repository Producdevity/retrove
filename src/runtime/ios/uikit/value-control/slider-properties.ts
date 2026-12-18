import { Argument } from "../../objc/host";
import { GeometryField, WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import { structureMethod } from "../host";
import { Slider } from "./model";
import { IMAGE_KINDS, frameArguments, type Rect, type Sliders } from "./slider-state";

export const SLIDER_CLASS = "UISlider";
const OBJECTS = [
  "minimumValueImage",
  "maximumValueImage",
  "minimumTrackTintColor",
  "maximumTrackTintColor",
  "thumbTintColor",
] as const;
/** The thumb rect's value argument follows two CGRects of four words each. */
const RECT_WORDS = GeometryField.Height + 1;
const VALUE_ARGUMENT = RECT_WORDS + RECT_WORDS;
const setter = (name: string) => `set${name.charAt(0).toUpperCase()}${name.slice(1)}:`;

export function installSliderProperties(sliders: Sliders): void {
  const { host, controls } = sliders;
  host.method(SLIDER_CLASS, false, "initWithFrame:", (self, args) => {
    sliders.get(self);
    return host.setFrame(self, [...frameArguments(args)]);
  });
  host.method(SLIDER_CLASS, false, "init", (self) => {
    sliders.get(self);
    return host.setFrame(self, [0, 0, Slider.Width, Slider.Height]);
  });
  host.method(SLIDER_CLASS, false, "value", (self) => floatBits(sliders.get(self).value));
  for (const selector of ["setValue:", "setValue:animated:"])
    host.method(SLIDER_CLASS, false, selector, (self, args) => {
      sliders.setValue(self, floatFromBits(args(Argument.First)));
    });
  for (const key of ["minimum", "maximum"] as const) {
    const name = `${key}Value`;
    host.method(SLIDER_CLASS, false, name, (self) => floatBits(sliders.get(self)[key]));
    host.method(SLIDER_CLASS, false, setter(name), (self, args) => {
      const state = sliders.get(self);
      state[key] = floatFromBits(args(Argument.First));
      if (!sliders.setValue(self, state.value)) controls.changed(self);
    });
  }
  host.method(SLIDER_CLASS, false, "isContinuous", (self) => Number(sliders.get(self).continuous));
  host.method(SLIDER_CLASS, false, "setContinuous:", (self, args) => {
    sliders.get(self).continuous = Boolean(args(Argument.First));
  });
  for (const name of OBJECTS) {
    host.method(SLIDER_CLASS, false, name, (self) => sliders.get(self).held.get(name));
    host.method(SLIDER_CLASS, false, setter(name), async (self, args) => {
      await sliders.get(self).held.set(name, args(Argument.First));
      controls.changed(self);
    });
  }
  installSliderImages(sliders);
  installSliderRects(sliders);
}

function installSliderImages(sliders: Sliders): void {
  const { host, controls } = sliders;
  for (const kind of IMAGE_KINDS) {
    const base = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
    host.method(SLIDER_CLASS, false, `set${base}Image:forState:`, async (self, args) => {
      const images = sliders.get(self).images[kind],
        flags = args(Argument.Second),
        old = images.get(flags),
        image = args(Argument.First);
      if (image) images.set(flags, host.retain(image));
      else images.delete(flags);
      if (old) await host.release(old);
      controls.changed(self);
    });
    host.method(
      SLIDER_CLASS,
      false,
      `${kind}ImageForState:`,
      (self, args) => sliders.get(self).images[kind].get(args(Argument.First)) ?? 0,
    );
    host.method(SLIDER_CLASS, false, `current${base}Image`, (self) => sliders.imageFor(self, kind));
  }
}

function installSliderRects(sliders: Sliders): void {
  const { host } = sliders;
  const write = (destination: number, rect: Rect) =>
    rect.forEach((value, index) => host.write(destination + index * WORD_BYTES, floatBits(value)));
  host.structure(
    SLIDER_CLASS,
    false,
    "trackRectForBounds:",
    structureMethod((self, args, destination) =>
      write(destination, sliders.track(self, frameArguments(args))),
    ),
  );
  host.structure(
    SLIDER_CLASS,
    false,
    "thumbRectForBounds:trackRect:value:",
    structureMethod((self, args, destination) =>
      write(
        destination,
        sliders.thumb(self, frameArguments(args, RECT_WORDS), floatFromBits(args(VALUE_ARGUMENT))),
      ),
    ),
  );
  for (const [selector, key, atEnd] of [
    ["minimumValueImageRectForBounds:", "minimumValueImage", false],
    ["maximumValueImageRectForBounds:", "maximumValueImage", true],
  ] as const)
    host.structure(
      SLIDER_CLASS,
      false,
      selector,
      structureMethod((self, args, destination) => {
        const bounds = frameArguments(args),
          [width, height] = host.imageSize(sliders.get(self).held.get(key));
        const right = bounds[GeometryField.X] + bounds[GeometryField.Width] - width;
        write(destination, [
          atEnd ? right : bounds[GeometryField.X],
          bounds[GeometryField.Y] + (bounds[GeometryField.Height] - height) * Slider.Half,
          width,
          height,
        ]);
      }),
    );
}
