import type { QuartzTable } from "../core-graphics/quartz-table";
import type { CoreTextPlatform } from "./host";
import { createFont, DEFAULT_FONT_NAME, DEFAULT_FONT_SIZE, type CtFont } from "./fonts";
import type { AttributedInput, TextRun } from "./layout";

/** The text of an attributed string with each run's font and color resolved; fonts that are not CTFonts fall back to Helvetica. */
export async function readInput(
  platform: CoreTextPlatform,
  fonts: QuartzTable<CtFont>,
  pointer: number,
): Promise<AttributedInput | undefined> {
  const source = await platform.host.attributed(pointer);
  if (!source) return undefined;
  const fallback = createFont(DEFAULT_FONT_NAME, DEFAULT_FONT_SIZE);
  const runs = source.runs.flatMap((run): TextRun[] => {
    const font = fonts.get(run.font) ?? fallback;
    return font
      ? [{ start: run.start, length: run.length, font, color: platform.color(run.color) }]
      : [];
  });
  return { text: source.text, runs };
}

/** The part of `input` from `location` for `length` characters; a length of 0 means to the end. */
export function sliceInput(
  input: AttributedInput,
  location: number,
  length: number,
): AttributedInput {
  const start = Math.min(Math.max(location, 0), input.text.length);
  const end = length > 0 ? Math.min(start + length, input.text.length) : input.text.length;
  const runs = input.runs.flatMap((run): TextRun[] => {
    const from = Math.max(run.start, start),
      to = Math.min(run.start + run.length, end);
    return to > from ? [{ ...run, start: from - start, length: to - from }] : [];
  });
  return { text: input.text.slice(start, end), runs };
}
