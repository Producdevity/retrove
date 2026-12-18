import { cssColor } from "../layer-colors";
import type { EmitterSpec, Particle } from "./emitter-simulation";
import type { PainterGraphics, Sprite } from "./layer-painters";

export type ParticleOrder = "unordered" | "oldestFirst" | "oldestLast";
export interface ParticleOptions {
  readonly additive: boolean;
  readonly order: ParticleOrder;
}
/** Tints are rounded to this many steps per channel so sprites can be reused. */
const TINT_STEPS = 16;
const ALPHA = 3;
const HALF = 0.5;
const sprites = new WeakMap<Sprite, Map<string, HTMLCanvasElement>>();

function sprite(
  surface: HTMLCanvasElement,
  image: Sprite,
  [red, green, blue]: readonly number[],
): HTMLCanvasElement | undefined {
  const quantized = [red, green, blue].map(
    (value) => Math.round((value ?? 1) * TINT_STEPS) / TINT_STEPS,
  );
  const key = quantized.join(",");
  const cache = sprites.get(image) ?? new Map<string, HTMLCanvasElement>();
  sprites.set(image, cache);
  const known = cache.get(key);
  if (known) return known;
  const canvas = surface.ownerDocument.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const pixels = context.createImageData(image.width, image.height);
  pixels.data.set(image.rgba);
  context.putImageData(pixels, 0, 0);
  if (quantized.some((value) => value < 1)) {
    const mask = surface.ownerDocument.createElement("canvas");
    mask.width = image.width;
    mask.height = image.height;
    mask.getContext("2d")?.drawImage(canvas, 0, 0);
    const [r = 1, g = 1, b = 1] = quantized;
    context.globalCompositeOperation = "multiply";
    context.fillStyle = cssColor([r, g, b, 1]);
    context.fillRect(0, 0, image.width, image.height);
    context.globalCompositeOperation = "destination-in";
    context.drawImage(mask, 0, 0);
  }
  cache.set(key, canvas);
  return canvas;
}

/** Draws each particle's cell picture, centred on it, turned and scaled and faded to its own values. */
export function drawParticles(
  graphics: PainterGraphics | undefined,
  context: CanvasRenderingContext2D,
  spec: EmitterSpec,
  particles: readonly Particle[],
  { additive, order }: ParticleOptions,
): void {
  if (!graphics) return;
  const sorted =
    order === "unordered"
      ? particles
      : particles.toSorted((a, b) => (order === "oldestFirst" ? a.born - b.born : b.born - a.born));
  context.save();
  if (additive) context.globalCompositeOperation = "lighter";
  for (const particle of sorted) {
    const cell = spec.cells[particle.cell];
    const image = cell?.contents ? graphics.pixels(cell.contents) : null;
    const source = image ? sprite(context.canvas, image, particle.color) : undefined;
    if (!cell || !image || !source) continue;
    const width = (image.width / cell.contentsScale) * particle.scale;
    const height = (image.height / cell.contentsScale) * particle.scale;
    context.save();
    context.globalAlpha *= particle.color[ALPHA];
    context.translate(particle.x, particle.y);
    context.rotate(particle.rotation);
    context.drawImage(source, -width * HALF, -height * HALF, width, height);
    context.restore();
  }
  context.restore();
}
