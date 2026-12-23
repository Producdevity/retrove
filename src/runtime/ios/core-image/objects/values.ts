import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument, type GuestArguments } from "../../objc/host";
import { float, floatsMethod } from "../../spritekit/host";
import type { Color } from "../image/raster";
import {
  CiClass,
  constructors,
  immutableValues,
  numbersIn,
  numberText,
  type CoreImage,
} from "./host";

const Count = { Point: 2, Triple: 3, Rect: 4, Transform: 6 } as const;
const COLOR_COMPONENTS = 4;

const floatsAt = (args: GuestArguments, count: number): number[] =>
  Array.from({ length: count }, (_, index) => float(args, index));

export function installVectors(ci: CoreImage): void {
  const { host, vectors } = ci,
    name = CiClass.Vector;
  host.hostClass(name, "NSObject");
  const define = (suffix: string, value: (args: GuestArguments) => number[] | undefined) =>
    constructors<readonly number[]>(
      ci,
      name,
      vectors,
      { make: `vectorWith${suffix}`, initialize: `initWith${suffix}` },
      value,
    );
  define("X:", (args) => floatsAt(args, 1));
  define("X:Y:", (args) => floatsAt(args, Count.Point));
  define("X:Y:Z:", (args) => floatsAt(args, Count.Triple));
  define("X:Y:Z:W:", (args) => floatsAt(args, Count.Rect));
  define("CGPoint:", (args) => floatsAt(args, Count.Point));
  define("CGRect:", (args) => floatsAt(args, Count.Rect));
  define("CGAffineTransform:", (args) => floatsAt(args, Count.Transform));
  define("Values:count:", (args) =>
    Array.from({ length: args(Argument.Second) }, (_, index) =>
      floatFromBits(host.read(args(Argument.First) + index * WORD_BYTES)),
    ),
  );
  define("String:", (args) => numbersIn(host.text(args(Argument.First))));
  const valuesOf = (self: number) => vectors.get(self) ?? [];
  ["X", "Y", "Z", "W"].forEach((selector, index) =>
    host.method(name, false, selector, (self) => floatBits(valuesOf(self)[index] ?? 0)),
  );
  host.method(name, false, "count", (self) => valuesOf(self).length);
  host.method(name, false, "valueAtIndex:", (self, args) =>
    floatBits(valuesOf(self)[args(Argument.First)] ?? 0),
  );
  host.method(name, false, "stringRepresentation", (self) =>
    host.string(`[${valuesOf(self).map(numberText).join(" ")}]`),
  );
  host.method(name, false, "description", (self) =>
    host.string(`[${valuesOf(self).map(numberText).join(" ")}]`),
  );
  for (const [selector, count] of [
    ["CGPointValue", Count.Point],
    ["CGRectValue", Count.Rect],
    ["CGAffineTransformValue", Count.Transform],
  ] as const)
    floatsMethod(host, name, false, selector, (self) =>
      Array.from({ length: count }, (_, index) => valuesOf(self)[index] ?? 0),
    );
  immutableValues(ci, name, vectors);
}

/** Components beyond the ones given are 0, and the alpha 1. */
const colorFrom = ([red = 0, green = 0, blue = 0, alpha = 1]: readonly number[]): Color => [
  red,
  green,
  blue,
  alpha,
];
export function installColors(ci: CoreImage): void {
  const { host, colors } = ci,
    name = CiClass.Color;
  host.hostClass(name, "NSObject");
  const define = (suffix: string, value: (args: GuestArguments) => Color | undefined) =>
    constructors<Color>(
      ci,
      name,
      colors,
      { make: `colorWith${suffix}`, initialize: `initWith${suffix}` },
      value,
    );
  define("Red:green:blue:", (args) => colorFrom(floatsAt(args, Count.Triple)));
  define("Red:green:blue:alpha:", (args) => colorFrom(floatsAt(args, COLOR_COMPONENTS)));
  define("CGColor:", (args) => ci.graphics().colors.rgba(args(Argument.First)));
  define("String:", (args) => colorFrom(numbersIn(host.text(args(Argument.First)))));
  const colorOf = (self: number) => colors.get(self) ?? colorFrom([]);
  ["red", "green", "blue", "alpha"].forEach((selector, index) =>
    host.method(name, false, selector, (self) => floatBits(colorOf(self)[index] ?? 0)),
  );
  host.method(name, false, "numberOfComponents", () => COLOR_COMPONENTS);
  // The array belongs to the color and goes with it.
  const arrays = new Map<number, number>(),
    { ownership, memory } = host.core;
  ownership.onDestroy((self) => void arrays.delete(self));
  host.method(name, false, "components", (self) => {
    let array = arrays.get(self);
    if (array === undefined) {
      array = memory.zero(COLOR_COMPONENTS * WORD_BYTES);
      ownership.owned.get(self)?.buffers.push(array);
      arrays.set(self, array);
      for (const [index, value] of colorOf(self).entries())
        memory.write(array + index * WORD_BYTES, floatBits(value));
    }
    return array;
  });
  let space = 0;
  host.method(name, false, "colorSpace", async () => {
    space ||= Number(await ci.graphics().funcs["_CGColorSpaceCreateDeviceRGB"]?.(() => 0));
    return space;
  });
  for (const selector of ["stringRepresentation", "description"])
    host.method(name, false, selector, (self) =>
      host.string(colorOf(self).map(numberText).join(" ")),
    );
  immutableValues(ci, name, colors);
}
