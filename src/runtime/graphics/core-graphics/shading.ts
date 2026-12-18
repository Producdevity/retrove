import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { FunctionObject } from "./cg-function";
import type { Imports } from "./context-calls";
import {
  circle,
  fillRings,
  linearBand,
  Option,
  reach,
  styled,
  userCorners,
  type GradientCanvas,
  type Stop,
} from "./gradients";
import { QuartzTable, type TableMemory } from "./quartz-table";

type Point = readonly [number, number];
export interface ShadingObject {
  readonly space: number;
  readonly fn: number;
  readonly start: Point;
  readonly end: Point;
  /** Both zero for an axial shading. */
  readonly startRadius: number;
  readonly endRadius: number;
  readonly extendStart: boolean;
  readonly extendEnd: boolean;
  readonly radial: boolean;
  /** The sampled color stops, filled in the first time the shading is drawn. */
  stops?: Promise<Stop[] | undefined> | undefined;
}
export interface ShadingHost extends TableMemory {
  /** The function behind a CGFunction handle. */
  functionOf(pointer: number): FunctionObject | undefined;
  /** The outputs of a CGFunction for the inputs, or undefined when it cannot be called. */
  evaluate(pointer: number, inputs: readonly number[]): Promise<number[] | undefined>;
  /** Components of a color space, or undefined for anything else. */
  components(space: number): number | undefined;
  /** The CSS color for components (alpha last) in a color space. */
  color(space: number, values: readonly number[]): string;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
  paint(context: number, draw: (canvas: GradientCanvas) => void): void;
}
const Axial = { Space: 0, StartX: 1, StartY: 2, EndX: 3, EndY: 4, Function: 5, Extend: 6 } as const;
const Radial = {
  Space: 0,
  StartX: 1,
  StartY: 2,
  StartRadius: 3,
  EndX: 4,
  EndY: 5,
  EndRadius: 6,
  Function: 7,
  Extend: 8,
} as const;
const Draw = { Context: 0, Shading: 1 } as const;
/** A C bool travels in the low byte of its word. */
const BOOL_MASK = 0xff;
/** The function is sampled at this many intervals along its domain. */
const SAMPLES = 64;
/** A one-input function has one [low, high] pair as its domain. */
const DOMAIN_BOUNDS = 2;

const flag = (args: GuestArguments, index: number): boolean => Boolean(args(index) & BOOL_MASK);
const value = (args: GuestArguments, index: number): number => floatFromBits(args(index));

/** Paints the shading over the whole clip, as Quartz paints one into the current clip. */
export function drawShading(
  canvas: GradientCanvas,
  shading: ShadingObject,
  stops: readonly Stop[],
) {
  const { start, end, extendStart, extendEnd } = shading;
  if (!shading.radial) {
    const options = (extendStart ? Option.BeforeStart : 0) | (extendEnd ? Option.AfterEnd : 0);
    const band = linearBand(start, end, options, reach(start, userCorners(canvas)));
    if (band)
      fillRings(canvas, styled(canvas.createLinearGradient(...start, ...end), stops), [band]);
    return;
  }
  const startRadius = Math.max(0, shading.startRadius),
    endRadius = Math.max(0, shading.endRadius);
  const style = styled(
    canvas.createRadialGradient(...start, startRadius, ...end, endRadius),
    stops,
  );
  const area = extendEnd ? userCorners(canvas) : circle(...end, endRadius);
  const hole = !extendStart && startRadius > 0 ? [circle(...start, startRadius).reverse()] : [];
  fillRings(canvas, style, [area, ...hole]);
}

async function sampleStops(host: ShadingHost, shading: ShadingObject): Promise<Stop[] | undefined> {
  const fn = host.functionOf(shading.fn),
    components = host.components(shading.space);
  if (!fn || components === undefined) return undefined;
  const [from = 0, to = 1] = fn.domain;
  const stops: Stop[] = [];
  for (let index = 0; index <= SAMPLES; index++) {
    const offset = index / SAMPLES;
    const output = await host.evaluate(shading.fn, [from + (to - from) * offset]);
    if (!output) return undefined;
    const alpha = output[components] ?? 1;
    stops.push([offset, host.color(shading.space, [...output.slice(0, components), alpha])]);
  }
  return stops;
}

/** CGShading: axial and radial shadings that sample a CGFunction into color stops. */
export function shadingImports(host: ShadingHost) {
  const shadings = new QuartzTable<ShadingObject>(host, async ({ space, fn }) => {
    await host.release(space);
    await host.release(fn);
  });
  const create = (space: number, fn: number, shading: Omit<ShadingObject, "space" | "fn">) => {
    const function_ = host.functionOf(fn),
      components = host.components(space);
    const outputs = function_?.rangeDimension;
    if (components === undefined || (outputs !== components && outputs !== components + 1))
      return 0;
    if (!function_ || function_.domain.length !== DOMAIN_BOUNDS) return 0;
    const pointer = shadings.add({ ...shading, space, fn });
    if (pointer) {
      host.retain(space);
      host.retain(fn);
    }
    return pointer;
  };
  const imports: Imports = {
    _CGShadingCreateAxial: (a) =>
      create(a(Axial.Space), a(Axial.Function), {
        start: [value(a, Axial.StartX), value(a, Axial.StartY)],
        end: [value(a, Axial.EndX), value(a, Axial.EndY)],
        startRadius: 0,
        endRadius: 0,
        extendStart: flag(a, Axial.Extend),
        extendEnd: flag(a, Axial.Extend + 1),
        radial: false,
      }),
    _CGShadingCreateRadial: (a) =>
      create(a(Radial.Space), a(Radial.Function), {
        start: [value(a, Radial.StartX), value(a, Radial.StartY)],
        end: [value(a, Radial.EndX), value(a, Radial.EndY)],
        startRadius: value(a, Radial.StartRadius),
        endRadius: value(a, Radial.EndRadius),
        extendStart: flag(a, Radial.Extend),
        extendEnd: flag(a, Radial.Extend + 1),
        radial: true,
      }),
    _CGShadingRetain: (a) => (a(0) ? shadings.retain(a(0)) : 0),
    _CGShadingRelease: (a) => shadings.release(a(0)),
    _CGContextDrawShading: async (a) => {
      const shading = shadings.get(a(Draw.Shading));
      if (!shading) return;
      shading.stops ??= sampleStops(host, shading);
      const stops = await shading.stops;
      if (!stops) {
        shading.stops = undefined;
        return;
      }
      host.paint(a(Draw.Context), (canvas) => drawShading(canvas, shading, stops));
    },
  };
  return { imports, shadings };
}
