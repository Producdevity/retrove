import { nextTabStop, tabShare } from "../../ios/uikit/text/tab-stops";
import type { CtFont } from "./fonts";
import type { AttributedInput, LinePiece, Measure, TextLine, TextRun } from "./layout";
import { Specifier, styleValue } from "./paragraph";
import { lineOf, visibleText } from "./pieces";

const SPACE = /^[ \t]$/;
const TAB = "\t";

export function runAt(runs: readonly TextRun[], index: number): TextRun | undefined {
  return runs.find((run) => index >= run.start && index < run.start + run.length) ?? runs.at(-1);
}
interface Token {
  readonly start: number;
  readonly end: number;
  readonly run: TextRun;
  readonly space: boolean;
  readonly tab: boolean;
}
/** Words, stretches of spaces and single tabs, cut where the attributes change. */
export function tokens(input: AttributedInput, start: number, end: number): Token[] {
  const result: Token[] = [];
  for (let index = start; index < end; index++) {
    const run = runAt(input.runs, index);
    if (!run) break;
    const character = input.text.charAt(index),
      space = SPACE.test(character),
      tab = character === TAB && !run.delegate,
      last = result.at(-1);
    if (last && !tab && !last.tab && last.run === run && last.space === space)
      result[result.length - 1] = { ...last, end: index + 1 };
    else result.push({ start: index, end: index + 1, run, space, tab });
  }
  return result;
}
export function piece(
  input: AttributedInput,
  { start, end, run }: Pick<Token, "start" | "end" | "run">,
  measure: Measure,
): LinePiece {
  const text = input.text.slice(start, end);
  return { start, end, run, text, width: measure(run, visibleText(text)) };
}

/** The line that is being filled. */
export class LineBuilder {
  pieces: LinePiece[] = [];
  width = 0;
  trailing = 0;
  hasWord = false;
  /** A tab that gives way to the text after it. */
  #tab: { readonly index: number; readonly share: number; left: number } | undefined;
  constructor(private readonly start: number) {}
  #given(width: number): number {
    return this.#tab ? Math.min(this.#tab.left, width * this.#tab.share) : 0;
  }
  /** How wide the line would be with one more piece. */
  widthWith(next: LinePiece): number {
    return this.width + next.width - this.#given(next.width);
  }
  add(next: LinePiece, space: boolean): void {
    const last = this.pieces.at(-1),
      given = this.#given(next.width);
    if (last && !last.tab && last.run === next.run && last.end === next.start)
      this.pieces[this.pieces.length - 1] = {
        ...last,
        end: next.end,
        text: last.text + next.text,
        width: last.width + next.width,
      };
    else this.pieces.push(next);
    this.width += next.width - given;
    this.trailing = space ? this.trailing + next.width : 0;
    this.hasWord ||= !space;
    const before = this.#tab && this.pieces[this.#tab.index];
    if (!this.#tab || !before) return;
    this.#tab.left -= given;
    this.pieces[this.#tab.index] = { ...before, width: before.width - given };
  }
  /** Adds a tab to a line that starts `indent` points from the edge its stops count from. */
  addTab({ start, end, run }: Token, indent: number): void {
    const interval = styleValue(run.style, Specifier.DefaultTabInterval),
      stop = nextTabStop({ tabs: run.tabs, tabInterval: interval }, indent + this.width),
      width = stop.location - indent - this.width,
      share = tabShare(stop);
    this.#tab = share ? { index: this.pieces.length, share, left: width } : undefined;
    this.pieces.push({ start, end, run, text: TAB, width, tab: true });
    this.width += width;
    this.trailing += width;
  }
  finish(end: number, fallback: CtFont | undefined): TextLine {
    const range = { start: this.start, length: end - this.start };
    return lineOf(this.pieces, range, this.trailing, fallback);
  }
}
