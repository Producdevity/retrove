import type { CellStates } from "./emitter-cell";
import { installEmitterCell } from "./emitter-cell";
import { emitterPainter, installEmitterLayer } from "./emitter-layer";
import { LayerPainters, type PainterHost } from "./layer-painters";
import { installReplicatorLayer, replicatorPainter } from "./replicator-layer";
import { installShapeLayer, shapePainter } from "./shape-layer";
import { installTextLayer, textPainter, type TextDeps, type TextLayerHost } from "./text-layer";

export { CellStates } from "./emitter-cell";
export type { PainterHost } from "./layer-painters";
export type { TextDeps, TextLayerHost } from "./text-layer";

/** Registers the layer subclasses that draw themselves: shape, text, replicator and emitter. */
export function installDrawingLayers(host: TextLayerHost, cells: CellStates): void {
  installShapeLayer(host);
  installTextLayer(host);
  installReplicatorLayer(host);
  installEmitterLayer(host);
  installEmitterCell(host, cells);
}

/** What draws each of those layers into its node. */
export function createLayerPainters(
  host: PainterHost,
  cells: () => CellStates,
  text: () => TextDeps | undefined,
): LayerPainters {
  return new LayerPainters(host, [
    shapePainter(host),
    textPainter(host, text),
    replicatorPainter(host),
    emitterPainter(host, cells),
  ]);
}
