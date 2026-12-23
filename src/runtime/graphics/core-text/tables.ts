import { after } from "../../ios/libc/files/eventually";
import { QuartzTable } from "../core-graphics/quartz-table";
import { systemFamily } from "./faces";
import { createFont, cssFont, FontTrait, scaledFont, type CtFont } from "./fonts";
import type { FrameObject } from "./frame-imports";
import type { CoreTextPlatform } from "./host";
import type { AttributedInput, DelegateMetrics, LinePiece, Measure, TextLine } from "./layout";
import { Specifier, type ParagraphStyle } from "./paragraph";
import { releaseEach, type Shared } from "./shared";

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
/** A CTRunDelegate, which sizes characters the app draws itself. */
export interface RunDelegate {
  readonly refCon: number;
  /** Asks the app's callbacks. */
  readonly metrics: () => Promise<DelegateMetrics>;
  readonly dispose: () => Promise<void>;
}
/** The CTFonts, and the UIFonts apps pass for them. */
class FontTable extends QuartzTable<CtFont> {
  constructor(private readonly platform: CoreTextPlatform) {
    super(platform.memory);
  }
  override get(pointer: number): CtFont | undefined {
    const own = super.get(pointer);
    if (own || !pointer) return own;
    const font = this.platform.host.font(pointer);
    if (!font) return undefined;
    const made = createFont(font.name, font.size, this.platform.installed.find(font.name)?.face),
      wanted = (font.bold ? FontTrait.Bold : 0) | (font.italic ? FontTrait.Italic : 0);
    if (!made || (made.traits & STYLE_TRAITS) === wanted) return made;
    const face = systemFamily(made.family).find((each) => (each.traits & STYLE_TRAITS) === wanted);
    return face ? scaledFont(face, font.size) : made;
  }
}
const STYLE_TRAITS = FontTrait.Bold | FontTrait.Italic;
/** The CoreText objects behind guest handles, and how their text is measured. */
export interface CoreTextTables {
  readonly fonts: QuartzTable<CtFont>;
  readonly styles: QuartzTable<ParagraphStyle>;
  readonly delegates: QuartzTable<RunDelegate>;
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

export function coreTextTables(platform: CoreTextPlatform): CoreTextTables {
  const { memory, host, measurer } = platform;
  const lines = new QuartzTable<LineObject>(memory, (line) =>
    after(releaseEach([line.runs], host.release), () => line.hold?.release()),
  );
  const typesetters = new QuartzTable<AttributedInput>(memory, (text) => text.hold?.release()),
    setterTypesetters = new Map<AttributedInput, number>();
  return {
    fonts: new FontTable(platform),
    styles: new QuartzTable<ParagraphStyle>(memory, (style) =>
      releaseEach([style.get(Specifier.TabStops) ?? 0], host.release),
    ),
    delegates: new QuartzTable<RunDelegate>(memory, (delegate) => delegate.dispose()),
    lines,
    runs: new QuartzTable<RunObject>(memory, (run) => run.hold?.release()),
    setters: new QuartzTable<AttributedInput>(memory, (text) => {
      const typesetter = setterTypesetters.get(text) ?? 0;
      setterTypesetters.delete(text);
      return after(typesetters.release(typesetter), () => text.hold?.release());
    }),
    ...{ typesetters, setterTypesetters },
    frames: new QuartzTable<FrameObject>(memory, (frame) =>
      after(releaseEach([frame.array, frame.path, frame.attributes], host.release), () =>
        frame.hold?.release(),
      ),
    ),
    measure: ({ font, delegate, kern = 0 }, text) => {
      const count = Array.from(text).length;
      return delegate ? delegate.width * count : measurer.width(cssFont(font), text) + kern * count;
    },
    addLine: (line, offset, hold) => lines.add({ line, offset, hold: hold?.retain(), runs: 0 }),
  };
}
