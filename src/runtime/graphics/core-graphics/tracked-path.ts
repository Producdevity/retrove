import type { RasterContext } from "./bitmap-context";
import { applyToPoint, invert, type AffineTransform } from "./affine";
import { arcSegments, arcToSegments, currentPoint, pathEdges, type Point } from "./path-geometry";
import { ellipse, rectangle } from "./path-shapes";
import { mapped, type PathSink, type Segment } from "./paths";
import { intersectClip } from "./context-clip";
import type { ContextObject } from "./quartz-types";
import type { QuartzObjects } from "./quartz-objects";

const NO_SCALE = 1;
const HALF = 2;
const FULL_TURN = Math.PI * HALF;
/** The canvas path calls of a Quartz context, mirrored into the path CGContextCopyPath reads. */
export interface PathCanvas extends PathSink {
  beginPath(): void;
  rect(x: number, y: number, width: number, height: number): void;
  /** A closed ellipse inside the rectangle, as CGContextAddEllipseInRect adds one. */
  addEllipse(x: number, y: number, width: number, height: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number, clockwise: boolean): void;
  clip(rule?: CanvasFillRule): void;
}

export function canvasMatrix(canvas: Pick<RasterContext, "getTransform">): AffineTransform {
  const { a, b, c, d, e, f } = canvas.getTransform();
  return [a, b, c, d, e, f];
}
const first = (segment: Segment): Point => {
  switch (segment.op) {
    case "curve":
      return segment.first;
    case "quad":
      return segment.control;
    case "arcTo":
      return segment.from;
    case "close":
      return [0, 0];
    default:
      return segment.to;
  }
};

type Tracked = Pick<ContextObject, "canvas" | "path" | "clip">;
export class TrackedPath implements PathCanvas {
  constructor(private readonly object: Tracked) {}
  private get canvas(): RasterContext {
    return this.object.canvas;
  }
  /** Adds user-space segments to the tracked path as the canvas path holds them. */
  private record(segments: readonly Segment[]): void {
    const matrix = canvasMatrix(this.canvas),
      { path } = this.object;
    const map = ([x, y]: Point): Point => applyToPoint(matrix, x, y);
    for (const segment of segments) {
      const device = mapped(segment, map, NO_SCALE);
      if (!path.length && device.op !== "move" && device.op !== "close")
        path.push({ op: "move", to: first(device) });
      path.push(device);
    }
  }
  beginPath(): void {
    this.canvas.beginPath();
    this.object.path = [];
  }
  moveTo(x: number, y: number): void {
    this.canvas.moveTo(x, y);
    this.record([{ op: "move", to: [x, y] }]);
  }
  lineTo(x: number, y: number): void {
    this.canvas.lineTo(x, y);
    this.record([{ op: "line", to: [x, y] }]);
  }
  rect(x: number, y: number, width: number, height: number): void {
    this.canvas.rect(x, y, width, height);
    this.record(rectangle([x, y, width, height]));
  }
  addEllipse(x: number, y: number, width: number, height: number): void {
    const rx = Math.abs(width) / HALF,
      ry = Math.abs(height) / HALF,
      cx = x + width / HALF,
      cy = y + height / HALF;
    this.canvas.moveTo(cx + rx, cy);
    this.canvas.ellipse(cx, cy, rx, ry, 0, 0, FULL_TURN);
    this.canvas.closePath();
    this.record(ellipse([cx - rx, cy - ry, width, height]));
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    this.canvas.arcTo(x1, y1, x2, y2, radius);
    const device = currentPoint(this.object.path);
    const from = device && applyToPoint(invert(canvasMatrix(this.canvas)), device[0], device[1]);
    this.record(
      from ? arcToSegments(from, [x1, y1], [x2, y2], radius) : [{ op: "move", to: [x1, y1] }],
    );
  }
  arc(x: number, y: number, radius: number, start: number, end: number, clockwise: boolean): void {
    this.canvas.arc(x, y, radius, start, end, clockwise);
    this.record(arcSegments([x, y], radius, start, end, clockwise));
  }
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    this.canvas.bezierCurveTo(c1x, c1y, c2x, c2y, x, y);
    this.record([{ op: "curve", first: [c1x, c1y], second: [c2x, c2y], to: [x, y] }]);
  }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    this.canvas.quadraticCurveTo(cx, cy, x, y);
    this.record([{ op: "quad", control: [cx, cy], to: [x, y] }]);
  }
  closePath(): void {
    this.canvas.closePath();
    if (this.object.path.length) this.object.path.push({ op: "close" });
  }
  clip(rule?: CanvasFillRule): void {
    if (rule) this.canvas.clip(rule);
    else this.canvas.clip();
    intersectClip(this.object, pathEdges(this.object.path, true) ?? [0, 0, 0, 0]);
  }
}

export function trackedPath(objects: QuartzObjects, pointer: number): PathCanvas | null {
  const object = objects.context(pointer);
  return object ? new TrackedPath(object) : null;
}
