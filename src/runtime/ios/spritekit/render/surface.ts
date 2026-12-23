import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { BlendMode, HALF, ScaleMode } from "../constants";
import { Matrix } from "../nodes/matrix";
import { contentOf, type Box, type NodeState } from "../nodes/node-state";
import { TexturePixels } from "../textures/pixels";
import { placeScene, sceneScale, type Extent } from "../view/scene-space";
import type { RunningTransition, ViewState } from "../view/view-state";
import { Device } from "./device";
import { DrawList } from "./draw-list";
import { FrameInfo } from "./frame-info";
import { Painter } from "./painter";
import type { Rasterizer } from "./rasters";
import { placeCorners } from "./sprite-painter";
import type { RenderTarget } from "./targets";
import { TransitionPainter } from "./transition-painter";

const BLACK: Readonly<RGBA> = [0, 0, 0, 1];
const CLEAR: Readonly<RGBA> = [0, 0, 0, 0];
const CHANNELS = 4;

/** What a node contains, painted but not drawn yet. */
export interface PaintedContent {
  readonly list: DrawList;
  readonly device: Device;
  /** Draws it into a target, which the caller gives back to the device. */
  readonly draw: () => RenderTarget;
}

/** The canvas an SKView draws into, with a WebGL context of its own. */
export class ViewSurface {
  readonly canvas: HTMLCanvasElement;
  readonly #gl: WebGL2RenderingContext;
  readonly #list = new DrawList();
  readonly #painter: Painter;
  readonly #info: FrameInfo;
  readonly #matrix = new Matrix();
  #device: Device | undefined;
  #attached = false;

  constructor(
    document: Document,
    rasterizer: Rasterizer,
    /** Pixels per point. */
    private readonly scale: number,
  ) {
    this.canvas = document.createElement("canvas");
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error("SpriteKit needs WebGL 2");
    this.#gl = gl;
    this.#painter = new Painter(rasterizer, scale);
    this.#info = new FrameInfo(rasterizer);
    // Without this the browser does not give the context back.
    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.#device = undefined;
    });
  }
  close(): void {
    this.canvas.remove();
    this.#device = undefined;
    this.#gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  /**
   * Draws the view's scenes, unless nothing has changed since the last time. `filter` readies
   * the filtered nodes of the scenes it gets.
   */
  async render(
    view: ViewState,
    extent: Extent,
    filter?: (scenes: readonly NodeState[]) => Promise<void>,
  ): Promise<void> {
    const { canvas } = this;
    const width = Math.max(1, Math.round(extent.width * this.scale)),
      height = Math.max(1, Math.round(extent.height * this.scale));
    // Taking a canvas out of the page may lose what it showed.
    const attached = canvas.isConnected;
    if (attached && !this.#attached) view.stale = true;
    this.#attached = attached;
    if (canvas.width !== width || canvas.height !== height || !this.#device) view.stale = true;
    if (!view.stale || this.#gl.isContextLost()) return;
    const device = (this.#device ??= new Device(this.#gl));
    const { running, scene } = view;
    if (!scene) {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      device.begin(width, height, [extent.width, extent.height]);
      device.clear(undefined, BLACK);
    } else {
      const scenes = running ? [scene, running.outgoing] : [scene];
      await filter?.(scenes);
      await this.#load(scenes, extent);
      if (this.#device !== device) return;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      device.begin(width, height, [extent.width, extent.height]);
      if (running?.transition.blend) {
        if (!(await this.#blend(device, running, scene, extent))) return;
      } else if (running) {
        const { transition, outgoing, elapsed } = running;
        const from = device.acquire(),
          to = device.acquire();
        this.#scene(device, outgoing, extent, from);
        this.#scene(device, scene, extent, to);
        const list = this.#list;
        list.clear();
        new TransitionPainter(list, extent, from, to).paint(
          transition,
          Math.min(1, elapsed / transition.duration),
        );
        device.clear(undefined, BLACK);
        device.draw(list, undefined);
        device.targets.release(from);
        device.targets.release(to);
      } else this.#scene(device, scene, extent, undefined);
      this.#showInfo(device, view, scene, extent);
    }
    view.stale = false;
  }
  /** Shows what a transition's filter makes of the two scenes; false when it was too late. */
  async #blend(
    device: Device,
    { transition, outgoing, elapsed }: RunningTransition,
    scene: NodeState,
    extent: Extent,
  ): Promise<boolean> {
    const { width, height } = this.canvas,
      points = [extent.width, extent.height] as const;
    const picture = (shown: NodeState) => {
      const target = device.acquire();
      this.#scene(device, shown, extent, target);
      return takePixels(device, target);
    };
    const from = picture(outgoing),
      to = picture(scene);
    const mixed = await transition.blend?.(from, to, Math.min(1, elapsed / transition.duration));
    if (this.#device !== device) return false;
    device.begin(width, height, points);
    device.clear(undefined, BLACK);
    const list = this.#list,
      item = (list.clear(), list.add(0, BlendMode.Alpha, mixed ?? to));
    item.setColor(1, 1, 1, 1);
    placeCorners(item, this.#matrix.reset(), 0, extent.height, extent.width, 0);
    device.draw(list, undefined);
    for (const pixels of [from, to, mixed]) pixels?.dispose();
    return true;
  }
  #showInfo(device: Device, view: ViewState, scene: NodeState, extent: Extent): void {
    if (!view.showsFps && !view.showsDraws && !view.showsNodes) return;
    const list = this.#list;
    list.clear();
    this.#info.paint(list, view, scene, device.draws, extent);
    device.draw(list, undefined);
  }

  #placement(scene: NodeState, extent: Extent): Matrix {
    return placeScene(contentOf(scene, "scene"), extent, this.#matrix);
  }
  #paintScene(scene: NodeState, extent: Extent): void {
    this.#list.clear();
    this.#painter.paint(this.#list, scene, this.#placement(scene, extent), 0, 1);
  }
  /** Loads the pixels of every texture the scenes show; textures may change while they load. */
  async #load(scenes: readonly NodeState[], extent: Extent): Promise<void> {
    for (const scene of scenes)
      for (;;) {
        this.#paintScene(scene, extent);
        const missing = this.#missing(this.#list);
        if (!missing.length) break;
        await Promise.all(missing.map((pixels) => pixels.load()));
      }
  }
  #missing(list: DrawList, found: TexturePixels[] = []): TexturePixels[] {
    for (const { source, group } of list.items()) {
      if (group) {
        this.#missing(group.list, found);
        if (group.mask) this.#missing(group.mask, found);
      } else if (
        source instanceof TexturePixels &&
        !source.image &&
        !this.#device?.textures.has(source)
      )
        found.push(source);
    }
    return found;
  }
  #scene(device: Device, scene: NodeState, extent: Extent, target: RenderTarget | undefined): void {
    const content = contentOf(scene, "scene"),
      [red, green, blue] = content.background;
    const background: RGBA = [red, green, blue, 1];
    this.#paintScene(scene, extent);
    if (content.scaleMode !== ScaleMode.AspectFit) {
      device.clear(target, background);
      return device.draw(this.#list, target);
    }
    device.clear(target, BLACK);
    const [scale] = sceneScale(content, extent),
      width = content.width * scale * this.scale,
      height = content.height * scale * this.scale;
    const left = Math.round((extent.width * this.scale - width) * HALF),
      bottom = Math.round((extent.height * this.scale - height) * HALF);
    device.clear(target, background, [left, bottom, Math.round(width), Math.round(height)]);
    device.draw(this.#list, target, [left, bottom, Math.round(width), Math.round(height)]);
  }

  /** Draws `node` alone and returns the part of its parent's coordinates inside `box`. */
  capture(node: NodeState, box: Readonly<Box>): Promise<TexturePixels> {
    return this.#shoot(node, box, false, ({ device, draw }) => takePixels(device, draw()));
  }
  /** Lets `use` draw what a node contains inside `box`, in the node's own coordinates. */
  content<Result>(
    node: NodeState,
    box: Readonly<Box>,
    use: (content: PaintedContent) => Result,
  ): Promise<Result> {
    return this.#shoot(node, box, true, use);
  }
  async #shoot<Result>(
    node: NodeState,
    box: Readonly<Box>,
    inside: boolean,
    use: (content: PaintedContent) => Result,
  ): Promise<Result> {
    const [x, y, width, height] = box,
      list = this.#list;
    const paint = () => {
      list.clear();
      const matrix = this.#matrix.set(1, 0, 0, -1, -x, y + height);
      if (inside) this.#painter.paintInside(list, node, matrix);
      else this.#painter.paint(list, node, matrix, 0, 1);
    };
    const device = (this.#device ??= new Device(this.#gl));
    for (;;) {
      paint();
      const missing = this.#missing(list);
      if (!missing.length) break;
      await Promise.all(missing.map((pixels) => pixels.load()));
    }
    const draw = () => {
      const pixelWidth = Math.max(1, Math.ceil(width * this.scale)),
        pixelHeight = Math.max(1, Math.ceil(height * this.scale));
      device.begin(pixelWidth, pixelHeight, [width, height]);
      const target = device.acquire();
      device.clear(target, node.content?.kind === "scene" ? node.content.background : CLEAR);
      device.draw(list, target);
      return target;
    };
    return use({ list, device, draw });
  }
}

/** Takes the pixels out of a target and gives it back. */
export function takePixels(device: Device, target: RenderTarget): TexturePixels {
  const { width, height } = target,
    rgba = flipped(device.read(target), width);
  device.targets.release(target);
  return TexturePixels.of({ width, height, rgba }, true);
}
/** Rows read from WebGL run from the bottom up. */
function flipped(rgba: Uint8Array, width: number): Uint8ClampedArray<ArrayBuffer> {
  const stride = width * CHANNELS,
    result = new Uint8ClampedArray(rgba.length);
  for (let from = 0; from < rgba.length; from += stride)
    result.set(rgba.subarray(from, from + stride), rgba.length - from - stride);
  return result;
}
