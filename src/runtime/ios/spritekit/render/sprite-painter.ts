import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { FilteringMode } from "../constants";
import type { Matrix } from "../nodes/matrix";
import type { SpriteContent } from "../nodes/node-state";
import type { TextureFrame } from "../textures/frame";
import { Corner, type DrawItem, type DrawList } from "./draw-list";
import { stretchedPieces, stretchesEvenly, type Piece } from "./stretch";

const WHITE: Readonly<RGBA> = [1, 1, 1, 1];

/** Puts a rectangle of the node's coordinates, showing a whole picture, on an item. */
export function placeCorners(
  item: DrawItem,
  world: Matrix,
  left: number,
  bottom: number,
  right: number,
  top: number,
): void {
  const { BottomLeft, BottomRight, TopLeft, TopRight } = Corner;
  item.setCorner(BottomLeft, world.mapX(left, bottom), world.mapY(left, bottom), 0, 1);
  item.setCorner(BottomRight, world.mapX(right, bottom), world.mapY(right, bottom), 1, 1);
  item.setCorner(TopLeft, world.mapX(left, top), world.mapY(left, top), 0, 0);
  item.setCorner(TopRight, world.mapX(right, top), world.mapY(right, top), 1, 0);
}

/** Draws sprites without allocating for those that stretch evenly. */
export class SpritePainter {
  readonly #whole: Piece = { x0: 0, y0: 0, x1: 0, y1: 0, fromX: 0, fromY: 0, toX: 1, toY: 1 };

  paint(list: DrawList, world: Matrix, content: SpriteContent, z: number, alpha: number): void {
    const { width, height, skin } = content;
    if (!skin?.image) {
      const x = -content.anchorX * width,
        y = -content.anchorY * height;
      const item = list.add(z, content.blendMode, undefined);
      placeCorners(item, world, x, y, x + width, y + height);
      item.tint(content.color, alpha);
    } else if (stretchesEvenly(content)) {
      const whole = this.#whole;
      whole.x1 = width;
      whole.y1 = height;
      this.#piece(list, world, content, z, alpha, whole);
    } else
      for (const piece of stretchedPieces(content, skin.image))
        this.#piece(list, world, content, z, alpha, piece);
  }
  #piece(
    list: DrawList,
    world: Matrix,
    content: SpriteContent,
    z: number,
    alpha: number,
    piece: Piece,
  ): void {
    const { skin, color, blendFactor } = content;
    if (!skin?.image) return;
    const { frame, pixels } = skin.image;
    // Trimmed edges have no pixels, so the rectangle shrinks to what the atlas kept.
    const left = Math.max(piece.fromX, frame.left),
      right = Math.min(piece.toX, frame.right),
      bottom = Math.max(piece.fromY, frame.bottom),
      top = Math.min(piece.toY, frame.top);
    if (left >= right || bottom >= top) return;
    const item = list.add(z, content.blendMode, pixels);
    item.smooth = skin.filtering !== FilteringMode.Nearest;
    item.mipmaps = skin.mipmaps;
    item.setBlend(WHITE, color, blendFactor, alpha);
    const xScale = (piece.x1 - piece.x0) / (piece.toX - piece.fromX),
      yScale = (piece.y1 - piece.y0) / (piece.toY - piece.fromY),
      x = piece.x0 - content.anchorX * content.width - piece.fromX * xScale,
      y = piece.y0 - content.anchorY * content.height - piece.fromY * yScale;
    const corner = (index: number, atX: number, atY: number) =>
      placeCorner(item, index, world, frame, x + atX * xScale, y + atY * yScale, atX, atY);
    corner(Corner.BottomLeft, left, bottom);
    corner(Corner.BottomRight, right, bottom);
    corner(Corner.TopLeft, left, top);
    corner(Corner.TopRight, right, top);
  }
}
function placeCorner(
  item: DrawItem,
  index: number,
  world: Matrix,
  { u0, ux, uy, v0, vx, vy }: TextureFrame,
  x: number,
  y: number,
  atX: number,
  atY: number,
): void {
  item.setCorner(
    index,
    world.mapX(x, y),
    world.mapY(x, y),
    u0 + atX * ux + atY * uy,
    v0 + atX * vx + atY * vy,
  );
}
