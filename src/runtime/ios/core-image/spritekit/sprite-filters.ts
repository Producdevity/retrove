import { Argument } from "../../objc/host";
import { doubleFromBits, floatBits } from "../../abi/scalars";
import { callImplementation } from "../../objc/registrars";
import { SkClass } from "../../spritekit/constants";
import type { SpriteKitParts } from "../../spritekit/install";
import { Bounds, Matrix } from "../../spritekit/nodes/matrix";
import { toRoot } from "../../spritekit/nodes/geometry";
import type { Box, EffectContent, NodeState, SceneContent } from "../../spritekit/nodes/node-state";
import type { ViewSurface } from "../../spritekit/render/surface";
import { TexturePixels } from "../../spritekit/textures/pixels";
import { placeScene, type Extent } from "../../spritekit/view/scene-space";
import { Key } from "../effects/inputs";
import { areaOf, heightOf, isBounded, widthOf, type Area } from "../image/area";
import { PIXEL_CENTER, type Picture, type Raster } from "../image/raster";
import { pixelPicture, straightBytes } from "../image/sources";
import { drawnPixels } from "../objects/contexts";
import type { CoreImage } from "../objects/host";
import { textureShot } from "./texture-shot";

/** How far outside a view, in points, content still matters to what a filter shows in it. */
const MARGIN = 64;

const pixelsOf = (raster: Raster): TexturePixels =>
  TexturePixels.of({ width: raster.width, height: raster.height, rgba: straightBytes(raster) });
const pictureOf = ({ image, premultiplied }: TexturePixels): Picture | undefined =>
  image && pixelPicture(image, premultiplied);

/** Runs a CIFilter of the app on pictures. */
class FilterRunner {
  constructor(readonly ci: CoreImage) {}

  async set(filter: number, key: string, value: number): Promise<void> {
    const { host } = this.ci;
    await host.send(filter, "setValue:forKey:", [value, host.string(key)]);
  }
  /** Puts the center of a filter that has one in the middle of the picture. */
  async center(filter: number, { left, bottom, right, top }: Area): Promise<void> {
    const { host } = this.ci,
      keys = host.items(await host.object(filter, "inputKeys")).map((key) => host.text(key));
    if (keys.includes(Key.Center))
      await this.set(
        filter,
        Key.Center,
        this.ci.vector([(left + right) * PIXEL_CENTER, (bottom + top) * PIXEL_CENTER]),
      );
  }
  /** The output's pixels, as large as the first picture when the output has no end. */
  async run(
    filter: number,
    inputs: readonly (readonly [string, Picture])[],
  ): Promise<Raster | undefined> {
    for (const [key, picture] of inputs) await this.set(filter, key, this.ci.image(picture));
    const output = this.ci.images.get(await this.ci.host.object(filter, "outputImage")),
      input = inputs[0]?.[1];
    if (!output || !input) return undefined;
    return drawnPixels(output, isBounded(output.extent) ? output.extent : input.extent);
  }
}

type Effect = EffectContent | SceneContent;
const effectOf = ({ content }: NodeState): Effect | undefined =>
  content?.kind === "effect" || content?.kind === "scene" ? content : undefined;
const emits = (node: NodeState): boolean =>
  node.children.some((child) => child.content?.kind === "emitter" || emits(child));

/** The part of a node's coordinates a view shows, with a margin; undefined at zero scale. */
function visibleBox(node: NodeState, scene: SceneContent, extent: Extent): Box | undefined {
  const world = toRoot(node, placeScene(scene, extent, new Matrix())),
    inverse = new Matrix().invert(world),
    bounds = new Bounds();
  if (!inverse) return undefined;
  bounds.addRect(inverse, [
    -MARGIN,
    -MARGIN,
    extent.width + MARGIN + MARGIN,
    extent.height + MARGIN + MARGIN,
  ]);
  return bounds.rect();
}
function overlap([x, y, width, height]: Box, [left, bottom, across, up]: Box): Box | undefined {
  const right = Math.min(x + width, left + across),
    top = Math.min(y + height, bottom + up),
    from = [Math.max(x, left), Math.max(y, bottom)] as const;
  return right > from[0] && top > from[1]
    ? [from[0], from[1], right - from[0], top - from[1]]
    : undefined;
}
const sameBytes = (first: Uint8ClampedArray, second: Uint8ClampedArray): boolean =>
  first.length === second.length && first.every((value, at) => value === second[at]);

/** The filters of SKEffectNodes, whose output stands in for what the nodes contain. */
class EffectFilters {
  readonly filters = new Map<number, number>();
  /** What the filters of rasterized nodes were last given. */
  readonly #inputs = new WeakMap<NodeState, TexturePixels>();

  constructor(
    private readonly runner: FilterRunner,
    private readonly parts: SpriteKitParts,
  ) {}

  drop(node: NodeState): void {
    const effect = effectOf(node);
    effect?.filtered?.pixels.dispose();
    if (effect) effect.filtered = undefined;
    this.#inputs.delete(node);
  }
  /** Filters the nodes below `root`, the innermost first. */
  async apply(root: NodeState, surface: ViewSurface, extent: Extent | undefined): Promise<void> {
    const found: NodeState[] = [];
    const collect = (node: NodeState) => {
      if (node.hidden || node.alpha <= 0) return;
      for (const child of node.children) collect(child);
      if (effectOf(node)?.enabled && this.filters.has(node.pointer)) found.push(node);
    };
    collect(root);
    const { content } = root,
      scene = content?.kind === "scene" ? content : undefined;
    for (const node of found) {
      const visible = scene && extent ? visibleBox(node, scene, extent) : undefined,
        box = this.#box(node, visible);
      if (box) await this.#filter(node, box, surface);
      else this.drop(node);
    }
  }
  /** What of the node's content the filter gets. */
  #box(node: NodeState, visible: Box | undefined): Box | undefined {
    const { content } = node;
    if (content?.kind === "scene") {
      const { width, height, anchorX, anchorY } = content;
      return [-anchorX * width, -anchorY * height, width, height];
    }
    // Particles have no frame.
    if (visible && emits(node)) return visible;
    const box = this.parts.geometry.contentFrame(node);
    return box && visible ? overlap(box, visible) : box;
  }
  async #filter(node: NodeState, box: Box, surface: ViewSurface): Promise<void> {
    const effect = effectOf(node),
      filter = this.filters.get(node.pointer);
    if (!effect || !filter) return;
    const input = await surface.capture(node, box, true),
      picture = pictureOf(input),
      last = this.#inputs.get(node);
    if (!picture || !input.image) return;
    if (effect.rasterize && effect.filtered && last?.image)
      if (last.width === input.width && sameBytes(last.image.rgba, input.image.rgba)) return;
    if (effect.centerFilter) await this.runner.center(filter, picture.extent);
    const raster = await this.runner.run(filter, [[Key.Image, picture]]);
    this.drop(node);
    if (!raster) return;
    if (effect.rasterize) this.#inputs.set(node, input);
    const [x, y, width, height] = box,
      across = width / input.width,
      up = height / input.height,
      { area } = raster;
    effect.filtered = {
      pixels: pixelsOf(raster),
      box: [
        x + area.left * across,
        y + area.bottom * up,
        widthOf(area) * across,
        heightOf(area) * up,
      ],
    };
  }
}

function installEffects(ci: CoreImage, parts: SpriteKitParts, runner: FilterRunner): void {
  const { host } = ci,
    effects = new EffectFilters(runner, parts),
    { filters } = effects;
  const replace = async (self: number, filter: number) => {
    const old = filters.get(self);
    if (filter) filters.set(self, host.retain(filter));
    else filters.delete(self);
    if (old) await host.release(old);
    effects.drop(parts.store.of(self));
  };
  host.method(SkClass.Effect, false, "filter", (self) => filters.get(self) ?? 0);
  host.method(SkClass.Effect, false, "setFilter:", (self, args) =>
    replace(self, args(Argument.First)),
  );
  const copyNode = host.core.registry.lookup(host.classNamed(SkClass.Node), "copyWithZone:");
  host.method(SkClass.Effect, false, "copyWithZone:", async (self, args) => {
    const copy = Number(await callImplementation(copyNode, self, args)),
      filter = filters.get(self);
    if (filter && copy) {
      const own = await host.object(filter, "copy");
      await replace(copy, own);
      await host.release(own);
    }
    return copy;
  });
  host.method(SkClass.Effect, false, "dealloc", async (self) => {
    if (filters.has(self)) await replace(self, 0);
    await host.deallocAs(SkClass.Node, self);
  });
  host.core.late.bindings.filterNodes = async (roots, surface, extent) => {
    if (filters.size) for (const root of roots) await effects.apply(root, surface, extent);
  };
}

/** What SpriteKit does with Core Image: filtered nodes, textures and transitions. */
export function installSpriteFilters(ci: CoreImage): void {
  const { host } = ci,
    parts = host.core.late.bindings.spriteKit,
    runner = new FilterRunner(ci);
  if (!parts) return;
  installEffects(ci, parts, runner);
  host.method(SkClass.Texture, false, "textureByApplyingCIFilter:", async (self, args) => {
    const image = await parts.textures.load(parts.textures.of(self)),
      shot = textureShot(image, await image.pixels.load()),
      picture = pixelPicture(shot, image.pixels.premultiplied),
      raster = await runner.run(args(Argument.First), [[Key.Image, picture]]);
    return raster ? parts.maker.of(pixelsOf(raster), shot.width / image.width) : 0;
  });
  const number = (value: number) =>
    host.object(host.classNamed("NSNumber"), "numberWithFloat:", [floatBits(value)]);
  host.method(SkClass.Transition, true, "transitionWithCIFilter:duration:", (_cls, args) => {
    const filter = args(Argument.First);
    return parts.transitions.make({
      kind: "filter",
      duration: doubleFromBits(args(Argument.Second), args(Argument.Third)),
      filter: host.retain(filter),
      async blend(from, to, progress) {
        const [source, target] = [pictureOf(from), pictureOf(to)];
        if (!source || !target) return undefined;
        await runner.set(filter, Key.Time, await number(progress));
        const raster = await runner.run(filter, [
          [Key.Image, source],
          [Key.Target, target],
        ]);
        return raster && pixelsOf({ ...raster, area: areaOf(0, 0, raster.width, raster.height) });
      },
    });
  });
}
