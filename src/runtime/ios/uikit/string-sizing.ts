import { WORD_BYTES, floatBits, floatFromBits } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { Font, Fonts } from "./fonts";
import { MAX_TEXT_EXTENT } from "./label-drawing";
import { LineBreak, lineBreak } from "./text-layout";
import { UIKitClass, structureMethod, type UIKitHost } from "./host";

type Measure = (
  text: string,
  font: Font,
  width: number,
  height: number,
  state: { mode: LineBreak; lines: number },
) => [number, number];
const Constrained = { Font: 0, Width: 1, Height: 2 } as const;
const ForWidth = { Font: 0, Width: 1, Mode: 2 } as const;
const MinFitted = { Font: 0, Minimum: 1, Actual: 2, Width: 3, Mode: 4 } as const;
const float = (args: GuestArguments, index: number) => floatFromBits(args(index));

/** The remaining single-font NSString size selectors. */
export function installStringSizing(host: UIKitHost, fonts: Fonts, measure: Measure): void {
  const sized = (
    selector: string,
    body: (self: number, args: GuestArguments) => [number, number],
  ) =>
    host.structure(
      UIKitClass.String,
      false,
      selector,
      structureMethod((self, args, destination) => {
        const [width, height] = body(self, args);
        host.write(destination, floatBits(width));
        host.write(destination + WORD_BYTES, floatBits(height));
      }),
    );
  sized("sizeWithFont:constrainedToSize:", (self, args) =>
    measure(
      host.text(self),
      fonts.get(args(Constrained.Font)),
      float(args, Constrained.Width),
      float(args, Constrained.Height),
      { mode: LineBreak.Word, lines: 0 },
    ),
  );
  sized("sizeWithFont:forWidth:lineBreakMode:", (self, args) =>
    measure(
      host.text(self),
      fonts.get(args(ForWidth.Font)),
      float(args, ForWidth.Width),
      MAX_TEXT_EXTENT,
      {
        mode: lineBreak(args(ForWidth.Mode)),
        lines: 1,
      },
    ),
  );
  sized("sizeWithFont:minFontSize:actualFontSize:forWidth:lineBreakMode:", (self, args) => {
    const font = fonts.get(args(MinFitted.Font)),
      width = float(args, MinFitted.Width),
      text = host.text(self);
    const natural = measure(text, font, MAX_TEXT_EXTENT, MAX_TEXT_EXTENT, {
      mode: LineBreak.Clip,
      lines: 1,
    })[0];
    const size =
      natural <= width
        ? font.size
        : Math.min(
            font.size,
            Math.max(float(args, MinFitted.Minimum), (font.size * width) / natural, 1),
          );
    if (args(MinFitted.Actual)) host.write(args(MinFitted.Actual), floatBits(size));
    return measure(text, { ...font, size }, width, MAX_TEXT_EXTENT, {
      mode: lineBreak(args(MinFitted.Mode)),
      lines: 1,
    });
  });
}
