import { EmitterContent } from "../particles/emitter";
import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import type { Segment } from "../../../graphics/core-graphics/paths";
import { catalogFont } from "../../uikit/font-catalog";
import { defaultFont, type Font } from "../../uikit/fonts";
import type { ActionRunner } from "../actions/runner";
import { BlendMode, HALF, HorizontalAlignment, ScaleMode, VerticalAlignment } from "../constants";
import type { BodyState } from "../physics/body";
import type { PhysicsWorld } from "../physics/physics-world";
import type { Raster } from "../render/rasters";
import type { RenderTarget } from "../render/targets";
import type { TexturePixels } from "../textures/pixels";
import type { TextureState } from "../textures/store";
import type { ViewState } from "../view/view-state";
import { Matrix } from "./matrix";

export type Box = [number, number, number, number];
const UNIT_BOX: Readonly<Box> = [0, 0, 1, 1];
const DEFAULT_FONT = "HelveticaNeue-UltraLight";
const DEFAULT_FONT_SIZE = 32;
const SCENE_GRAY = 0.15;
const WHITE: Readonly<RGBA> = [1, 1, 1, 1];

export interface SpriteContent {
  readonly kind: "sprite";
  /** The retained SKTexture, or nil. */
  texture: number;
  /** The state of `texture`, whose image is loaded. */
  skin: TextureState | undefined;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  color: RGBA;
  blendFactor: number;
  blendMode: number;
  /** The part of the texture that stretches, in unit coordinates. */
  center: Box;
}
export interface LabelContent {
  readonly kind: "label";
  text: string | undefined;
  fontName: string;
  /** The face that stands in for `fontName`. */
  font: Font;
  fontSize: number;
  fontColor: RGBA;
  color: RGBA | undefined;
  blendFactor: number;
  blendMode: number;
  horizontal: number;
  vertical: number;
  /** Counts changes to what the glyphs look like, so measured and drawn text can be reused. */
  version: number;
  measured: { readonly version: number; readonly box: Box } | undefined;
  raster: Raster | undefined;
}
export interface ShapeContent {
  readonly kind: "shape";
  /** The retained CGPath, or null. */
  path: number;
  segments: readonly Segment[];
  fill: RGBA;
  stroke: RGBA;
  lineWidth: number;
  glowWidth: number;
  antialiased: boolean;
  blendMode: number;
  /** Counts changes to the path and how it is painted. */
  version: number;
  raster: Raster | undefined;
}
export interface CropContent {
  readonly kind: "crop";
  /** A retained node outside the tree. */
  mask: NodeState | undefined;
}
interface EffectFields {
  enabled: boolean;
  rasterize: boolean;
  centerFilter: boolean;
  blendMode: number;
  /** What a Core Image filter made of the content; drawn in its place. */
  filtered: FilteredContent | undefined;
}
/** A picture that stands for what an effect node contains, in the node's coordinates. */
export interface FilteredContent {
  readonly pixels: TexturePixels | RenderTarget;
  readonly box: Box;
}
export interface EffectContent extends EffectFields {
  readonly kind: "effect";
}
export interface SceneContent extends EffectFields {
  readonly kind: "scene";
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  scaleMode: number;
  background: RGBA;
  /** The retained SKPhysicsWorld, made when it is first needed. */
  physics: PhysicsWorld | undefined;
  /** The view that presents the scene. */
  view: ViewState | undefined;
}
export type NodeContent =
  | SpriteContent
  | LabelContent
  | ShapeContent
  | CropContent
  | EffectContent
  | SceneContent
  | EmitterContent;
export type ContentKind = NodeContent["kind"];

const effect = (enabled: boolean) => ({
  enabled,
  rasterize: false,
  centerFilter: true,
  blendMode: BlendMode.Alpha,
  filtered: undefined,
});
export const newSprite = (): SpriteContent => ({
  kind: "sprite",
  texture: 0,
  skin: undefined,
  width: 0,
  height: 0,
  anchorX: HALF,
  anchorY: HALF,
  color: [1, 1, 1, 0],
  blendFactor: 0,
  blendMode: BlendMode.Alpha,
  center: [...UNIT_BOX],
});
export function newContent(kind: ContentKind): NodeContent {
  switch (kind) {
    case "sprite":
      return newSprite();
    case "label":
      return {
        kind,
        text: undefined,
        fontName: DEFAULT_FONT,
        font: catalogFont(DEFAULT_FONT, DEFAULT_FONT_SIZE) ?? defaultFont,
        fontSize: DEFAULT_FONT_SIZE,
        fontColor: [...WHITE],
        color: undefined,
        blendFactor: 0,
        blendMode: BlendMode.Alpha,
        horizontal: HorizontalAlignment.Center,
        vertical: VerticalAlignment.Baseline,
        version: 0,
        measured: undefined,
        raster: undefined,
      };
    case "shape":
      return {
        kind,
        path: 0,
        segments: [],
        fill: [0, 0, 0, 0],
        stroke: [...WHITE],
        lineWidth: 1,
        glowWidth: 0,
        antialiased: true,
        blendMode: BlendMode.Alpha,
        version: 0,
        raster: undefined,
      };
    case "crop":
      return { kind, mask: undefined };
    case "emitter":
      return new EmitterContent();
    case "effect":
      return { kind, ...effect(true) };
    case "scene":
      return {
        kind,
        ...effect(false),
        width: 1,
        height: 1,
        anchorX: 0,
        anchorY: 0,
        scaleMode: ScaleMode.Fill,
        background: [SCENE_GRAY, SCENE_GRAY, SCENE_GRAY, 1],
        physics: undefined,
        view: undefined,
      };
  }
}

/** An SKNode: its place in the tree, its properties and what it draws. */
export class NodeState {
  name: string | undefined;
  x = 0;
  y = 0;
  z = 0;
  rotation = 0;
  xScale = 1;
  yScale = 1;
  alpha = 1;
  speed = 1;
  hidden = false;
  paused = false;
  interactive: boolean;
  /** The retained NSMutableDictionary, or nil. */
  userData = 0;
  /** The body behind the retained SKPhysicsBody. */
  body: BodyState | undefined;
  parent: NodeState | undefined;
  readonly children: NodeState[] = [];
  /** Actions in the order they were added. */
  readonly actions: ActionRunner[] = [];
  /** The transform to the drawing surface, updated by each render pass. */
  readonly world = new Matrix();

  constructor(
    readonly pointer: number,
    readonly content: NodeContent | undefined,
  ) {
    this.interactive = content?.kind === "scene";
  }
  /** Writes the transform from this node's coordinates to `outer`'s space into `target`. */
  placeIn(outer: Matrix, target: Matrix): Matrix {
    return target.place(outer, this.x, this.y, this.rotation, this.xScale, this.yScale);
  }
  get root(): NodeState {
    return this.parent?.root ?? this;
  }
  /** Whether `ancestor` is this node or above it. */
  within(ancestor: NodeState): boolean {
    return this === ancestor || (this.parent?.within(ancestor) ?? false);
  }
}

/** The content of a node known to be of one kind. */
export function contentOf<Kind extends ContentKind>(
  node: NodeState,
  kind: Kind,
): Extract<NodeContent, { kind: Kind }> {
  const { content } = node;
  if (!isContent(content, kind)) throw new TypeError(`The node is not a ${kind} node`);
  return content;
}
export function isContent<Kind extends ContentKind>(
  content: NodeContent | undefined,
  kind: Kind,
): content is Extract<NodeContent, { kind: Kind }> {
  return content?.kind === kind;
}
