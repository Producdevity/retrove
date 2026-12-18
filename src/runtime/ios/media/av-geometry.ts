import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";

/** The CGRect result goes through the caller's buffer; CGSize then CGRect follow as floats. */
const Argument = { Result: 0, Width: 1, Height: 2, X: 3, Y: 4, BoundsWidth: 5, BoundsHeight: 6 };
const HALF = 2;

/** The largest rectangle of the given aspect ratio centred inside the bounds. */
export function aspectFit(
  [ratioWidth, ratioHeight]: readonly [number, number],
  [x, y, width, height]: readonly [number, number, number, number],
): [number, number, number, number] {
  if (!(ratioWidth > 0 && ratioHeight > 0)) return [x + width / HALF, y + height / HALF, 0, 0];
  const scale = Math.min(width / ratioWidth, height / ratioHeight),
    fitWidth = ratioWidth * scale,
    fitHeight = ratioHeight * scale;
  return [x + (width - fitWidth) / HALF, y + (height - fitHeight) / HALF, fitWidth, fitHeight];
}

export function avGeometryFunctions(
  write: (address: number, value: number) => void,
): Record<string, (args: GuestArguments) => unknown> {
  return {
    _AVMakeRectWithAspectRatioInsideRect: (a: GuestArguments) => {
      const value = (index: number) => floatFromBits(a(index));
      const rect = aspectFit(
        [value(Argument.Width), value(Argument.Height)],
        [
          value(Argument.X),
          value(Argument.Y),
          value(Argument.BoundsWidth),
          value(Argument.BoundsHeight),
        ],
      );
      rect.forEach((part, index) =>
        write(a(Argument.Result) + index * WORD_BYTES, floatBits(part)),
      );
    },
  };
}
