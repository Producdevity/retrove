import { floatBits } from "../../abi/scalars";
import { Argument, type GuestArguments } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import type { Picture } from "../image/raster";
import { pixelPicture } from "../image/sources";
import { createCGImage } from "./contexts";
import { CiClass, constructors, type CoreImage } from "./host";

const IMAGE = "UIImage";
const COLOR = "UIColor";
const HEX = 16;

/** UIImages made from a CIImage: their pixels are computed at once, and they have no CGImage. */
function installImageBridge(ci: CoreImage): void {
  const { host } = ci,
    { registry } = host.core;
  const initialize = async (self: number, image: number, scale: number, orientation: number) => {
    const picture = ci.images.get(image),
      pixels = picture ? createCGImage(ci, picture, picture.extent) : 0;
    if (!pixels) {
      await host.release(self);
      return 0;
    }
    const made = await host.object(self, "initWithCGImage:scale:orientation:", [
      pixels,
      scale,
      orientation,
    ]);
    await ci.graphics().release(pixels);
    if (made) ci.link(made, image);
    return made;
  };
  const one = floatBits(1);
  const scaled = (args: GuestArguments) =>
    [args(Argument.First), args(Argument.Second), args(Argument.Third)] as const;
  host.method(IMAGE, false, "initWithCIImage:", (self, args) =>
    initialize(self, args(Argument.First), one, 0),
  );
  host.method(IMAGE, false, "initWithCIImage:scale:orientation:", (self, args) =>
    initialize(self, ...scaled(args)),
  );
  host.method(IMAGE, true, "imageWithCIImage:", async (cls, args) =>
    host.autorelease(await initialize(host.alloc(cls), args(Argument.First), one, 0)),
  );
  host.method(IMAGE, true, "imageWithCIImage:scale:orientation:", async (cls, args) =>
    host.autorelease(await initialize(host.alloc(cls), ...scaled(args))),
  );
  host.method(IMAGE, false, "CIImage", (self) => ci.linked(self));
  const bitmap = registry.lookup(host.classNamed(IMAGE), "CGImage");
  host.method(IMAGE, false, "CGImage", (self, args) =>
    ci.linked(self) ? 0 : callImplementation(bitmap, self, args),
  );
}
function installColorBridge(ci: CoreImage): void {
  const { host } = ci;
  const initialize = async (self: number, color: number) => {
    const made = await host.object(
      self,
      "initWithRed:green:blue:alpha:",
      (ci.colors.get(color) ?? [0, 0, 0, 0]).map(floatBits),
    );
    if (made && color) ci.link(made, color);
    return made;
  };
  host.method(COLOR, false, "initWithCIColor:", (self, args) =>
    initialize(self, args(Argument.First)),
  );
  host.method(COLOR, true, "colorWithCIColor:", async (cls, args) =>
    host.autorelease(await initialize(host.alloc(cls), args(Argument.First))),
  );
  host.method(
    COLOR,
    false,
    "CIColor",
    (self) =>
      ci.linked(self) ||
      host.invalid(
        `*** -CIColor not defined for the UIColor <0x${self.toString(HEX)}>; need to first convert colorspace.`,
      ),
  );
}
/** CIImage and CIColor made from their UIKit counterparts. */
function installFromUIKit(ci: CoreImage): void {
  const { host } = ci;
  const picture = async (image: number): Promise<Picture | undefined> => {
    if (!image) return undefined;
    const own = ci.images.get(await host.object(image, "CIImage"));
    if (own) return own;
    const bitmap = await host.object(image, "CGImage"),
      pixels = bitmap ? ci.graphics().pixels(bitmap) : undefined;
    return pixels ? pixelPicture(pixels) : undefined;
  };
  for (const initialize of ["initWithImage:", "initWithImage:options:"])
    constructors(ci, CiClass.Image, ci.images, { initialize }, (args) =>
      picture(args(Argument.First)),
    );
  constructors(ci, CiClass.Color, ci.colors, { initialize: "initWithColor:" }, (args) =>
    args(Argument.First) ? host.rgba(args(Argument.First)) : undefined,
  );
}
export function installBridges(ci: CoreImage): void {
  installFromUIKit(ci);
  installImageBridge(ci);
  installColorBridge(ci);
}
