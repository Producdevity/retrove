import { ColorFormat, DepthFormat, Multisample, StencilFormat } from "./constants";
import type { DrawableObjects } from "./drawable";

/** The state a GLKView keeps beside its UIView data. */
export interface ViewState {
  context: number;
  delegate: number;
  colorFormat: number;
  depthFormat: number;
  stencilFormat: number;
  multisample: number;
  enableSetNeedsDisplay: boolean;
  drawable: DrawableObjects | undefined;
  /** A property changed since the drawable was made, so the next bind makes a new one. */
  stale: boolean;
  /** The layer carries this view's color format. */
  propertiesApplied: boolean;
  /** The content scale factor has been set to the screen's. */
  scaled: boolean;
  /** A setNeedsDisplay is waiting for the next run loop turn. */
  redrawQueued: boolean;
  drawing: boolean;
}
export function newViewState(): ViewState {
  return {
    context: 0,
    delegate: 0,
    colorFormat: ColorFormat.RGBA8888,
    depthFormat: DepthFormat.None,
    stencilFormat: StencilFormat.None,
    multisample: Multisample.None,
    enableSetNeedsDisplay: true,
    drawable: undefined,
    stale: false,
    propertiesApplied: false,
    scaled: false,
    redrawQueued: false,
    drawing: false,
  };
}
/** The drawable formats an app can set, with the setter names that expose them. */
export const FORMAT_PROPERTIES = [
  ["drawableColorFormat", "setDrawableColorFormat:", "colorFormat"],
  ["drawableDepthFormat", "setDrawableDepthFormat:", "depthFormat"],
  ["drawableStencilFormat", "setDrawableStencilFormat:", "stencilFormat"],
  ["drawableMultisample", "setDrawableMultisample:", "multisample"],
] as const;
