import { add, compare, maximum, minimum, multiply, subtract } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { canvasContext } from "../frames/pixels";
import type { Canvas2D } from "../frames/pixels";
import type { Picture } from "../frames/picture";
import type { TimedPicture } from "../frames/timeline-frames";
import type { VideoMedia } from "../timeline/library";
import { endOf, intersection } from "../timeline/timeline";
import type { Span, Timeline } from "../timeline/timeline";
import type { CompositionPlan, InstructionPlan } from "./plans";
import { valuesAt } from "./ramps";
import { ShownFrames } from "./shown-frames";

/** The pictures of a video track that a composition can use. */
export interface VideoLayer {
  readonly id: number;
  readonly parts: Timeline<VideoMedia>;
}
type Shown = Awaited<ReturnType<ShownFrames["at"]>>;

/** How many whole frames fit before a time. */
const framesBefore = (time: Time, frame: Time): number =>
  Number((time.value * BigInt(frame.timescale)) / (frame.value * BigInt(time.timescale)));

/** Draws the pictures of a video composition one after the other. */
export class Compositor {
  readonly #tracks: ReadonlyMap<number, ShownFrames>;
  readonly #context: Canvas2D;
  readonly #span: Span | undefined;
  #index = 0;
  constructor(
    private readonly plan: CompositionPlan,
    layers: readonly VideoLayer[],
    span: Span,
  ) {
    const { size, instructions, frame } = plan,
      first = instructions[0]?.span.start ?? span.start,
      last = instructions.at(-1);
    this.#span =
      last && intersection(span, { start: first, duration: subtract(endOf(last.span), first) });
    this.#context = canvasContext(Math.round(size.width), Math.round(size.height));
    this.#tracks = new Map(layers.map(({ id, parts }) => [id, new ShownFrames(parts, span)]));
    if (this.#span) this.#index = framesBefore(this.#span.start, frame);
  }

  /** The next picture, which is valid until the one after it is asked for. */
  async next(): Promise<TimedPicture | undefined> {
    const { frame, instructions, size } = this.plan,
      span = this.#span;
    if (!span) return undefined;
    const begins = multiply(frame, this.#index),
      start = maximum(begins, span.start),
      end = minimum(add(begins, frame), endOf(span));
    if (compare(start, end) >= 0) return undefined;
    this.#index++;
    const instruction = instructions.findLast((entry) => compare(entry.span.start, start) <= 0);
    if (instruction) await this.#draw(instruction, start);
    const picture: Picture = {
      source: this.#context.canvas,
      width: Math.round(size.width),
      height: Math.round(size.height),
      close: () => undefined,
    };
    return { picture, presentation: start, duration: subtract(end, start) };
  }
  close(): void {
    for (const track of this.#tracks.values()) track.close();
  }

  async #draw({ background, layers }: InstructionPlan, time: Time): Promise<void> {
    const pictures: { layer: InstructionPlan["layers"][number]; shown: Shown }[] = [];
    // The first layer is on top, so it is drawn last.
    for (const layer of layers.toReversed())
      pictures.push({ layer, shown: await this.#tracks.get(layer.track)?.at(time) });
    const context = this.#context,
      { width, height } = context.canvas;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.clearRect(0, 0, width, height);
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    for (const { layer, shown } of pictures) if (shown) this.#place(layer, shown, time);
  }
  #place(
    { opacity, transform, crop }: InstructionPlan["layers"][number],
    shown: NonNullable<Shown>,
    time: Time,
  ): void {
    const context = this.#context,
      [alpha = 1] = valuesAt(opacity, time) ?? [],
      [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = valuesAt(transform, time) ?? [],
      cropped = valuesAt(crop, time);
    if (alpha <= 0) return;
    context.save();
    context.globalAlpha = Math.min(1, alpha);
    context.setTransform(a, b, c, d, tx, ty);
    if (cropped) {
      const [x = 0, y = 0, width = 0, height = 0] = cropped;
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
    }
    context.drawImage(shown.picture.source, 0, 0, shown.width, shown.height);
    context.restore();
  }
}
