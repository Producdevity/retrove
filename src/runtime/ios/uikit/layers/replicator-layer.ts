import { doubleBits, doubleFromBits } from "../../abi/scalars";
import { flatten3D, IDENTITY3D } from "../../../graphics/core-graphics/transform3d";
import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { layerExtras, type StoredProperties } from "../layer-extras";
import type { Replication } from "../image/image-types";
import { DEFAULT_ANCHOR } from "../touch/view-data";
import { installDrawingLayer, type DrawingLayerHost } from "./drawing-layer";
import type { LayerPainter, PaintHost } from "./layer-painters";
import { storedGraphic, storedNumber, storedVector } from "./layer-values";

export const REPLICATOR_CLASS = "CAReplicatorLayer";
const COUNT = "instanceCount";
const DELAY = "instanceDelay";
const WHITE: RGBA = [1, 1, 1, 1];
const OFFSETS = [
  "instanceRedOffset",
  "instanceGreenOffset",
  "instanceBlueOffset",
  "instanceAlphaOffset",
] as const;

const PROPERTIES: StoredProperties = {
  numbers: [
    ["instanceTransform", "setInstanceTransform:", IDENTITY3D],
    ...OFFSETS.map(
      (name) => [name, `set${name.charAt(0).toUpperCase()}${name.slice(1)}:`, [0]] as const,
    ),
  ],
  flags: [["preservesDepth", "setPreservesDepth:", "preservesDepth", false]],
};

/** CAReplicatorLayer: the replicas are drawn by the compositor from these stored values. */
export function installReplicatorLayer(host: DrawingLayerHost): void {
  installDrawingLayer(host, {
    className: REPLICATOR_CLASS,
    properties: PROPERTIES,
    graphics: [["instanceColor", "setInstanceColor:"]],
    colors: [["instanceColor", "kCGColorWhite"]],
    initialize: (self) => {
      layerExtras(host.view(self)).numbers.set(COUNT, [1]);
    },
  });
  const extras = (self: number) => layerExtras(host.view(self));
  host.method(REPLICATOR_CLASS, false, COUNT, (self) => extras(self).numbers.get(COUNT)?.[0] ?? 1);
  host.method(REPLICATOR_CLASS, false, "setInstanceCount:", (self, args) => {
    extras(self).numbers.set(COUNT, [Math.max(0, args(0) | 0)]);
    host.view(self).needsDisplay = true;
  });
  host.method(REPLICATOR_CLASS, false, DELAY, (self) =>
    doubleBits(extras(self).numbers.get(DELAY)?.[0] ?? 0),
  );
  host.method(REPLICATOR_CLASS, false, "setInstanceDelay:", (self, args) => {
    extras(self).numbers.set(DELAY, [doubleFromBits(args(0), args(1))]);
  });
}

export function replicatorPainter(host: PaintHost): LayerPainter {
  return {
    probe: "setInstanceCount:",
    // The instances are drawn over the layer's node by the compositor, from `replication`.
    draw: () => undefined,
    replication(state): Replication {
      const [x, y, width, height] = state.bounds;
      const [anchorX, anchorY] = state.anchorPoint ?? DEFAULT_ANCHOR;
      const [red, green, blue, alpha] = OFFSETS.map((name) => storedNumber(state, name, 0));
      return {
        count: storedNumber(state, COUNT, 1),
        transform: flatten3D(storedVector(state, "instanceTransform", IDENTITY3D)),
        anchor: [x + width * anchorX, y + height * anchorY],
        color: host.graphics()?.colors.rgba(storedGraphic(state, "instanceColor")) ?? WHITE,
        colorStep: [red ?? 0, green ?? 0, blue ?? 0, alpha ?? 0],
      };
    },
  };
}
