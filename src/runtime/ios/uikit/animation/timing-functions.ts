import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import type { FoundationHost } from "../../objc/host";

export const TimingSymbols = {
  _kCAMediaTimingFunctionLinear: "linear",
  _kCAMediaTimingFunctionEaseIn: "easeIn",
  _kCAMediaTimingFunctionEaseOut: "easeOut",
  _kCAMediaTimingFunctionEaseInEaseOut: "easeInEaseOut",
  _kCAMediaTimingFunctionDefault: "default",
} as const;
export type Curve = readonly [x1: number, y1: number, x2: number, y2: number];
export const LINEAR: Curve = [0, 0, 1, 1];
const Ease = { In: 0.42, Out: 0.58 } as const;
const Default = { Edge: 0.25, Lift: 0.1 } as const;
/** Control points documented for Core Animation's named timing functions. */
const NAMED = new Map<string, Curve>([
  [TimingSymbols._kCAMediaTimingFunctionLinear, LINEAR],
  [TimingSymbols._kCAMediaTimingFunctionEaseIn, [Ease.In, 0, 1, 1]],
  [TimingSymbols._kCAMediaTimingFunctionEaseOut, [0, 0, Ease.Out, 1]],
  [TimingSymbols._kCAMediaTimingFunctionEaseInEaseOut, [Ease.In, 0, Ease.Out, 1]],
  [TimingSymbols._kCAMediaTimingFunctionDefault, [Default.Edge, Default.Lift, Default.Edge, 1]],
]);
const TIMING_CLASS = "CAMediaTimingFunction";
const CUBIC = 3;
const HALF = 0.5;
const SOLVER_STEPS = 24;
const Control = { X1: 0, Y1: 1, X2: 2, Y2: 3 } as const;

const bezier = (first: number, second: number, t: number): number => {
  const rest = 1 - t;
  return CUBIC * rest * rest * t * first + CUBIC * rest * t * t * second + t * t * t;
};

/** The eased progress for linear `progress` from 0 to 1. */
export function ease([x1, y1, x2, y2]: Curve, progress: number): number {
  if (progress <= 0 || progress >= 1 || (x1 === y1 && x2 === y2)) return progress;
  let low = 0,
    high = 1;
  for (let step = 0; step < SOLVER_STEPS; step++) {
    const middle = (low + high) * HALF;
    if (bezier(x1, x2, middle) < progress) low = middle;
    else high = middle;
  }
  return bezier(y1, y2, (low + high) * HALF);
}

type TimingHost = Pick<
  FoundationHost,
  "hostClass" | "method" | "alloc" | "destroy" | "autorelease" | "text" | "write"
>;
const POINT_COMPONENTS = 2;
const CONTROL_POINTS = 4;
/** CAMediaTimingFunction objects. Returns a lookup for their curves. */
export function installTimingFunctions(host: TimingHost): (pointer: number) => Curve {
  host.hostClass(TIMING_CLASS, "NSObject");
  const curves = new Map<number, Curve>();
  const points = (args: (index: number) => number): Curve => [
    floatFromBits(args(Control.X1)),
    floatFromBits(args(Control.Y1)),
    floatFromBits(args(Control.X2)),
    floatFromBits(args(Control.Y2)),
  ];
  host.method(TIMING_CLASS, true, "functionWithName:", (self, args) => {
    const pointer = host.alloc(self);
    curves.set(pointer, (args(0) && NAMED.get(host.text(args(0)))) || LINEAR);
    return host.autorelease(pointer);
  });
  host.method(TIMING_CLASS, true, "functionWithControlPoints::::", (self, args) => {
    const pointer = host.alloc(self);
    curves.set(pointer, points(args));
    return host.autorelease(pointer);
  });
  host.method(TIMING_CLASS, false, "initWithControlPoints::::", (self, args) => {
    curves.set(self, points(args));
    return self;
  });
  host.method(TIMING_CLASS, false, "getControlPointAtIndex:values:", (self, args) => {
    const [x1, y1, x2, y2] = curves.get(self) ?? LINEAR;
    const points = [0, 0, x1, y1, x2, y2, 1, 1];
    const index = args(0);
    if (index >= CONTROL_POINTS || !args(1)) return;
    for (let component = 0; component < POINT_COMPONENTS; component++)
      host.write(
        args(1) + component * WORD_BYTES,
        floatBits(points[index * POINT_COMPONENTS + component] ?? 0),
      );
  });
  host.method(TIMING_CLASS, false, "dealloc", (self) => {
    curves.delete(self);
    host.destroy(self);
  });
  return (pointer) => curves.get(pointer) ?? LINEAR;
}
