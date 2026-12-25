import { FrameMetricLimit } from "../../runtime/diagnostics/frame-metrics";
import { DISPLAY_INTERVAL_MS } from "../../runtime/ios/uikit/application/display-refresh";

const WIDTH = 240;
const HEIGHT = 48;
const LONGEST_MS = 50;
const MAXIMUM_SCALE = 2;
const LABEL_FONT = "500 8px ui-monospace, Menlo, monospace";
const BAR_GAP = 0.5;
const LABEL_WIDTH = 38;
const LABEL_DROP = 3;
const Colour = { Bar: "#5a8bff", Guide: "rgb(233 237 243 / 28%)", Label: "#a3a9b7" } as const;
/** The frame times of 60 and 30 frames a second. */
const GUIDES = [
  { milliseconds: DISPLAY_INTERVAL_MS, label: "16.7 ms" },
  { milliseconds: DISPLAY_INTERVAL_MS + DISPLAY_INTERVAL_MS, label: "33.3 ms" },
] as const;

/** One bar for each of the last frames, as high as the time it took. */
export class FrameGraph {
  readonly #context: CanvasRenderingContext2D | null;
  constructor(canvas: HTMLCanvasElement) {
    const scale = Math.min(MAXIMUM_SCALE, devicePixelRatio);
    canvas.width = WIDTH * scale;
    canvas.height = HEIGHT * scale;
    canvas.style.width = `${WIDTH}px`;
    canvas.style.height = `${HEIGHT}px`;
    this.#context = canvas.getContext("2d");
    this.#context?.scale(scale, scale);
  }
  draw(frames: readonly number[]): void {
    const context = this.#context;
    if (!context) return;
    const top = (milliseconds: number): number =>
      HEIGHT * (1 - Math.min(milliseconds, LONGEST_MS) / LONGEST_MS);
    const step = (WIDTH - LABEL_WIDTH) / FrameMetricLimit.Samples,
      first = FrameMetricLimit.Samples - frames.length;
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.fillStyle = Colour.Bar;
    context.beginPath();
    for (const [index, milliseconds] of frames.entries()) {
      const y = top(milliseconds);
      context.rect(LABEL_WIDTH + (first + index) * step, y, step - BAR_GAP, HEIGHT - y);
    }
    context.fill();
    context.font = LABEL_FONT;
    for (const { milliseconds, label } of GUIDES) {
      const y = Math.round(top(milliseconds));
      context.fillStyle = Colour.Guide;
      context.fillRect(LABEL_WIDTH, y, WIDTH - LABEL_WIDTH, 1);
      context.fillStyle = Colour.Label;
      context.fillText(label, 0, y + LABEL_DROP);
    }
  }
}
