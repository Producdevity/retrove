import { BlendMode } from "../constants";
import type { Matrix } from "../nodes/matrix";
import type {
  EffectContent,
  FilteredContent,
  LabelContent,
  NodeState,
  ShapeContent,
} from "../nodes/node-state";
import type { EmitterContent } from "../particles/emitter";
import type { DrawItem, DrawList } from "./draw-list";
import type { Rasterizer } from "./rasters";
import { placeCorners, SpritePainter } from "./sprite-painter";

/** Turns node trees into lists of rectangles. */
export class Painter {
  readonly #sprites = new SpritePainter();
  constructor(
    private readonly rasterizer: Rasterizer,
    /** Pixels per unit of the outermost matrix. */
    private readonly pixelScale: number,
  ) {}

  /** Adds everything below a node, whose own coordinates are `world`. */
  paintInside(list: DrawList, node: NodeState, world: Matrix): void {
    node.world.copy(world);
    this.#children(list, node, 0, 1);
  }
  /** Adds a node and everything below it. `z` and `alpha` are what its parents add up to. */
  paint(list: DrawList, node: NodeState, outer: Matrix, z: number, alpha: number): void {
    const opacity = alpha * node.alpha;
    if (node.hidden || opacity <= 0 || node.xScale === 0 || node.yScale === 0) return;
    node.placeIn(outer, node.world);
    const depth = z + node.z,
      { content } = node;
    switch (content?.kind) {
      case "sprite":
        this.#sprites.paint(list, node.world, content, depth, opacity);
        break;
      case "label":
        this.#label(list, node.world, content, depth, opacity);
        break;
      case "shape":
        this.#shape(list, node.world, content, depth, opacity);
        break;
      case "crop":
        if (content.mask) return this.#crop(list, node, content.mask, depth, opacity);
        break;
      case "emitter":
        this.#particles(list, node, content, depth, opacity);
        break;
      case "effect":
      case "scene":
        if (content.enabled) return this.#effect(list, node, content, depth, opacity);
        break;
    }
    this.#children(list, node, depth, opacity);
  }
  #children(list: DrawList, node: NodeState, z: number, alpha: number): void {
    for (const child of node.children) this.paint(list, child, node.world, z, alpha);
  }
  #crop(list: DrawList, node: NodeState, mask: NodeState, z: number, alpha: number): void {
    const content = list.inner(),
      shape = list.inner();
    this.paint(shape, mask, node.world, 0, 1);
    this.#children(content, node, 0, alpha);
    if (content.length)
      list.add(z, BlendMode.Alpha, undefined).group = { list: content, mask: shape };
  }
  #effect(
    list: DrawList,
    node: NodeState,
    { blendMode, filtered }: Pick<EffectContent, "blendMode" | "filtered">,
    z: number,
    alpha: number,
  ): void {
    if (filtered) {
      addRaster(list, node.world, filtered, z, blendMode).setColor(1, 1, 1, alpha);
      return;
    }
    const content = list.inner();
    this.#children(content, node, 0, 1);
    if (!content.length) return;
    const item = list.add(z, blendMode, undefined);
    item.group = { list: content, mask: undefined };
    item.setColor(1, 1, 1, alpha);
  }

  /** Particles from the newest to the oldest, inside the emitter or the node it targets. */
  #particles(
    list: DrawList,
    node: NodeState,
    { particles, target }: EmitterContent,
    z: number,
    alpha: number,
  ): void {
    const world = target ? placeInTree(target) : node.world,
      depth = target ? totalHeight(target) : z,
      opacity = target ? totalAlpha(target) : alpha;
    for (let index = particles.length - 1; index >= 0; index--) {
      const particle = particles[index];
      if (particle) this.paint(list, particle.node, world, depth, opacity);
    }
  }

  #label(list: DrawList, world: Matrix, label: LabelContent, z: number, alpha: number): void {
    const raster = this.rasterizer.label(label);
    if (!raster) return;
    const item = addRaster(list, world, raster, z, label.blendMode);
    const { fontColor, color, blendFactor } = label,
      [, , , opacity] = fontColor;
    item.setBlend(fontColor, color ?? fontColor, blendFactor, opacity * alpha);
  }
  #shape(list: DrawList, world: Matrix, shape: ShapeContent, z: number, alpha: number): void {
    const { a, b, c, d } = world;
    const scale = Math.max(Math.hypot(a, b), Math.hypot(c, d)) * this.pixelScale;
    const raster = this.rasterizer.shape(shape, scale);
    if (raster) addRaster(list, world, raster, z, shape.blendMode).setColor(1, 1, 1, alpha);
  }
}

/** The transform of a node that may not have been placed in this pass yet; its root has been. */
function placeInTree(node: NodeState): Matrix {
  return node.parent ? node.placeIn(placeInTree(node.parent), node.world) : node.world;
}
const totalHeight = ({ parent, z }: NodeState): number => (parent ? totalHeight(parent) : 0) + z;
const totalAlpha = ({ parent, alpha }: NodeState): number =>
  (parent ? totalAlpha(parent) : 1) * alpha;
function addRaster(
  list: DrawList,
  world: Matrix,
  { pixels, box: [x, y, width, height] }: FilteredContent,
  z: number,
  blend: number,
): DrawItem {
  const item = list.add(z, blend, pixels);
  placeCorners(item, world, x, y, x + width, y + height);
  return item;
}
