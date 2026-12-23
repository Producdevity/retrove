import type { SpriteKitParts } from "../../spritekit/install";
import { Bounds, Matrix } from "../../spritekit/nodes/matrix";
import { toRoot } from "../../spritekit/nodes/geometry";
import type {
  Box,
  EffectContent,
  FilteredContent,
  NodeState,
  SceneContent,
} from "../../spritekit/nodes/node-state";
import { takePixels, type ViewSurface } from "../../spritekit/render/surface";
import type { TexturePixels } from "../../spritekit/textures/pixels";
import { placeScene, type Extent } from "../../spritekit/view/scene-space";
import { Key } from "../effects/inputs";
import { heightOf, widthOf } from "../image/area";
import { filterInputs } from "../objects/filter-values";
import type { Filters, FilterSetting } from "../objects/filters";
import { ContentRecord, sameSetting } from "./content-record";
import { pictureOf, pixelsOf, type FilterRunner } from "./filter-runner";
import { develop } from "./recipe-pass";

/** How far outside a view, in points, content still matters to what a filter shows in it. */
const MARGIN = 64;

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
/** What a node's filtered picture was made from. */
class Origin {
  readonly content = new ContentRecord();
  setting: FilterSetting | undefined;
  centered = false;
  /** Counts the pictures begun, because another one can begin while a filter waits. */
  begun = 0;
  /** The node shows the picture begun last. */
  valid = false;
  /** Gives back what the shown picture takes. */
  release: (() => void) | undefined;
}

function show(
  node: NodeState,
  origin: Origin,
  filtered: FilteredContent | undefined,
  release?: () => void,
): void {
  const effect = effectOf(node);
  origin.release?.();
  origin.release = release;
  origin.valid = true;
  if (effect) effect.filtered = filtered;
}

/** The filters of SKEffectNodes, whose output stands in for what the nodes contain. */
export class EffectFilters {
  readonly filters = new Map<number, number>();
  readonly #origins = new WeakMap<NodeState, Origin>();

  constructor(
    private readonly runner: FilterRunner,
    private readonly settings: Pick<Filters, "setting">,
    private readonly parts: SpriteKitParts,
  ) {}

  drop(node: NodeState): void {
    const origin = this.#origins.get(node);
    if (origin) show(node, origin, undefined);
    this.#origins.delete(node);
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
    const origin = this.#origins.get(node) ?? new Origin();
    this.#origins.set(node, origin);
    const setting = await this.settings.setting(filter);
    const input = await surface.content(node, box, (content) => {
      const { device, draw } = content,
        repeated = origin.content.repeats(content, node, box);
      if (repeated && origin.valid && holds(origin, setting, effect)) return undefined;
      Object.assign(origin, { setting, centered: effect.centerFilter, valid: false });
      origin.begun++;
      const recipe = setting?.definition.recipe?.(filterInputs(setting.values));
      if (!recipe) return takePixels(device, draw());
      const pixels = develop(device, draw(), recipe);
      show(node, origin, { pixels, box }, () => device.targets.release(pixels));
      return undefined;
    });
    if (!input) return;
    const { begun } = origin,
      filtered = await this.#picture(effect, filter, box, input),
      release = () => filtered?.pixels.dispose();
    // The app may have replaced the filter or drawn the node elsewhere in the meantime.
    if (this.#origins.get(node) === origin && origin.begun === begun)
      show(node, origin, filtered, release);
    else release();
  }
  /** What the filter makes of the content of a node; undefined when it gives nothing. */
  async #picture(
    { centerFilter }: Effect,
    filter: number,
    [x, y, width, height]: Box,
    input: TexturePixels,
  ): Promise<(FilteredContent & { readonly pixels: TexturePixels }) | undefined> {
    const picture = pictureOf(input);
    if (!picture) return undefined;
    if (centerFilter) await this.runner.center(filter, picture.extent);
    const raster = await this.runner.run(filter, [[Key.Image, picture]]);
    if (!raster) return undefined;
    const across = width / input.width,
      up = height / input.height,
      { area } = raster;
    return {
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
/**
 * Whether the filter would do what it did. An app's own filter cannot tell, so only rasterized
 * nodes keep its picture.
 */
function holds(
  { setting: last, centered }: Origin,
  setting: FilterSetting | undefined,
  { centerFilter, rasterize }: Effect,
): boolean {
  if (centered !== centerFilter) return false;
  if (!last || !setting) return last === setting && rasterize;
  // The node sets the image, and the center from the size of its content.
  return sameSetting(last, setting, centerFilter ? [Key.Image, Key.Center] : [Key.Image]);
}
