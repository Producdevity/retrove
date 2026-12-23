import type { ColorConversion, SpaceObject } from "./quartz-types";
import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import { componentColor } from "./context-drawing";
import { QuartzTable, type TableMemory } from "./quartz-table";

export type Stop = readonly [offset: number, color: string];
export type GradientCanvas = Pick<
  CanvasRenderingContext2D,
  | "createLinearGradient"
  | "createRadialGradient"
  | "fillStyle"
  | "save"
  | "restore"
  | "getTransform"
> & {
  fill(path: Path2D): void;
  readonly canvas: { readonly width: number; readonly height: number };
};
interface GradientHost extends TableMemory {
  floats(address: number, count: number): number[];
  space(pointer: number): Pick<SpaceObject, "components" | "toRgba"> | undefined;
  /** The RGBA of every CGColor in a CFArray, or undefined when one is not a CGColor. */
  colors(array: number): readonly (readonly number[])[] | undefined;
  /** Runs a drawing operation on a context, keeping bitmap memory in sync. */
  paint(pointer: number, draw: (canvas: GradientCanvas) => void): void;
}
export const Option = { BeforeStart: 1, AfterEnd: 2 } as const;
const Linear = {
  Context: 0,
  Gradient: 1,
  StartX: 2,
  StartY: 3,
  EndX: 4,
  EndY: 5,
  Options: 6,
} as const;
const Radial = {
  Context: 0,
  Gradient: 1,
  StartX: 2,
  StartY: 3,
  StartRadius: 4,
  EndX: 5,
  EndY: 6,
  EndRadius: 7,
  Options: 8,
} as const;
const CreateColors = { Space: 0, Colors: 1, Locations: 2 } as const;
const Create = { Space: 0, Components: 1, Locations: 2, Count: 3 } as const;

/** Color stops for CGGradientCreateWithColorComponents; locations default to even spacing. */
export function gradientStops(
  components: readonly number[],
  locations: readonly number[] | undefined,
  count: number,
  perColor: number,
  convert?: ColorConversion,
): Stop[] {
  return Array.from({ length: count }, (_, index) => {
    const offset = locations?.[index] ?? (count > 1 ? index / (count - 1) : 0);
    const values = components.slice(index * perColor, (index + 1) * perColor);
    return [Math.min(1, Math.max(0, offset)), componentColor(convert?.(values) ?? values)];
  });
}

/** The user-space quadrilateral a linear gradient paints, extended past its ends when asked. */
export function linearBand(
  start: readonly [number, number],
  end: readonly [number, number],
  options: number,
  extent: number,
): [number, number][] | undefined {
  const dx = end[0] - start[0],
    dy = end[1] - start[1],
    length = Math.hypot(dx, dy);
  if (!length) return undefined;
  const ux = dx / length,
    uy = dy / length;
  const before = options & Option.BeforeStart ? extent : 0,
    after = options & Option.AfterEnd ? extent : 0;
  const from = [start[0] - ux * before, start[1] - uy * before] as const,
    to = [end[0] + ux * after, end[1] + uy * after] as const;
  const nx = -uy * extent,
    ny = ux * extent;
  return [
    [from[0] + nx, from[1] + ny],
    [to[0] + nx, to[1] + ny],
    [to[0] - nx, to[1] - ny],
    [from[0] - nx, from[1] - ny],
  ];
}

/** The canvas corners in user space, in drawing order. */
export function userCorners(canvas: GradientCanvas): [number, number][] {
  const inverse = canvas.getTransform().inverse(),
    { width, height } = canvas.canvas;
  return [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ].map(([x = 0, y = 0]) => {
    const point = inverse.transformPoint({ x, y });
    return [point.x, point.y];
  });
}
/** A length from `origin` that reaches past every canvas corner. */
export function reach(
  origin: readonly [number, number],
  corners: readonly [number, number][],
): number {
  return Math.max(...corners.map(([x, y]) => Math.hypot(x - origin[0], y - origin[1]))) + 1;
}
const CIRCLE_SEGMENTS = 64;
const FULL_TURN = Math.PI + Math.PI;
export function circle(x: number, y: number, radius: number): [number, number][] {
  return Array.from({ length: CIRCLE_SEGMENTS }, (_, index) => {
    const angle = (index / CIRCLE_SEGMENTS) * FULL_TURN;
    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
  });
}

/** Fills the polygons with the style, restoring the canvas state; a reversed ring is a hole. */
export const fillRings = (
  canvas: GradientCanvas,
  style: CanvasGradient,
  rings: readonly (readonly [number, number][])[],
) => {
  const path = new Path2D();
  for (const ring of rings) {
    ring.forEach(([x, y], index) => (index ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
  }
  canvas.save();
  try {
    canvas.fillStyle = style;
    canvas.fill(path);
  } finally {
    canvas.restore();
  }
};
const fillPolygon = (canvas: GradientCanvas, style: CanvasGradient, polygon: [number, number][]) =>
  fillRings(canvas, style, [polygon]);
export const styled = (style: CanvasGradient, stops: readonly Stop[]) => {
  for (const [offset, color] of stops) style.addColorStop(offset, color);
  return style;
};

export function gradientImports(host: GradientHost) {
  const gradients = new QuartzTable<Stop[]>(host);
  const createFromColors = (args: GuestArguments): number => {
    const colors = host.colors(args(CreateColors.Colors));
    if (!colors?.length) return 0;
    const flat = colors.flat();
    const locations = args(CreateColors.Locations)
      ? host.floats(args(CreateColors.Locations), colors.length)
      : undefined;
    return gradients.add(
      gradientStops(flat, locations, colors.length, flat.length / colors.length),
    );
  };
  const imports = {
    _CGGradientCreateWithColorComponents: (args: GuestArguments) => {
      const { components, toRgba } = host.space(args(Create.Space)) ?? {},
        count = args(Create.Count);
      if (!components || !args(Create.Components) || count <= 0) return 0;
      const perColor = components + 1;
      return gradients.add(
        gradientStops(
          host.floats(args(Create.Components), count * perColor),
          args(Create.Locations) ? host.floats(args(Create.Locations), count) : undefined,
          count,
          perColor,
          toRgba,
        ),
      );
    },
    _CGGradientCreateWithColors: (args: GuestArguments) => createFromColors(args),
    _CGGradientRetain: (args: GuestArguments) => (args(0) ? gradients.retain(args(0)) : 0),
    _CGGradientRelease: (args: GuestArguments) => gradients.release(args(0)),
    _CGContextDrawLinearGradient: (args: GuestArguments) => {
      const stops = gradients.get(args(Linear.Gradient));
      if (!stops) return;
      const point = (x: number, y: number) =>
        [floatFromBits(args(x)), floatFromBits(args(y))] as const;
      const start = point(Linear.StartX, Linear.StartY),
        end = point(Linear.EndX, Linear.EndY);
      host.paint(args(Linear.Context), (canvas) => {
        const band = linearBand(
          start,
          end,
          args(Linear.Options),
          reach(start, userCorners(canvas)),
        );
        if (band)
          fillPolygon(canvas, styled(canvas.createLinearGradient(...start, ...end), stops), band);
      });
    },
    _CGContextDrawRadialGradient: (args: GuestArguments) => {
      const stops = gradients.get(args(Radial.Gradient));
      if (!stops) return;
      const value = (index: number) => floatFromBits(args(index));
      host.paint(args(Radial.Context), (canvas) => {
        const style = canvas.createRadialGradient(
          value(Radial.StartX),
          value(Radial.StartY),
          Math.max(0, value(Radial.StartRadius)),
          value(Radial.EndX),
          value(Radial.EndY),
          Math.max(0, value(Radial.EndRadius)),
        );
        const area =
          args(Radial.Options) & Option.AfterEnd
            ? userCorners(canvas)
            : circle(value(Radial.EndX), value(Radial.EndY), Math.max(0, value(Radial.EndRadius)));
        fillPolygon(canvas, styled(style, stops), area);
      });
    },
  };
  return { imports, gradients };
}
