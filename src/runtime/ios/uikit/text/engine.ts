import { MAX_TEXT_EXTENT } from "../label-drawing";
import type { Fonts } from "../fonts";
import type { UIKitHost } from "../host";
import { AttributedText, type Attributes } from "./attributed-model";
import type { AttributedStrings } from "./attributed-string";
import { drawLines, measureWith } from "./drawing";
import { LineBreak } from "../text-layout";
import { layoutAttributed, layoutSize, type Line } from "./layout";
import type { TextStyles } from "./styles";
import { styledRuns } from "./styling";

export type Canvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type CurrentContext = (draw: (context: Canvas) => void) => boolean;
export const StringOption = { LineFragmentOrigin: 1, TruncatesLastVisibleLine: 32 } as const;
export const UNBOUNDED = MAX_TEXT_EXTENT;

export interface TextDrawingHost {
  readonly host: UIKitHost;
  readonly fonts: Fonts;
  readonly styles: TextStyles;
  readonly strings: AttributedStrings;
  readonly current: CurrentContext | undefined;
  readonly document: Document | undefined;
}
export interface Measured {
  readonly width: number;
  readonly height: number;
}

/** Lays out, measures and draws attributed text. */
export class TextEngine {
  private canvas: Canvas | undefined;
  constructor(private readonly deps: TextDrawingHost) {}

  private measuring(): Canvas {
    this.canvas ??= this.deps.document?.createElement("canvas").getContext("2d") ?? undefined;
    if (!this.canvas) throw new Error("UIKit text measurement requires a browser canvas.");
    return this.canvas;
  }
  private async lines(
    model: AttributedText,
    width: number,
    options: number,
    height: number,
  ): Promise<Line[]> {
    const { host, fonts, styles } = this.deps;
    const wrap = Boolean(options & StringOption.LineFragmentOrigin) && width < UNBOUNDED;
    const runs = await styledRuns(host, fonts, styles, model),
      measure = measureWith(this.measuring());
    const layout = (maximumLines: number, truncation?: number) =>
      layoutAttributed(
        model.text,
        runs,
        { width: wrap ? width : UNBOUNDED, maximumLines, truncation },
        measure,
      );
    const lines = layout(options & StringOption.LineFragmentOrigin ? 0 : 1);
    // Text drawn at a point aligns within its own width.
    if (!wrap && width >= UNBOUNDED) return lines.map((line) => ({ ...line, alignment: 0 }));
    if (!(options & StringOption.TruncatesLastVisibleLine) || height >= UNBOUNDED) return lines;
    const fitting = lines.filter((line) => line.top + line.height <= height).length;
    if (fitting >= lines.length) return lines;
    return layout(Math.max(1, fitting), LineBreak.Tail);
  }
  async measure(
    model: AttributedText,
    width: number,
    height: number,
    options: number,
  ): Promise<Measured> {
    const lines = await this.lines(model, width, options, height);
    const [measured, total] = layoutSize(lines);
    return { width: Math.min(width, measured), height: total };
  }
  async draw(
    model: AttributedText,
    x: number,
    y: number,
    width: number,
    height: number,
    options: number,
  ): Promise<void> {
    const lines = await this.lines(model, width, options, height);
    this.deps.current?.((context) => {
      context.save();
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
      drawLines(context, lines, x, y, width);
      context.restore();
    });
  }
  /** Runs `use` on a model of `text` with `attributes`, releasing the attribute values after. */
  async withModel<T>(
    text: string,
    attributes: Attributes | undefined,
    use: (model: AttributedText) => Promise<T>,
  ): Promise<T> {
    const { host, strings } = this.deps;
    const model = new AttributedText({ retain: (pointer) => host.retain(pointer) });
    model.assign(text, attributes);
    try {
      return await use(model);
    } finally {
      model.clear();
      await strings.release(model);
    }
  }
}
