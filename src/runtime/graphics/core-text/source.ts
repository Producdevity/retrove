import type { CoreTextPlatform, HostParagraph } from "./host";
import { createFont, DEFAULT_FONT_NAME, DEFAULT_FONT_SIZE } from "./fonts";
import type { AttributedInput, DelegateMetrics, TextRun } from "./layout";
import { Specifier } from "./paragraph";
import { releaseEach, Shared } from "./shared";
import type { CoreTextTables } from "./tables";

const PERCENT = 100;

/** The text of an attributed string with each run's font and color resolved; fonts that are not CTFonts fall back to Helvetica. */
export async function readInput(
  platform: CoreTextPlatform,
  { fonts, styles, delegates }: Pick<CoreTextTables, "fonts" | "styles" | "delegates">,
  pointer: number,
): Promise<AttributedInput | undefined> {
  const { host } = platform,
    source = await host.attributed(pointer);
  if (!source) return undefined;
  const metrics = new Map<number, DelegateMetrics>();
  for (const { delegate = 0, start } of source.runs) {
    const found = await delegates.get(delegate)?.metrics();
    if (found) metrics.set(start, found);
  }
  const color = (value = 0) => platform.color(value) ?? host.color(value);
  const paragraph = (value: number): HostParagraph | undefined => {
    const style = styles.get(value);
    if (!style) return host.paragraph(value);
    const stops = style.get(Specifier.TabStops);
    return { style, tabs: stops ? host.tabs(stops) : undefined };
  };
  const fallback = createFont(DEFAULT_FONT_NAME, DEFAULT_FONT_SIZE);
  const runs = source.runs.flatMap((run): TextRun[] => {
    const font = fonts.get(run.font) ?? fallback;
    if (!font) return [];
    const { start, length, attributes, underline, strokeWidth = 0 } = run;
    return [
      {
        ...{ start, length, font, attributes, ...paragraph(run.paragraph) },
        ...{ color: color(run.color), kern: run.kern ?? 0, delegate: metrics.get(start) },
        underline: underline ? { style: underline, color: color(run.underlineColor) } : undefined,
        stroke: strokeWidth
          ? { width: strokeWidth / PERCENT, color: color(run.strokeColor) }
          : undefined,
      },
    ];
  });
  const hold = new Shared(() =>
    releaseEach(
      source.runs.map(({ attributes }) => attributes),
      host.release,
    ),
  );
  return { text: source.text, runs, hold };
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
  return { ...input, text: input.text.slice(start, end), runs };
}
