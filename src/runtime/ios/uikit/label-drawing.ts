import { GeometryField, WORD_BYTES, floatFromBits } from "../abi/scalars";
import { canvasFont, fontLineHeight, type Font, type Fonts } from "./fonts";
import type { Labels, LabelState } from "./label-state";
import { layoutText, TextAlignment } from "./text-layout";
import { layoutAttributed, layoutSize, type StyledRun } from "./text/layout";
import { drawLines, measureWith } from "./text/drawing";
import type { Rectangle, UIKitHost } from "./host";
import type { RasterContext } from "../../graphics/core-graphics/bitmap-context";

const FIT_ITERATIONS = 16;
const HALF = 2;
const COLOR_CHANNEL_MAX = 255;
const ColorField = { Red: 1, Green: 2, Blue: 3, Alpha: 4 } as const;
export const MAX_TEXT_EXTENT = 8192;
export class LabelDrawing {
  private context: CanvasRenderingContext2D | undefined;
  constructor(
    private readonly host: UIKitHost,
    private readonly labels: Labels,
    private readonly fonts: Fonts,
    private readonly attributed: ReadonlyMap<number, StyledRun[]> = new Map(),
  ) {}
  measure(
    text: string,
    font: Font,
    width: number,
    height: number,
    state: Pick<LabelState, "mode" | "lines">,
  ): [number, number] {
    const context = this.measurementContext();
    context.font = canvasFont(font);
    const measure = (value: string): number => context.measureText(value).width;
    const lines = layoutText(text, width, state.mode, state.lines, measure);
    return [
      Math.min(width, Math.max(0, ...lines.map(measure))),
      Math.min(height, lines.length * fontLineHeight(font)),
    ];
  }
  private measurementContext(): CanvasRenderingContext2D {
    const context = this.canvas();
    if (!context) throw new Error("UIKit text measurement requires a browser canvas.");
    return context;
  }
  private canvas(): CanvasRenderingContext2D | undefined {
    this.context ??= this.host.document?.createElement("canvas").getContext("2d") ?? undefined;
    return this.context;
  }
  /** The width of one run of text, or undefined where there is no canvas to measure with. */
  width(text: string, font: Font): number | undefined {
    const context = this.canvas();
    if (!context) return undefined;
    context.font = canvasFont(font);
    return context.measureText(text).width;
  }
  private fittedFont(context: RasterContext, state: LabelState, text: string, width: number): Font {
    const font = this.fonts.get(state.font);
    context.font = canvasFont(font);
    if (!state.adjusts || state.lines !== 1 || context.measureText(text).width <= width)
      return font;
    let low = Math.min(font.size, Math.max(1, state.minimumSize)),
      high = font.size;
    for (let iteration = 0; iteration < FIT_ITERATIONS; iteration++) {
      const size = (low + high) / HALF;
      context.font = canvasFont({ ...font, size });
      if (context.measureText(text).width <= width) low = size;
      else high = size;
    }
    return { ...font, size: low };
  }
  private color(pointer: number): string {
    if (!pointer) return "black";
    const channel = (field: number): number =>
      Math.min(1, Math.max(0, floatFromBits(this.host.read(pointer + field * WORD_BYTES))));
    return `rgba(${channel(ColorField.Red) * COLOR_CHANNEL_MAX},${channel(ColorField.Green) * COLOR_CHANNEL_MAX},${channel(ColorField.Blue) * COLOR_CHANNEL_MAX},${channel(ColorField.Alpha)})`;
  }
  draw(
    self: number,
    context: RasterContext,
    [x, y, width, height]: Rectangle = this.host.view(self).bounds,
  ): void {
    const state = this.labels.get(self);
    const text = state.text ? this.host.text(state.text) : "";
    if (!text || width <= 0 || height <= 0) return;
    const runs = this.attributed.get(self);
    if (runs) {
      this.drawRuns(context, text, runs, [x, y, width, height], state);
      return;
    }
    const font = this.fittedFont(context, state, text, width);
    context.save();
    try {
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
      context.font = canvasFont(font);
      const lineHeight = fontLineHeight(font);
      const lines = layoutText(
        text,
        width,
        state.mode,
        state.lines,
        (value) => context.measureText(value).width,
      );
      const offset =
        state.alignment === TextAlignment.Center
          ? width / HALF
          : state.alignment === TextAlignment.Right
            ? width
            : 0;
      context.textAlign =
        state.alignment === TextAlignment.Center
          ? "center"
          : state.alignment === TextAlignment.Right
            ? "right"
            : "left";
      context.textBaseline = "middle";
      const top = y + (height - Math.min(height, lines.length * lineHeight)) / HALF;
      const fill = (color: number, dx: number, dy: number) => {
        context.fillStyle = this.color(color);
        lines.forEach((line, index) =>
          context.fillText(
            line,
            x + offset + dx,
            top + index * lineHeight + lineHeight / HALF + dy,
          ),
        );
      };
      if (state.shadowColor) fill(state.shadowColor, ...state.shadowOffset);
      fill(
        state.highlighted && state.highlightedColor ? state.highlightedColor : state.color,
        0,
        0,
      );
    } finally {
      context.restore();
    }
  }
  private drawRuns(
    context: RasterContext,
    text: string,
    runs: StyledRun[],
    [x, y, width, height]: Rectangle,
    state: Pick<LabelState, "lines" | "mode">,
  ): void {
    const lines = layoutAttributed(
      text,
      runs,
      { width, maximumLines: state.lines, truncation: state.mode },
      measureWith(context),
    );
    const [, total] = layoutSize(lines);
    context.save();
    try {
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
      drawLines(context, lines, x, y + Math.max(0, (height - total) / HALF), width);
    } finally {
      context.restore();
    }
  }
  size(
    self: number,
    width = MAX_TEXT_EXTENT,
    height = MAX_TEXT_EXTENT,
    lines?: number,
  ): [number, number] {
    const state = { ...this.labels.get(self) };
    if (lines !== undefined) state.lines = lines;
    const runs = this.attributed.get(self);
    if (runs) {
      const lines = layoutAttributed(
        state.text ? this.host.text(state.text) : "",
        runs,
        { width, maximumLines: state.lines, truncation: state.mode },
        measureWith(this.measurementContext()),
      );
      const [measured, total] = layoutSize(lines);
      return [Math.min(width, measured), Math.min(height, total)];
    }
    return this.measure(
      state.text ? this.host.text(state.text) : "",
      this.fonts.get(state.font),
      width,
      height,
      state,
    );
  }
  fit(self: number): void {
    const [width, height] = this.size(self);
    const frame = this.host.view(self).frame;
    this.host.setFrame(self, [frame[GeometryField.X], frame[GeometryField.Y], width, height]);
  }
}
