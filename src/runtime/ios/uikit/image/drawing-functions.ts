import { floatFromBits } from "../../abi/scalars";
import type { CoreGraphics } from "../../../graphics/core-graphics/coregraphics";
import type { GuestArguments } from "../../objc/host";
import type { UIImages } from "./uikit-images";

const Argument = { First: 0, Second: 1, Third: 2, Fourth: 3 } as const;
const BOOL_MASK = 0xff;
export const ImageType = { PNG: "image/png", JPEG: "image/jpeg" } as const;

interface DrawingHost {
  coreGraphics(): CoreGraphics | undefined;
  images(): UIImages;
  screenScale(): number;
  /** An autoreleased NSData holding `bytes`. */
  data(bytes: Uint8Array): number;
}

/** UIGraphicsBeginImageContext and friends, and the PNG and JPEG encoders. */
export function imageDrawingFunctions(
  host: DrawingHost,
): Record<string, (args: GuestArguments) => unknown> {
  const contexts = () => host.coreGraphics()?.imageContexts;
  const encode = async (image: number, type: string, quality?: number): Promise<number> => {
    const bytes = await host.images().encode(image, type, quality);
    return bytes ? host.data(bytes) : 0;
  };
  return {
    _UIGraphicsBeginImageContext: (a) =>
      contexts()?.begin(floatFromBits(a(Argument.First)), floatFromBits(a(Argument.Second)), 1),
    _UIGraphicsBeginImageContextWithOptions: (a) =>
      contexts()?.begin(
        floatFromBits(a(Argument.First)),
        floatFromBits(a(Argument.Second)),
        floatFromBits(a(Argument.Fourth)) || host.screenScale(),
        !!(a(Argument.Third) & BOOL_MASK),
      ),
    _UIGraphicsEndImageContext: () => contexts()?.end(),
    _UIGraphicsGetImageFromCurrentImageContext: () => host.images().fromContext(),
    _UIImagePNGRepresentation: (a) => encode(a(Argument.First), ImageType.PNG),
    _UIImageJPEGRepresentation: (a) =>
      encode(a(Argument.First), ImageType.JPEG, floatFromBits(a(Argument.Second))),
  };
}
