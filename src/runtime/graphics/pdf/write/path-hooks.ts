import { applyToPoint, type AffineTransform } from "../../core-graphics/affine";
import type { RasterContext } from "../../core-graphics/bitmap-context";
import { arcSegments } from "../../core-graphics/path-geometry";
import { roundedRectangle } from "../../core-graphics/path-shapes";
import { mapped, replay } from "../../core-graphics/paths";
import type { TrackedPath } from "../../core-graphics/tracked-path";

/** A function that stands in for a canvas method. */
export type Hook = (...args: never[]) => unknown;

/** The path calls of a canvas, which the tracked path hears too. */
export function pathHooks(path: TrackedPath): Record<string, Hook> {
  const ellipse = (
    ...[x, y, rx, ry, turn, start, end, reverse = false]: Parameters<RasterContext["ellipse"]>
  ) => {
    const cos = Math.cos(turn),
      sin = Math.sin(turn);
    const place: AffineTransform = [rx * cos, rx * sin, -ry * sin, ry * cos, x, y];
    const segments = arcSegments([0, 0], 1, start, end, reverse);
    replay(
      path,
      segments.map((segment) => mapped(segment, ([px, py]) => applyToPoint(place, px, py), 1)),
    );
  };
  return {
    beginPath: () => path.beginPath(),
    moveTo: (x: number, y: number) => path.moveTo(x, y),
    lineTo: (x: number, y: number) => path.lineTo(x, y),
    rect: (...box: [number, number, number, number]) => path.rect(...box),
    arcTo: (...corner: [number, number, number, number, number]) => path.arcTo(...corner),
    arc: (
      ...[x, y, radius, start, end, reverse = false]: [
        ...[number, number, number, number, number],
        boolean?,
      ]
    ) => path.arc(x, y, radius, start, end, reverse),
    ellipse,
    roundRect: (x: number, y: number, width: number, height: number, radius: number) =>
      replay(path, roundedRectangle([x, y, width, height, radius, radius])),
    bezierCurveTo: (...points: [number, number, number, number, number, number]) =>
      path.bezierCurveTo(...points),
    quadraticCurveTo: (...points: [number, number, number, number]) =>
      path.quadraticCurveTo(...points),
    closePath: () => path.closePath(),
  };
}
