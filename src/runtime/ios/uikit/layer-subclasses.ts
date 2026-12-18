import type { UIKitHost } from "./host";
import {
  installStoredProperties,
  layerExtras,
  type ExtrasState,
  type StoredProperties,
} from "./layer-extras";
import { doubleBits, floatFromBits } from "../abi/scalars";

const GRADIENT_CLASS = "CAGradientLayer";
const SCROLL_CLASS = "CAScrollLayer";
const TILED_CLASS = "CATiledLayer";
const TRANSFORM_CLASS = "CATransformLayer";
const AXIAL = "axial";
const SCROLL_BOTH = "both";
const DEFAULT_TILE = 256;
const FADE_DURATION = 0.25;
const HALF = 0.5;
const RECT_FLOATS = 4;
const GRADIENT_START = [HALF, 0] as const;
const GRADIENT_END = [HALF, 1] as const;

const GRADIENT: StoredProperties = {
  numbers: [
    ["startPoint", "setStartPoint:", GRADIENT_START],
    ["endPoint", "setEndPoint:", GRADIENT_END],
  ],
  texts: [["type", "setType:", AXIAL]],
  objects: [
    ["colors", "setColors:"],
    ["locations", "setLocations:"],
  ],
};
const TILED: StoredProperties = {
  numbers: [["tileSize", "setTileSize:", [DEFAULT_TILE, DEFAULT_TILE]]],
};
const SCROLL: StoredProperties = { texts: [["scrollMode", "setScrollMode:", SCROLL_BOTH]] };

interface SubclassHost extends Pick<
  UIKitHost,
  "hostClass" | "method" | "structure" | "write" | "text" | "string" | "retain" | "release" | "send"
> {
  view(pointer: number): ExtrasState & { bounds: number[] };
  retainGraphics(pointer: number): void;
  releaseGraphics(pointer: number): Promise<void>;
  changed(pointer: number): void;
}

/**
 * The layer subclasses that only hold values: the app can set and read them back, but the
 * gradient, tiling and scrolling are not drawn.
 */
export function installLayerSubclasses(host: SubclassHost): void {
  for (const name of [GRADIENT_CLASS, SCROLL_CLASS, TILED_CLASS, TRANSFORM_CLASS])
    host.hostClass(name, "CALayer");
  installStoredProperties(host, GRADIENT_CLASS, GRADIENT);
  installStoredProperties(host, TILED_CLASS, TILED);
  installStoredProperties(host, SCROLL_CLASS, SCROLL);
  const levels = (self: number, key: string, initial: number) =>
    layerExtras(host.view(self)).numbers.get(key)?.[0] ?? initial;
  for (const [getter, setter, initial] of [
    ["levelsOfDetail", "setLevelsOfDetail:", 1],
    ["levelsOfDetailBias", "setLevelsOfDetailBias:", 0],
  ] as const) {
    host.method(TILED_CLASS, false, getter, (self) => levels(self, getter, initial));
    host.method(TILED_CLASS, false, setter, (self, args) => {
      layerExtras(host.view(self)).numbers.set(getter, [args(0)]);
    });
  }
  host.method(TILED_CLASS, true, "fadeDuration", () => doubleBits(FADE_DURATION));
  installScrolling(host);
}

/** CAScrollLayer moves its content by changing the origin of its bounds. */
function installScrolling(host: SubclassHost): void {
  host.method(SCROLL_CLASS, false, "scrollToPoint:", (self, args) => {
    const state = host.view(self);
    state.bounds[0] = floatFromBits(args(0));
    state.bounds[1] = floatFromBits(args(1));
    host.changed(self);
  });
  host.method(SCROLL_CLASS, false, "scrollToRect:", (self, args) => {
    const bounds = host.view(self).bounds;
    const [x = 0, y = 0, width = 0, height = 0] = Array.from({ length: RECT_FLOATS }, (_, index) =>
      floatFromBits(args(index)),
    );
    const [left = 0, top = 0, visibleWidth = 0, visibleHeight = 0] = bounds;
    const shift = (origin: number, size: number, target: number, extent: number) =>
      target < origin ? target : target + extent > origin + size ? target + extent - size : origin;
    bounds[0] = shift(left, visibleWidth, x, width);
    bounds[1] = shift(top, visibleHeight, y, height);
    host.changed(self);
  });
}
