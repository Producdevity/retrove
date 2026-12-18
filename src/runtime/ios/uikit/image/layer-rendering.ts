import type { RasterContext } from "../../../graphics/core-graphics/bitmap-context";
import { floatFromBits } from "../../abi/scalars";
import type { Rectangle } from "../host";
import { nodeContent, paintNode } from "./image-node-paint";
import type { ImageStore } from "./image-store";
import { context2d, type ImagesHost, type Replication } from "./image-types";
import { instanceMatrices, instanceTint, paintTinted, type Affine } from "./replica-paint";

export type Step = (canvas: RasterContext) => void;

/** The steps that draw `child` in the coordinates of its `parent`. */
export async function childSteps(
  host: ImagesHost,
  store: ImageStore,
  frame: (view: number) => number,
  parent: number,
  child: number,
): Promise<Step[]> {
  const point = (at: [number, number]) => host.convertPoint?.(at, child, parent) ?? at;
  const [left, top] = point([0, 0]),
    [rightX, rightY] = point([1, 0]),
    [downX, downY] = point([0, 1]);
  const inner = await drawingSteps(host, store, frame, child);
  if (!inner.length) return [];
  return [
    (canvas) => {
      canvas.save();
      canvas.transform(rightX - left, rightY - top, downX - left, downY - top, left, top);
    },
    ...inner,
    (canvas) => canvas.restore(),
  ];
}

/** The steps that draw a view or layer with everything inside it, in its own coordinates. */
export async function drawingSteps(
  host: ImagesHost,
  store: ImageStore,
  frame: (view: number) => number,
  view: number,
): Promise<Step[]> {
  const state = host.data(view);
  if (state.hidden || state.alpha <= 0) return [];
  const [x, y, width, height]: Rectangle = state.bounds;
  const steps: Step[] = [
    (canvas) => {
      canvas.save();
      canvas.globalAlpha *= state.alpha;
      if (!state.clipsToBounds && !state.masksToBounds) return;
      canvas.beginPath();
      canvas.rect(x, y, width, height);
      canvas.clip();
    },
  ];
  if (width > 0 && height > 0) {
    const scale = state.contentScaleFactor ? floatFromBits(state.contentScaleFactor) : 1;
    const node = store.pixelCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
    const pending = state.needsDisplay;
    await paintNode(
      host,
      store,
      node,
      view,
      state,
      nodeContent(host, store, frame(view), view, state),
    );
    const replication = host.layerDrawing?.(view)?.replication;
    if (replication) await paintReplicas(host, store, frame, view, replication, node);
    state.needsDisplay = pending;
    steps.push((canvas) => canvas.drawImage(node, x, y, width, height));
  }
  if (state.layer) steps.push(...(await drawingSteps(host, store, frame, state.layer)));
  const children = state.children.toSorted(
    (a, b) => (host.data(a).zPosition ?? 0) - (host.data(b).zPosition ?? 0),
  );
  for (const child of children) steps.push(...(await childSteps(host, store, frame, view, child)));
  steps.push((canvas) => canvas.restore());
  return steps;
}

/** CALayer's renderInContext:, which draws a layer tree into a Quartz context. */
export async function renderLayer(
  host: ImagesHost,
  store: ImageStore,
  frame: (view: number) => number,
  view: number,
  context: number,
): Promise<void> {
  const steps = await drawingSteps(host, store, frame, view);
  store.coreGraphics()?.paint(context, (canvas) => {
    for (const step of steps) step(canvas);
  });
}

const byDepth = (host: ImagesHost) => (a: number, b: number) =>
  (host.data(a).zPosition ?? 0) - (host.data(b).zPosition ?? 0);

/** Whether a sublayer of `state`, at any depth, has changed since it was drawn. */
export function subtreeDirty(host: ImagesHost, state: { children: number[] }): boolean {
  return state.children.some((child) => {
    const inner = host.data(child);
    return inner.needsDisplay || subtreeDirty(host, inner);
  });
}
function settle(host: ImagesHost, children: readonly number[]): void {
  for (const child of children) {
    const inner = host.data(child);
    inner.needsDisplay = false;
    settle(host, inner.children);
  }
}

/** Draws the instances of a replicator layer over its node: each repeats every sublayer. */
export async function paintReplicas(
  host: ImagesHost,
  store: ImageStore,
  frame: (view: number) => number,
  view: number,
  replication: Replication,
  node: HTMLCanvasElement,
): Promise<void> {
  const state = host.data(view);
  const [bx, by, width, height] = state.bounds;
  const context = context2d(node);
  const scaleX = node.width / width,
    scaleY = node.height / height;
  const steps: Step[] = [];
  for (const child of state.children.toSorted(byDepth(host)))
    steps.push(...(await childSteps(host, store, frame, view, child)));
  const place = (target: CanvasRenderingContext2D, matrix: Affine) => {
    target.setTransform(scaleX, 0, 0, scaleY, -bx * scaleX, -by * scaleY);
    target.transform(...matrix);
  };
  instanceMatrices(replication).forEach((matrix, index) => {
    const draw = (target: CanvasRenderingContext2D) => {
      place(target, matrix);
      for (const step of steps) step(target);
    };
    const tint = instanceTint(replication, index);
    if (tint) paintTinted(store, context, node, tint, draw);
    else {
      context.save();
      draw(context);
      context.restore();
    }
  });
  settle(host, state.children);
}
