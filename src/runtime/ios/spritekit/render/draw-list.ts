import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { BlendMode } from "../constants";
import type { TexturePixels } from "../textures/pixels";
import type { RenderTarget } from "./targets";

/** x, y, w, u and v for each corner; x and y are already multiplied by w. */
export const CORNER_FLOATS = 5;
export const CORNERS = 4;
export const Corner = { BottomLeft: 0, BottomRight: 1, TopLeft: 2, TopRight: 3 } as const;
const Field = { X: 0, Y: 1, W: 2, U: 3, V: 4 } as const;
const MAX_BYTE = 255;
const GREEN_SHIFT = 8;
const BLUE_SHIFT = 16;
const ALPHA_SHIFT = 24;

/** Content that is drawn as one, with an order of its own inside. */
export interface Group {
  readonly list: DrawList;
  /** What limits the content of a crop node; other groups go through a buffer of their own. */
  readonly mask: DrawList | undefined;
}
const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * MAX_BYTE);

/** One textured rectangle, or one group. */
export class DrawItem {
  z = 0;
  blend: number = BlendMode.Alpha;
  /** White when there is none. */
  source: TexturePixels | RenderTarget | undefined;
  smooth = true;
  mipmaps = false;
  /** Premultiplied color in memory order. */
  color = 0;
  group: Group | undefined;
  readonly corners = new Float32Array(CORNER_FLOATS * CORNERS);

  setCorner(corner: number, x: number, y: number, u: number, v: number, w = 1): void {
    const { corners } = this,
      at = corner * CORNER_FLOATS;
    corners[at + Field.X] = x * w;
    corners[at + Field.Y] = y * w;
    corners[at + Field.W] = w;
    corners[at + Field.U] = u;
    corners[at + Field.V] = v;
  }
  /** Sets a straight color, weakened by `opacity`. */
  tint([red, green, blue, alpha]: Readonly<RGBA>, opacity: number): void {
    this.setColor(red, green, blue, alpha * opacity);
  }
  /** Sets the color `factor` of the way from one straight color to another, both seen as opaque. */
  setBlend(
    [red, green, blue]: Readonly<RGBA>,
    [toRed, toGreen, toBlue]: Readonly<RGBA>,
    factor: number,
    alpha: number,
  ): void {
    this.setColor(
      red + (toRed - red) * factor,
      green + (toGreen - green) * factor,
      blue + (toBlue - blue) * factor,
      alpha,
    );
  }
  setColor(red: number, green: number, blue: number, alpha: number): void {
    this.color =
      (byte(red * alpha) |
        (byte(green * alpha) << GREEN_SHIFT) |
        (byte(blue * alpha) << BLUE_SHIFT) |
        (byte(alpha) << ALPHA_SHIFT)) >>>
      0;
  }
}

/** Things to draw, reused from frame to frame. */
export class DrawList {
  readonly #pool: DrawItem[] = [];
  readonly #lists: DrawList[] = [];
  readonly #sorted: DrawItem[] = [];
  #count = 0;
  #listCount = 0;

  get length(): number {
    return this.#count;
  }
  clear(): void {
    this.#count = 0;
    this.#listCount = 0;
  }
  add(z: number, blend: number, source: DrawItem["source"]): DrawItem {
    let item = this.#pool[this.#count];
    if (!item) this.#pool.push((item = new DrawItem()));
    this.#count++;
    item.z = z;
    item.blend = blend;
    item.source = source;
    item.smooth = true;
    item.mipmaps = false;
    item.group = undefined;
    return item;
  }
  /** An empty list for a group inside this one. */
  inner(): DrawList {
    let list = this.#lists[this.#listCount];
    if (!list) this.#lists.push((list = new DrawList()));
    this.#listCount++;
    list.clear();
    return list;
  }
  /** The items from back to front; those at the same height stay in the order they were added. */
  items(): readonly DrawItem[] {
    const sorted = this.#sorted;
    sorted.length = this.#count;
    let ordered = true,
      last = -Infinity;
    for (let index = 0; index < this.#count; index++) {
      const item = this.#pool[index];
      if (!item) break;
      sorted[index] = item;
      if (item.z < last) ordered = false;
      last = item.z;
    }
    if (!ordered) sorted.sort((a, b) => a.z - b.z);
    return sorted;
  }
}
