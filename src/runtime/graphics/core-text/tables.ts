import { QuartzTable } from "../core-graphics/quartz-table";
import { cssFont, type CtFont } from "./fonts";
import type { FrameObject } from "./frame-imports";
import type { CoreTextPlatform } from "./host";
import type { AttributedInput, LinePiece, Measure, TextLine } from "./layout";
import type { ParagraphStyle } from "./paragraph";
import type { Shared } from "./shared";

/** A laid out line with the offset of its text inside the original string. */
export interface LineObject {
  readonly line: TextLine;
  readonly offset: number;
  readonly hold: Shared | undefined;
  /** The runs as a CFArray, made on first request. */
  runs: number;
}
/** One glyph run of a line. */
export interface RunObject {
  readonly piece: LinePiece;
  readonly offset: number;
  /** Where the run starts from the left edge of its line. */
  readonly x: number;
  readonly hold: Shared | undefined;
}
/** The CoreText objects behind guest handles, and how their text is measured. */
export interface CoreTextTables {
  readonly fonts: QuartzTable<CtFont>;
  readonly styles: QuartzTable<ParagraphStyle>;
  readonly lines: QuartzTable<LineObject>;
  readonly runs: QuartzTable<RunObject>;
  /** The text of a CTFramesetter or CTTypesetter. */
  readonly setters: QuartzTable<AttributedInput>;
  readonly typesetters: QuartzTable<AttributedInput>;
  /** The typesetter each framesetter handed out, which it owns. */
  readonly setterTypesetters: Map<AttributedInput, number>;
  readonly frames: QuartzTable<FrameObject>;
  readonly measure: Measure;
  /** A new handle for a line that shares the text's attributes. */
  readonly addLine: (line: TextLine, offset: number, hold: Shared | undefined) => number;
}

export function coreTextTables({ memory, host, measurer }: CoreTextPlatform): CoreTextTables {
  const releaseArray = (array: number) => {
    if (array) host.release(array);
  };
  const lines = new QuartzTable<LineObject>(memory, (line) => {
    releaseArray(line.runs);
    line.hold?.release();
  });
  const typesetters = new QuartzTable<AttributedInput>(memory, (text) => text.hold?.release()),
    setterTypesetters = new Map<AttributedInput, number>();
  return {
    fonts: new QuartzTable<CtFont>(memory),
    styles: new QuartzTable<ParagraphStyle>(memory),
    lines,
    runs: new QuartzTable<RunObject>(memory, (run) => run.hold?.release()),
    setters: new QuartzTable<AttributedInput>(memory, (text) => {
      void typesetters.release(setterTypesetters.get(text) ?? 0);
      setterTypesetters.delete(text);
      text.hold?.release();
    }),
    ...{ typesetters, setterTypesetters },
    frames: new QuartzTable<FrameObject>(memory, (frame) => {
      releaseArray(frame.array);
      frame.hold?.release();
    }),
    measure: (font, text) => measurer.width(cssFont(font), text),
    addLine: (line, offset, hold) => lines.add({ line, offset, hold: hold?.retain(), runs: 0 }),
  };
}
