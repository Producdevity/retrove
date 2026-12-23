import { WORD_BYTES, floatFromBits } from "../../abi/scalars";
import { defaultFont, type Fonts } from "../fonts";
import { objectResult, type UIKitHost } from "../host";
import type { Attributes, AttributedText } from "./attributed-model";
import type { Style, StyledRun } from "./layout";
import { TextAttribute } from "./symbols";
import type { TextStyles } from "./styles";

const ColorField = { Red: 1, Green: 2, Blue: 3, Alpha: 4 } as const;
const COLOR_CHANNEL_MAX = 255;
/** UIKit's default attributed-string font is 12-point Helvetica. */
const DEFAULT_FONT_SIZE = 12;
const NATURAL_ALIGNMENT = 4;
const PERCENT = 100;
/** Only this character shows its attachment. */
const ATTACHED = /^\ufffc+$/;

/** A UIColor as a CSS color. */
export function cssColor(host: Pick<UIKitHost, "read">, pointer: number): string {
  if (!pointer) return "black";
  const channel = (field: number): number =>
    Math.min(1, Math.max(0, floatFromBits(host.read(pointer + field * WORD_BYTES))));
  const [red, green, blue] = [ColorField.Red, ColorField.Green, ColorField.Blue].map(
    (field) => channel(field) * COLOR_CHANNEL_MAX,
  );
  return `rgba(${red},${green},${blue},${channel(ColorField.Alpha)})`;
}

/** What text without attributes looks like. */
export const DEFAULT_STYLE: Style = {
  font: { ...defaultFont, size: DEFAULT_FONT_SIZE },
  color: "black",
  background: undefined,
  underline: false,
  strikethrough: false,
  kern: 0,
  baseline: 0,
  shadow: undefined,
  alignment: 0,
  lineBreak: 0,
  lineSpacing: 0,
  minimumLineHeight: 0,
  maximumLineHeight: 0,
};

/** Reads the attribute objects of each run into the values layout and drawing need. */
export async function styledRuns(
  host: Pick<UIKitHost, "read" | "send">,
  fonts: Fonts,
  styles: TextStyles,
  model: AttributedText,
  defaults: Partial<Style> = {},
): Promise<StyledRun[]> {
  const number = async (pointer: number | undefined): Promise<number> =>
    pointer ? floatFromBits(objectResult(await host.send(pointer, "floatValue"))) : 0;
  const result: StyledRun[] = [];
  let start = 0;
  for (const run of [...model.runs]) {
    const text = model.text.slice(start, start + run.length);
    result.push({
      start,
      length: run.length,
      style: await styleOf(run.attributes, defaults, start, ATTACHED.test(text)),
    });
    start += run.length;
  }
  return result;

  async function styleOf(
    attributes: Attributes,
    extra: Partial<Style>,
    index: number,
    attached: boolean,
  ): Promise<Style> {
    const pointer = (name: string) => attributes.get(name);
    const fontPointer = pointer(TextAttribute.Font),
      colorPointer = pointer(TextAttribute.ForegroundColor),
      backgroundPointer = pointer(TextAttribute.BackgroundColor),
      paragraph = styles.paragraph(pointer(TextAttribute.ParagraphStyle) ?? 0),
      shadow = styles.shadow(pointer(TextAttribute.Shadow) ?? 0),
      attachment = attached ? pointer(TextAttribute.Attachment) : undefined,
      outline = await number(pointer(TextAttribute.StrokeWidth)),
      color = colorPointer ? cssColor(host, colorPointer) : (extra.color ?? DEFAULT_STYLE.color),
      strokeColor = pointer(TextAttribute.StrokeColor);
    return {
      ...DEFAULT_STYLE,
      ...extra,
      ...(fontPointer ? { font: fonts.get(fontPointer) } : {}),
      color,
      attachment: attachment ? await styles.parts.attachment?.(attachment, index) : undefined,
      stroke: outline
        ? {
            width: outline / PERCENT,
            color: strokeColor ? cssColor(host, strokeColor) : color,
          }
        : undefined,
      background: backgroundPointer ? cssColor(host, backgroundPointer) : undefined,
      underline: (await number(pointer(TextAttribute.UnderlineStyle))) > 0,
      strikethrough: (await number(pointer(TextAttribute.StrikethroughStyle))) > 0,
      kern: await number(pointer(TextAttribute.Kern)),
      baseline: await number(pointer(TextAttribute.BaselineOffset)),
      shadow: shadow
        ? {
            dx: shadow.offset[0],
            dy: shadow.offset[1],
            blur: shadow.blur,
            color: cssColor(host, shadow.color),
          }
        : undefined,
      ...(paragraph
        ? {
            paragraph: paragraph.layout,
            alignment: paragraph.alignment === NATURAL_ALIGNMENT ? 0 : paragraph.alignment,
            lineBreak: paragraph.lineBreakMode,
            lineSpacing: paragraph.lineSpacing,
            minimumLineHeight: paragraph.minimumLineHeight,
            maximumLineHeight: paragraph.maximumLineHeight,
          }
        : {}),
    };
  }
}
