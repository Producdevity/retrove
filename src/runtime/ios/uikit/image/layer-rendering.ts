import type { RasterContext } from "../../../graphics/core-graphics/bitmap-context";
import { floatFromBits } from "../../abi/scalars";
import type { Rectangle } from "../host";
import { nodeContent, paintNode } from "./image-node-paint";
import type { ImageStore } from "./image-store";
import type { ImagesHost } from "./image-types";

type Step = (canvas: RasterContext) => void;

/** The steps that draw a view or layer with everything inside it, in its own coordinates. */
async function drawingSteps(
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
    state.needsDisplay = pending;
    steps.push((canvas) => canvas.drawImage(node, x, y, width, height));
  }
  if (state.layer) steps.push(...(await drawingSteps(host, store, frame, state.layer)));
  const children = state.children.toSorted(
    (a, b) => (host.data(a).zPosition ?? 0) - (host.data(b).zPosition ?? 0),
  );
  for (const child of children) {
    const point = (at: [number, number]) => host.convertPoint?.(at, child, view) ?? at;
    const [left, top] = point([0, 0]),
      [rightX, rightY] = point([1, 0]),
      [downX, downY] = point([0, 1]);
    const inner = await drawingSteps(host, store, frame, child);
    if (!inner.length) continue;
    steps.push((canvas) => {
      canvas.save();
      canvas.transform(rightX - left, rightY - top, downX - left, downY - top, left, top);
    });
    steps.push(...inner, (canvas) => canvas.restore());
  }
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
