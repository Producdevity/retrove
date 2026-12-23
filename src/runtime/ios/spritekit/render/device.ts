import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { BlendMode } from "../constants";
import { Corner, type DrawItem, type DrawList, type Group } from "./draw-list";
import { QuadProgram } from "./program";
import { RenderTarget, TargetPool } from "./targets";
import { TextureCache, type TextureSource } from "./texture-cache";

type Rect = readonly [number, number, number, number];
const CHANNELS = 4;
/** Where a list is drawn: a target or the canvas, seen through at most one mask. */
interface Destination {
  readonly target: RenderTarget | undefined;
  readonly mask: RenderTarget | undefined;
}

/** Draws lists of rectangles in one WebGL context, joining neighbours that share their state. */
export class Device {
  readonly textures: TextureCache;
  readonly targets: TargetPool;
  /** Draw calls since `begin`. */
  draws = 0;
  readonly #program: QuadProgram;
  #width = 1;
  #height = 1;
  #points: readonly [number, number] = [1, 1];
  #source: TextureSource | null = null;
  #smooth = true;
  #mipmaps = false;
  #blend = -1;
  /** Limits everything `draw` does. */
  #limit: Rect | undefined;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.textures = new TextureCache(gl);
    this.targets = new TargetPool(gl);
    this.#program = new QuadProgram(gl);
    gl.enable(gl.BLEND);
  }
  /** Starts a frame of `width` by `height` pixels, whose corners are given in points. */
  begin(width: number, height: number, points: readonly [number, number]): void {
    this.draws = 0;
    this.#width = width;
    this.#height = height;
    this.#points = points;
    this.#program.setSize(...points);
    this.#program.setMaskSize(width, height);
    this.#source = null;
    this.#mask(undefined);
  }
  #mask(mask: RenderTarget | undefined): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE1);
    this.textures.bind(mask, true, false);
    gl.activeTexture(gl.TEXTURE0);
  }
  #bind({ target, mask }: Destination): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, this.#width, this.#height);
    this.#clip(this.#limit);
    this.#mask(mask);
    // The new destination may be what was sampled last.
    this.#source = null;
  }
  acquire(): RenderTarget {
    return this.targets.acquire(this.#width, this.#height);
  }
  /** Clears a target, or the canvas, or a rectangle of it, to a premultiplied color. */
  clear(
    target: RenderTarget | undefined,
    [red, green, blue, alpha]: Readonly<RGBA>,
    clip?: Rect,
  ): void {
    const { gl } = this;
    this.#bind({ target, mask: undefined });
    this.#clip(clip);
    gl.clearColor(red, green, blue, alpha);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.#clip(this.#limit);
  }
  #clip(clip: Rect | undefined): void {
    const { gl } = this;
    if (!clip) return gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(...clip);
  }
  /** The premultiplied pixels of a target, from the bottom row up. */
  read(target: RenderTarget): Uint8Array {
    const { gl } = this,
      { width, height } = target,
      rgba = new Uint8Array(width * height * CHANNELS);
    this.#bind({ target, mask: undefined });
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    return rgba;
  }
  /**
   * Has another program draw what it makes of `source`, which is given back, into a target of
   * the same size. The result is a new object even if its texture was used before.
   */
  develop(source: RenderTarget, draw: (gl: WebGL2RenderingContext) => void): RenderTarget {
    const { gl } = this,
      target = this.acquire(),
      { texture, framebuffer, width, height } = target;
    this.#bind({ target, mask: undefined });
    gl.bindTexture(gl.TEXTURE_2D, source.texture);
    gl.disable(gl.BLEND);
    draw(gl);
    gl.enable(gl.BLEND);
    this.#program.use();
    this.targets.release(source);
    return new RenderTarget(texture, framebuffer, width, height);
  }
  /** Draws a list, limited to a rectangle in pixels from the bottom left. */
  draw(list: DrawList, target: RenderTarget | undefined, clip?: Rect): void {
    this.#limit = clip;
    this.#drawList(list, { target, mask: undefined });
    this.#limit = undefined;
  }
  #drawList(list: DrawList, destination: Destination): void {
    this.#bind(destination);
    for (const item of list.items()) {
      if (item.group) this.#drawGroup(item, item.group, destination);
      else this.#drawQuad(item);
    }
    this.#flush();
  }
  #drawGroup(item: DrawItem, { list, mask }: Group, destination: Destination): void {
    this.#flush();
    const buffer = this.acquire();
    this.clear(buffer, [0, 0, 0, 0]);
    if (mask) {
      // Drawing the mask through the outer one leaves a mask that stands for both.
      this.#drawList(mask, { target: buffer, mask: destination.mask });
      this.#drawList(list, { target: destination.target, mask: buffer });
      this.#bind(destination);
    } else {
      this.#drawList(list, { target: buffer, mask: undefined });
      this.#bind(destination);
      item.source = buffer;
      this.#cover(item);
      this.#drawQuad(item);
      this.#flush();
    }
    this.targets.release(buffer);
  }
  /** Places a target, whose first row is the bottom one, over the whole drawing surface. */
  #cover(item: DrawItem): void {
    const [right, bottom] = this.#points;
    item.setCorner(Corner.BottomLeft, 0, bottom, 0, 0);
    item.setCorner(Corner.BottomRight, right, bottom, 1, 0);
    item.setCorner(Corner.TopLeft, 0, 0, 0, 1);
    item.setCorner(Corner.TopRight, right, 0, 1, 1);
  }
  #drawQuad({ source, smooth, mipmaps, blend, corners, color }: DrawItem): void {
    const same = source === this.#source && smooth === this.#smooth && mipmaps === this.#mipmaps;
    if (!same || blend !== this.#blend || this.#program.full) this.#flush();
    if (!same) {
      this.textures.bind(source, smooth, mipmaps);
      this.#source = source;
      this.#smooth = smooth;
      this.#mipmaps = mipmaps;
    }
    if (blend !== this.#blend) this.#setBlend(blend);
    this.#program.push(corners, color);
  }
  #flush(): void {
    if (this.#program.flush()) this.draws++;
  }
  /** Blends premultiplied colors. */
  #setBlend(mode: number): void {
    const { gl } = this;
    this.#blend = mode;
    gl.blendEquationSeparate(
      mode === BlendMode.Subtract ? gl.FUNC_REVERSE_SUBTRACT : gl.FUNC_ADD,
      gl.FUNC_ADD,
    );
    switch (mode) {
      case BlendMode.Add:
      case BlendMode.Subtract:
        return gl.blendFunc(gl.ONE, gl.ONE);
      case BlendMode.Multiply:
        return gl.blendFunc(gl.DST_COLOR, gl.ZERO);
      case BlendMode.MultiplyX2:
        return gl.blendFunc(gl.DST_COLOR, gl.SRC_COLOR);
      case BlendMode.Screen:
        return gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
      case BlendMode.Replace:
        return gl.blendFunc(gl.ONE, gl.ZERO);
      default:
        return gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }
}
