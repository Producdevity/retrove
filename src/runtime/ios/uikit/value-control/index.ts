import type { Controls } from "../control-host";
import { installSliders, type ValueControls } from "./slider";
import { installSteppers } from "./stepper";
import type { ValueControlHost } from "./slider-state";

export type { ValueControlHost } from "./slider-state";
export type { ValueControls } from "./slider";

/** UISlider and UIStepper behind one drawing service. */
export function installValueControls(host: ValueControlHost, controls: Controls): ValueControls {
  const widgets = [installSliders(host, controls), installSteppers(host, controls)];
  return {
    has: (pointer) => widgets.some((widget) => widget.has(pointer)),
    draw: (pointer, context) =>
      widgets.find((widget) => widget.has(pointer))?.draw(pointer, context),
  };
}
