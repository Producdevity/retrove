import { BlendMode, HALF, TransitionDirection } from "../constants";
import type { Extent } from "../view/scene-space";
import type { Transition } from "../view/transitions";
import { Corner, type DrawList } from "./draw-list";
import type { RenderTarget } from "./targets";

/** A rectangle in shares of the view, y downwards: left, top, right, bottom. */
type Part = readonly [number, number, number, number];
const WHOLE: Part = [0, 0, 1, 1];
/** Which way a scene moves, in shares of the view with y downwards. */
const MOVES: Readonly<Record<number, readonly [number, number]>> = {
  [TransitionDirection.Up]: [0, -1],
  [TransitionDirection.Down]: [0, 1],
  [TransitionDirection.Right]: [1, 0],
  [TransitionDirection.Left]: [-1, 0],
};
/** The distance of the eye from the view, in view widths or heights. */
const EYE_DISTANCE = 2;
/** The size a scene behind a doorway starts at. */
const DOORWAY_START = 0.5;

/** Draws the two scenes of a transition, each rendered to a target of its own. */
export class TransitionPainter {
  constructor(
    private readonly list: DrawList,
    private readonly extent: Extent,
    private readonly outgoing: RenderTarget,
    private readonly incoming: RenderTarget,
  ) {}

  /** Adds what a transition shows after `progress` of its duration. */
  paint({ kind, direction, horizontal, color }: Transition, progress: number): void {
    const { outgoing, incoming } = this,
      [dx, dy] = MOVES[direction] ?? [0, 0],
      left = 1 - progress;
    switch (kind) {
      case "crossFade":
        this.#scene(outgoing);
        return this.#scene(incoming, 0, 0, progress);
      case "fade": {
        const covered = 1 - Math.abs(progress / HALF - 1);
        this.#scene(progress < HALF ? outgoing : incoming);
        const cover = this.list.add(0, BlendMode.Alpha, undefined);
        cover.tint(color, covered);
        return this.#place(cover, WHOLE, 0, 0);
      }
      case "push":
        this.#scene(outgoing, dx * progress, dy * progress);
        return this.#scene(incoming, -dx * left, -dy * left);
      case "moveIn":
        this.#scene(outgoing);
        return this.#scene(incoming, -dx * left, -dy * left);
      case "reveal":
        this.#scene(incoming);
        return this.#scene(outgoing, dx * progress, dy * progress);
      case "doorsOpen":
        this.#scene(incoming);
        return this.#doors(outgoing, horizontal, progress);
      case "doorsClose":
        this.#scene(outgoing);
        return this.#doors(incoming, horizontal, left);
      case "doorway":
        this.#behind(incoming, DOORWAY_START + (1 - DOORWAY_START) * progress);
        return this.#doors(outgoing, true, progress);
      case "flip":
        return progress < HALF
          ? this.#turned(outgoing, horizontal, progress * Math.PI)
          : this.#turned(incoming, horizontal, (progress - 1) * Math.PI);
      case "filter":
        return this.#scene(incoming);
    }
  }
  #scene(scene: RenderTarget, x = 0, y = 0, alpha = 1, part = WHOLE): void {
    const item = this.list.add(0, BlendMode.Alpha, scene);
    item.setColor(1, 1, 1, alpha);
    this.#place(item, part, x, y);
  }
  /** Places a part of a scene, moved by shares of the view. */
  #place(item: ReturnType<DrawList["add"]>, part: Part, x: number, y: number): void {
    const { width, height } = this.extent,
      [left, top, right, bottom] = part;
    // The first row of a target is the bottom of the view.
    const corner = (index: number, atX: number, atY: number) =>
      item.setCorner(index, (atX + x) * width, (atY + y) * height, atX, 1 - atY);
    corner(Corner.BottomLeft, left, bottom);
    corner(Corner.BottomRight, right, bottom);
    corner(Corner.TopLeft, left, top);
    corner(Corner.TopRight, right, top);
  }
  /** Two halves of a scene, each moved outwards by a share of its own size. */
  #doors(scene: RenderTarget, horizontal: boolean, open: number): void {
    const by = open * HALF;
    if (horizontal) {
      this.#scene(scene, -by, 0, 1, [0, 0, HALF, 1]);
      this.#scene(scene, by, 0, 1, [HALF, 0, 1, 1]);
    } else {
      this.#scene(scene, 0, -by, 1, [0, 0, 1, HALF]);
      this.#scene(scene, 0, by, 1, [0, HALF, 1, 1]);
    }
  }
  /** A scene that is smaller around the center of the view, as if further away. */
  #behind(scene: RenderTarget, scale: number): void {
    this.#projected(scene, (x, y) => [x * scale, y * scale, 0]);
  }
  /** A scene turned around the center line of the view. */
  #turned(scene: RenderTarget, horizontal: boolean, angle: number): void {
    const cosine = Math.cos(angle),
      sine = Math.sin(angle);
    this.#projected(scene, (x, y) =>
      horizontal ? [x, y * cosine, y * sine] : [x * cosine, y, x * sine],
    );
  }
  /** Places a scene whose corners, from -0.5 to 0.5 around the center, move in depth. */
  #projected(
    scene: RenderTarget,
    move: (x: number, y: number) => readonly [number, number, number],
  ): void {
    const item = this.list.add(0, BlendMode.Alpha, scene),
      { width, height } = this.extent;
    item.setColor(1, 1, 1, 1);
    const corner = (index: number, u: number, v: number) => {
      const [x, y, depth] = move(u - HALF, HALF - v),
        w = 1 + depth / EYE_DISTANCE;
      item.setCorner(index, (x / w + HALF) * width, (y / w + HALF) * height, u, v, w);
    };
    corner(Corner.BottomLeft, 0, 0);
    corner(Corner.BottomRight, 1, 0);
    corner(Corner.TopLeft, 0, 1);
    corner(Corner.TopRight, 1, 1);
  }
}
