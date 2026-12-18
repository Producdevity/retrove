import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { cssColor } from "../layer-colors";
import type { ImageStore } from "./image-store";
import { context2d, type Replication } from "./image-types";

export type Affine = readonly [number, number, number, number, number, number];
const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];
const OPAQUE_WHITE: RGBA = [1, 1, 1, 1];
const RGBA_CHANNELS = 4;
const AFFINE_VALUES = 6;
const OPAQUE = 1;

function multiply([a1, b1, c1, d1, e1, f1]: Affine, [a2, b2, c2, d2, e2, f2]: Affine): Affine {
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}
function affine(values: readonly number[]): Affine {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = values.slice(0, AFFINE_VALUES);
  return [a, b, c, d, e, f];
}

/** The matrix of each instance: the replicator's transform, turned about `anchor`, applied cumulatively. */
export function instanceMatrices({ count, transform, anchor }: Replication): Affine[] {
  const [x, y] = anchor;
  const step = multiply(multiply([1, 0, 0, 1, x, y], affine(transform)), [1, 0, 0, 1, -x, -y]);
  const matrices: Affine[] = [];
  let current = IDENTITY;
  for (let index = 0; index < count; index++) {
    matrices.push(current);
    current = multiply(current, step);
  }
  return matrices;
}

/** The multiplier color of an instance, or undefined when it leaves the picture unchanged. */
export function instanceTint({ color, colorStep }: Replication, index: number): RGBA | undefined {
  const tint = color.map((value, channel) =>
    Math.min(1, Math.max(0, value + (colorStep[channel] ?? 0) * index)),
  );
  const [red = 1, green = 1, blue = 1, alpha = 1] = tint;
  const same =
    tint.length === RGBA_CHANNELS && tint.every((value, at) => value === OPAQUE_WHITE[at]);
  return same ? undefined : [red, green, blue, alpha];
}

/** Draws with `draw` into a scratch canvas of `node`'s size, multiplies it by `tint` and composites it. */
export function paintTinted(
  store: ImageStore,
  context: CanvasRenderingContext2D,
  node: HTMLCanvasElement,
  tint: RGBA,
  draw: (target: CanvasRenderingContext2D) => void,
): void {
  const [red, green, blue, alpha] = tint;
  const layer = store.pixelCanvas(node.width, node.height);
  const target = context2d(layer);
  draw(target);
  const mask = store.pixelCanvas(node.width, node.height);
  context2d(mask).drawImage(layer, 0, 0);
  target.setTransform(1, 0, 0, 1, 0, 0);
  target.globalCompositeOperation = "multiply";
  target.fillStyle = cssColor([red, green, blue, OPAQUE]);
  target.fillRect(0, 0, node.width, node.height);
  target.globalCompositeOperation = "destination-in";
  target.drawImage(mask, 0, 0);
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha *= alpha;
  context.drawImage(layer, 0, 0);
  context.restore();
}
