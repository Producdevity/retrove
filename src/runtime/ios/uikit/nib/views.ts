import { floatBits, GeometryField, WORD_BYTES } from "../../abi/scalars";
import { objectResult, type Rectangle } from "../host";
import { installNibControls, type NibControlHost } from "./controls";
import { Components, geometry } from "./geometry";
export interface NibViewHost extends NibControlHost {
  items(pointer: number): number[];
  screenBounds(): Rectangle;
  /** Installs constraints a nib archived, which may reference views not yet in a hierarchy. */
  installConstraints(view: number, constraints: readonly number[]): Promise<void>;
}
const PRIORITY_KEYS = [
  ["UIViewContentHuggingPriority", "setContentHuggingPriority:forAxis:"],
  [
    "UIViewContentCompressionResistancePriority",
    "setContentCompressionResistancePriority:forAxis:",
  ],
] as const;
const PRIORITY_NUMBER = /-?\d+(?:\.\d+)?/g;

/** The `{horizontal, vertical}` priorities a nib stores as a string. */
async function decodePriorities(host: NibViewHost, self: number, coder: number): Promise<void> {
  for (const [key, setter] of PRIORITY_KEYS) {
    const text = await decoded(host, coder, key);
    if (!text) continue;
    const values = [...host.text(text).matchAll(PRIORITY_NUMBER)].map((match) => Number(match[0]));
    for (const [axis, value] of values.entries())
      await host.send(self, setter, [floatBits(value), axis]);
  }
}
async function decodeConstraints(host: NibViewHost, self: number, coder: number): Promise<void> {
  const translates = host.string("UIViewDoesNotTranslateAutoresizingMaskIntoConstraints");
  if (await host.send(coder, "decodeBoolForKey:", [translates]))
    await host.send(self, "setTranslatesAutoresizingMaskIntoConstraints:", [0]);
  await decodePriorities(host, self, coder);
  const constraints = await decoded(host, coder, "UIViewAutolayoutConstraints");
  if (constraints) await host.installConstraints(self, host.items(constraints));
}
async function decoded(host: NibViewHost, coder: number, key: string): Promise<number> {
  return objectResult(await host.send(coder, "decodeObjectForKey:", [host.string(key)]));
}
/** UIView's keyed-archive decoding, shared by subclasses that decode more keys. */
export async function decodeView(host: NibViewHost, self: number, coder: number): Promise<number> {
  {
    const boundsPointer = await decoded(host, coder, "UIBounds"),
      centerPointer = await decoded(host, coder, "UICenter");
    const [bx = 0, by = 0, bw = 0, bh = 0] = boundsPointer
        ? geometry(host, boundsPointer, Components.Rectangle)
        : [],
      bounds: Rectangle = [bx, by, bw, bh];
    const center = centerPointer ? geometry(host, centerPointer, Components.Point) : undefined;
    const half = 2;
    const x = center ? (center[0] ?? 0) - bounds[GeometryField.Width] / half : 0,
      y = center ? (center[1] ?? 0) - bounds[GeometryField.Height] / half : 0;
    host.setFrame(self, [x, y, bounds[GeometryField.Width], bounds[GeometryField.Height]]);
    host.view(self).bounds = bounds;
    for (const [key, setter, decode] of [
      ["UIOpaque", "setOpaque:", "decodeBoolForKey:"],
      ["UIAutoresizeSubviews", "setAutoresizesSubviews:", "decodeBoolForKey:"],
      ["UIAutoresizingMask", "setAutoresizingMask:", "decodeIntegerForKey:"],
      ["UIClearsContextBeforeDrawing", "setClearsContextBeforeDrawing:", "decodeBoolForKey:"],
      ["UIHidden", "setHidden:", "decodeBoolForKey:"],
      ["UIAlpha", "setAlpha:", "decodeFloatForKey:"],
      ["UITag", "setTag:", "decodeIntegerForKey:"],
      ["UIClipsToBounds", "setClipsToBounds:", "decodeBoolForKey:"],
      ["UIContentMode", "setContentMode:", "decodeIntegerForKey:"],
    ] as const) {
      const keyPointer = host.string(key);
      if (await host.send(coder, "containsValueForKey:", [keyPointer]))
        await host.send(self, setter, [objectResult(await host.send(coder, decode, [keyPointer]))]);
    }
    if (await host.send(coder, "decodeBoolForKey:", [host.string("UIUserInteractionDisabled")]))
      await host.send(self, "setUserInteractionEnabled:", [0]);
    const color = await decoded(host, coder, "UIBackgroundColor");
    if (color) await host.send(self, "setBackgroundColor:", [color]);
    const subviews = await decoded(host, coder, "UISubviews");
    if (subviews)
      for (const view of host.items(subviews)) await host.send(self, "addSubview:", [view]);
    await decodeConstraints(host, self, coder);
    return self;
  }
}
export function installNibViews(host: NibViewHost): void {
  host.method("UIView", false, "initWithCoder:", (self, args) => decodeView(host, self, args(0)));
  host.method("UIWindow", false, "initWithCoder:", async (self, args) => {
    const window = await decodeView(host, self, args(0));
    const key = host.string("UIResizesToFullScreen");
    if (await host.send(args(0), "decodeBoolForKey:", [key]))
      host.setFrame(window, host.screenBounds());
    return window;
  });
  installNibControls(host, (self, coder) => decodeView(host, self, coder));
  host.method("UIColor", false, "initWithCoder:", async (self, args) => {
    const coder = args(0),
      read = async (key: string) =>
        objectResult(await host.send(coder, "decodeFloatForKey:", [host.string(key)]));
    const count = objectResult(
      await host.send(coder, "decodeIntegerForKey:", [host.string("UIColorComponentCount")]),
    );
    const white = await read("UIWhite"),
      alpha = await read("UIAlpha");
    if (count !== Components.Point && count !== Components.Rectangle)
      throw new Error("Unsupported nib color space.");
    const channels =
      count === Components.Point
        ? [white, white, white, alpha]
        : [await read("UIRed"), await read("UIGreen"), await read("UIBlue"), alpha];
    channels.forEach((value, index) => host.write(self + (index + 1) * WORD_BYTES, value));
    return self;
  });
}
