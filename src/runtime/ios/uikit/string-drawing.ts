import { WORD_BYTES, floatBits, floatFromBits } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import { canvasFont, fontLineHeight, type Font, type Fonts } from "./fonts";
import { MAX_TEXT_EXTENT } from "./label-drawing";
import { LineBreak, TextAlignment, layoutText, lineBreak } from "./text-layout";
import { UIKitClass, objectResult, structureMethod, type UIKitHost } from "./host";

type TextContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** Runs `draw` against the current UIGraphics context; false when there is none. */
export type CurrentContext = (draw: (context: TextContext) => void) => boolean;
type Measure = (
  text: string,
  font: Font,
  width: number,
  height: number,
  state: { mode: LineBreak; lines: number },
) => [number, number];

const RectArgument = { X: 0, Y: 1, Width: 2, Height: 3, Font: 4, Mode: 5, Alignment: 6 } as const;
const PointArgument = { X: 0, Y: 1, Font: 2 } as const;
const WidthArgument = { Width: 2, Font: 3, Mode: 4 } as const;
const FITTED_SELECTOR =
  "drawAtPoint:forWidth:withFont:minFontSize:actualFontSize:lineBreakMode:baselineAdjustment:";
const FittedArgument = { Font: 3, Minimum: 4, Actual: 5, Mode: 6, Baseline: 7 } as const;
/** Share of the line height kept in place per UIBaselineAdjustment: baselines, centers, none. */
const Anchor = { Baseline: 0.75, Center: 0.5, None: 0 } as const;
const BASELINE_ANCHORS = [Anchor.Baseline, Anchor.Center, Anchor.None] as const;
const HALF = 2;
interface TextBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly mode: LineBreak;
  readonly alignment: number;
}

const float = (args: GuestArguments, index: number): number => floatFromBits(args(index));
const atPoint = (args: GuestArguments, width: number, mode: number): TextBox => ({
  x: float(args, PointArgument.X),
  y: float(args, PointArgument.Y),
  width,
  height: MAX_TEXT_EXTENT,
  mode: lineBreak(mode),
  alignment: TextAlignment.Left,
});
type SizedResult = (
  self: number,
  args: GuestArguments,
) => [number, number] | Promise<[number, number]>;
/** Registers NSString methods that return the CGSize they drew or measured. */
const sizedMethods =
  (host: UIKitHost) =>
  (selector: string, result: SizedResult): void =>
    host.structure(
      UIKitClass.String,
      false,
      selector,
      structureMethod(async (self, args, destination) => {
        const [width, height] = await result(self, args);
        host.write(destination, floatBits(width));
        host.write(destination + WORD_BYTES, floatBits(height));
      }),
    );

/** The font shrunk until `natural` points of text fit the width, but not below the minimum. */
function fittedFont(font: Font, natural: number, width: number, minimum: number): Font {
  if (natural <= width) return font;
  return {
    ...font,
    size: Math.min(font.size, Math.max(minimum, (font.size * width) / natural, 1)),
  };
}

/** Draws with the context's current fill color, top-down from the box origin as UIKit does. */
function drawLines(context: TextContext, text: string, font: Font, box: TextBox): [number, number] {
  context.save();
  try {
    context.font = canvasFont(font);
    const lineHeight = fontLineHeight(font),
      measure = (value: string): number => context.measureText(value).width,
      visible = Math.max(1, Math.floor(box.height / lineHeight)),
      lines = layoutText(text, box.width, box.mode, visible, measure);
    const center = box.alignment === TextAlignment.Center,
      right = box.alignment === TextAlignment.Right;
    context.textAlign = center ? "center" : right ? "right" : "left";
    context.textBaseline = "middle";
    const offset = center ? box.width / HALF : right ? box.width : 0;
    lines.forEach((line, index) =>
      context.fillText(line, box.x + offset, box.y + index * lineHeight + lineHeight / HALF),
    );
    return [Math.min(box.width, Math.max(0, ...lines.map(measure))), lines.length * lineHeight];
  } finally {
    context.restore();
  }
}

const AttributeArgument = { Size: 0, Point: 2, Rect: 4 } as const;
const FONT_ATTRIBUTE = "NSFont";
/** iOS 7 attribute-dictionary variants; the text color comes from the context's fill. */
function installAttributeDrawing(
  host: UIKitHost,
  fonts: Fonts,
  measure: Measure,
  draw: (self: number, font: number, box: TextBox) => [number, number],
): void {
  const font = async (attributes: number): Promise<number> =>
    attributes
      ? objectResult(await host.send(attributes, "objectForKey:", [host.string(FONT_ATTRIBUTE)]))
      : 0;
  const method = sizedMethods(host);
  method("sizeWithAttributes:", async (self, args) =>
    measure(
      host.text(self),
      fonts.get(await font(args(AttributeArgument.Size))),
      MAX_TEXT_EXTENT,
      MAX_TEXT_EXTENT,
      {
        mode: LineBreak.Clip,
        lines: 1,
      },
    ),
  );
  method("drawAtPoint:withAttributes:", async (self, args) => {
    const pointer = await font(args(AttributeArgument.Point));
    return draw(self, pointer, {
      x: float(args, RectArgument.X),
      y: float(args, RectArgument.Y),
      width: MAX_TEXT_EXTENT,
      height: fontLineHeight(fonts.get(pointer)),
      mode: LineBreak.Clip,
      alignment: TextAlignment.Left,
    });
  });
  method("drawInRect:withAttributes:", async (self, args) =>
    draw(self, await font(args(AttributeArgument.Rect)), {
      x: float(args, RectArgument.X),
      y: float(args, RectArgument.Y),
      width: float(args, RectArgument.Width),
      height: float(args, RectArgument.Height),
      mode: LineBreak.Word,
      alignment: TextAlignment.Left,
    }),
  );
}

/** Single lines that shrink to the width, down to a smallest font size. */
function installFittedDrawing(
  host: UIKitHost,
  fonts: Fonts,
  measure: Measure,
  drawFont: (self: number, font: Font, box: TextBox) => [number, number],
): void {
  sizedMethods(host)(FITTED_SELECTOR, (self, args) => {
    const font = fonts.get(args(FittedArgument.Font)),
      width = float(args, WidthArgument.Width);
    const fitted = fittedFont(
      font,
      measure(host.text(self), font, MAX_TEXT_EXTENT, MAX_TEXT_EXTENT, {
        mode: LineBreak.Clip,
        lines: 1,
      })[0],
      width,
      float(args, FittedArgument.Minimum),
    );
    if (args(FittedArgument.Actual))
      host.write(args(FittedArgument.Actual), floatBits(fitted.size));
    const box = atPoint(args, width, args(FittedArgument.Mode)),
      height = fontLineHeight(fitted),
      anchor = BASELINE_ANCHORS[args(FittedArgument.Baseline)] ?? 0;
    return drawFont(self, fitted, {
      ...box,
      y: box.y + (fontLineHeight(font) - height) * anchor,
      height,
    });
  });
}

/** NSString (UIStringDrawing): measuring and drawing into the current UIGraphics context. */
export function installStringDrawing(
  host: UIKitHost,
  fonts: Fonts,
  measure: Measure,
  current: CurrentContext | undefined,
): void {
  const drawFont = (self: number, font: Font, box: TextBox): [number, number] => {
    const text = host.text(self);
    let size: [number, number] | undefined;
    current?.((context) => {
      size = drawLines(context, text, font, box);
    });
    return size ?? measure(text, font, box.width, box.height, { mode: box.mode, lines: 0 });
  };
  const draw = (self: number, font: number, box: TextBox) => drawFont(self, fonts.get(font), box);
  const sized = sizedMethods(host);
  const inRect = (args: GuestArguments, mode: number, alignment: number): TextBox => ({
    x: float(args, RectArgument.X),
    y: float(args, RectArgument.Y),
    width: float(args, RectArgument.Width),
    height: float(args, RectArgument.Height),
    mode: lineBreak(mode),
    alignment,
  });
  sized("drawInRect:withFont:", (self, args) =>
    draw(self, args(RectArgument.Font), inRect(args, LineBreak.Word, TextAlignment.Left)),
  );
  sized("drawInRect:withFont:lineBreakMode:", (self, args) =>
    draw(self, args(RectArgument.Font), inRect(args, args(RectArgument.Mode), TextAlignment.Left)),
  );
  sized("drawInRect:withFont:lineBreakMode:alignment:", (self, args) =>
    draw(
      self,
      args(RectArgument.Font),
      inRect(args, args(RectArgument.Mode), args(RectArgument.Alignment)),
    ),
  );
  sized("drawAtPoint:withFont:", (self, args) =>
    draw(self, args(PointArgument.Font), {
      ...atPoint(args, MAX_TEXT_EXTENT, LineBreak.Clip),
      height: fontLineHeight(fonts.get(args(PointArgument.Font))),
    }),
  );
  sized("drawAtPoint:forWidth:withFont:lineBreakMode:", (self, args) =>
    draw(self, args(WidthArgument.Font), {
      ...atPoint(args, float(args, WidthArgument.Width), args(WidthArgument.Mode)),
      height: fontLineHeight(fonts.get(args(WidthArgument.Font))),
    }),
  );
  installAttributeDrawing(host, fonts, measure, draw);
  installFittedDrawing(host, fonts, measure, drawFont);
  sized("sizeWithFont:", (self, args) =>
    measure(host.text(self), fonts.get(args(0)), MAX_TEXT_EXTENT, MAX_TEXT_EXTENT, {
      mode: LineBreak.Clip,
      lines: 1,
    }),
  );
}
