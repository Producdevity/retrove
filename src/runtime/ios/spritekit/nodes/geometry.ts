import { pathEdges } from "../../../graphics/core-graphics/path-geometry";
import type { Point } from "../../uikit/touch/view-data";
import { HALF } from "../constants";
import { Bounds, Matrix } from "./matrix";
import type { Box, NodeState } from "./node-state";

/** Measures a label's glyphs in its own coordinates. */
export type LabelBox = (node: NodeState) => Box;

/** The rectangle a node draws in its own coordinates; undefined when it draws nothing itself. */
export function contentBox(node: NodeState, labelBox: LabelBox): Box | undefined {
  const { content } = node;
  switch (content?.kind) {
    case "sprite":
    case "scene":
      return [
        -content.anchorX * content.width,
        -content.anchorY * content.height,
        content.width,
        content.height,
      ];
    case "label":
      return labelBox(node);
    case "shape": {
      const edges = pathEdges(content.segments, true);
      if (!edges) return undefined;
      const [left, bottom, right, top] = edges;
      const outset = content.stroke.at(-1) ? content.lineWidth * HALF + content.glowWidth : 0;
      return [
        left - outset,
        bottom - outset,
        right - left + outset + outset,
        top - bottom + outset + outset,
      ];
    }
    default:
      return undefined;
  }
}

/** Frames, conversions and hit tests over the node tree. */
export class NodeGeometry {
  constructor(private readonly labelBox: LabelBox) {}

  /** The node's own content in its parent's coordinates. */
  frame(node: NodeState): Box {
    const box = contentBox(node, this.labelBox);
    if (!box) return [node.x, node.y, 0, 0];
    const bounds = new Bounds();
    bounds.addRect(node.placeIn(new Matrix(), new Matrix()), box);
    return bounds.rect();
  }
  /** The content of the node and everything below it, in its parent's coordinates. */
  accumulatedFrame(node: NodeState): Box {
    const bounds = new Bounds();
    this.#accumulate(node, new Matrix(), bounds);
    return bounds.empty ? [node.x, node.y, 0, 0] : bounds.rect();
  }
  /** The content of everything below a node, in the node's own coordinates. */
  contentFrame(node: NodeState): Box | undefined {
    const bounds = new Bounds();
    for (const child of node.children) this.#accumulate(child, new Matrix(), bounds);
    return bounds.empty ? undefined : bounds.rect();
  }
  #accumulate(node: NodeState, outer: Matrix, bounds: Bounds): void {
    const matrix = node.placeIn(outer, new Matrix());
    const box = contentBox(node, this.labelBox);
    if (box) bounds.addRect(matrix, box);
    for (const child of node.children) this.#accumulate(child, matrix, bounds);
  }
  /** Whether a point in the parent's coordinates is in the accumulated frame. */
  contains(node: NodeState, [x, y]: Readonly<Point>): boolean {
    const [left, bottom, width, height] = this.accumulatedFrame(node);
    return x >= left && y >= bottom && x < left + width && y < bottom + height;
  }
  intersects(first: NodeState, second: NodeState): boolean {
    const [x1, y1, w1, h1] = this.#rootFrame(first),
      [x2, y2, w2, h2] = this.#rootFrame(second);
    return x1 < x2 + w2 && x2 < x1 + w1 && y1 < y2 + h2 && y2 < y1 + h1;
  }
  #rootFrame(node: NodeState): Box {
    const box = contentBox(node, this.labelBox);
    const bounds = new Bounds();
    bounds.addRect(toRoot(node), box ?? [0, 0, 0, 0]);
    return bounds.rect();
  }
  /**
   * The nodes under a point in `node`'s coordinates, front to back. A node counts when the point
   * is in its accumulated frame, so a node is found where only its children draw.
   */
  hits(node: NodeState, point: Readonly<Point>): NodeState[] {
    const found: Hit[] = [];
    this.#collect(node, point, 0, found);
    return found.sort((a, b) => b.z - a.z || b.order - a.order).map((hit) => hit.node);
  }
  #collect(node: NodeState, point: Readonly<Point>, z: number, found: Hit[]): void {
    for (const child of node.children) {
      if (child.hidden || child.alpha <= 0 || !this.contains(child, point)) continue;
      const depth = z + child.z;
      found.push({ node: child, z: depth, order: found.length });
      const inner = intoChild(child, point);
      if (inner) this.#collect(child, inner, depth, found);
    }
  }
}
interface Hit {
  readonly node: NodeState;
  readonly z: number;
  readonly order: number;
}

/** A point in a node's parent's coordinates, seen from the node; undefined at zero scale. */
export function intoChild(node: NodeState, [x, y]: Readonly<Point>): Point | undefined {
  const inverse = new Matrix().invert(node.placeIn(new Matrix(), new Matrix()));
  return inverse && [inverse.mapX(x, y), inverse.mapY(x, y)];
}
function ancestry(node: NodeState): NodeState[] {
  const path: NodeState[] = [];
  for (let at: NodeState | undefined = node; at; at = at.parent) path.unshift(at);
  return path;
}
/** The transform from a node's coordinates to `matrix`, or to the space its root node lies in. */
export function toRoot(node: NodeState, matrix = new Matrix()): Matrix {
  for (const at of ancestry(node)) at.placeIn(matrix, matrix);
  return matrix;
}
/** Moves a point from one node's coordinates to another's in the same tree. */
export function convertPoint([x, y]: Readonly<Point>, from: NodeState, to: NodeState): Point {
  if (from === to) return [x, y];
  const outward = toRoot(from),
    inverse = new Matrix().invert(toRoot(to));
  const rootX = outward.mapX(x, y),
    rootY = outward.mapY(x, y);
  return inverse ? [inverse.mapX(rootX, rootY), inverse.mapY(rootX, rootY)] : [rootX, rootY];
}
