export const LayerGravitySymbols = {
  _kCAGravityCenter: "center",
  _kCAGravityTop: "top",
  _kCAGravityBottom: "bottom",
  _kCAGravityLeft: "left",
  _kCAGravityRight: "right",
  _kCAGravityTopLeft: "topLeft",
  _kCAGravityTopRight: "topRight",
  _kCAGravityBottomLeft: "bottomLeft",
  _kCAGravityBottomRight: "bottomRight",
  _kCAGravityResize: "resize",
  _kCAGravityResizeAspect: "resizeAspect",
  _kCAGravityResizeAspectFill: "resizeAspectFill",
} as const;
// Indexed by UIViewContentMode; UIKit layers have a flipped geometry, so vertical gravities swap.
const MODE_GRAVITIES = [
  "resize",
  "resizeAspect",
  "resizeAspectFill",
  "redraw",
  "center",
  "bottom",
  "top",
  "left",
  "right",
  "bottomLeft",
  "bottomRight",
  "topLeft",
  "topRight",
];
const REDRAW = "redraw";
export function layerGravityMode(value: string): number {
  const mode = value === REDRAW ? -1 : MODE_GRAVITIES.indexOf(value);
  if (mode < 0) throw new Error(`Unsupported CALayer contents gravity ${value}.`);
  return mode;
}
export function contentModeGravity(mode: number): string {
  const gravity = MODE_GRAVITIES[mode];
  if (!gravity) throw new Error(`Unsupported UIView content mode ${mode}.`);
  return gravity === REDRAW ? "resize" : gravity;
}
