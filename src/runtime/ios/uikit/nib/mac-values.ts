import { floatBits } from "../../abi/scalars";
import { geometryValues } from "../../foundation/archives/geometry-coding";
import type { ArchiveFields, ArchiveGraph } from "../../foundation/archives/graph";
import { Components } from "./geometry";

const COLOR_SPACE = "NSColorSpace";
/** The kinds of NSColor whose components stand in the archive itself. */
const ColorSpace = { CalibratedRGB: 1, DeviceRGB: 2, CalibratedWhite: 3, DeviceWhite: 4 } as const;
const RGB_COUNT = 3;
/** macOS's color class and the private UIKit ones, which archives in iOS apps name. */
const COLOR_CLASSES = [
  "NSColor",
  "UICGColor",
  "UIDeviceRGBColor",
  "UIDeviceWhiteColor",
  "UICachedDeviceRGBColor",
  "UICachedDeviceWhiteColor",
] as const;
const STAND_INS: ReadonlyMap<string, string> = new Map(
  COLOR_CLASSES.map((name) => [name, "UIColor"]),
);
/** The class that takes the place of one this system lacks. */
export const standIn = (name: string): string => STAND_INS.get(name) ?? name;

const GEOMETRY = [
  ["NS.pointval", "valueWithCGPoint:", Components.Point],
  ["NS.sizeval", "valueWithCGSize:", Components.Point],
  ["NS.rectval", "valueWithCGRect:", Components.Rectangle],
] as const;

/** The numbers of an NSRGB or NSWhite entry: ASCII text that may end with a NUL. */
function components(value: unknown, count: number): number[] {
  const text = value instanceof Uint8Array ? new TextDecoder().decode(value) : "";
  const numbers = text.replaceAll("\0", "").trim().split(/\s+/).map(Number);
  if (numbers.length < count || !numbers.every(Number.isFinite))
    throw new Error("Invalid archived NSColor components");
  return numbers;
}
/** The UIColor factory call that makes an archived NSColor. */
function colorCall(fields: ArchiveFields): readonly [string, number[]] {
  switch (fields[COLOR_SPACE]) {
    case ColorSpace.CalibratedRGB:
    case ColorSpace.DeviceRGB: {
      const [red = 0, green = 0, blue = 0, alpha = 1] = components(fields.NSRGB, RGB_COUNT);
      return ["colorWithRed:green:blue:alpha:", [red, green, blue, alpha]];
    }
    case ColorSpace.CalibratedWhite:
    case ColorSpace.DeviceWhite: {
      const [white = 0, alpha = 1] = components(fields.NSWhite, 1);
      return ["colorWithWhite:alpha:", [white, alpha]];
    }
    default:
      throw new Error("Unsupported archived NSColor space");
  }
}

interface ValueHost {
  classNamed(name: string): number;
  send(receiver: number, selector: string, args: number[]): Promise<number>;
  text(pointer: number): string;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
}
/**
 * Decodes an NSColor and an NSValue with a point, size or rectangle, as macOS archives them;
 * undefined for anything else.
 */
export function macValues(host: ValueHost) {
  /** Puts what a factory returns in place of the object the archive allocated. */
  const replace = async (pointer: number, cls: string, selector: string, floats: number[]) => {
    const made = await host.send(host.classNamed(cls), selector, floats.map(floatBits));
    host.retain(made);
    await host.release(pointer);
    return made;
  };
  return async (
    pointer: number,
    name: string,
    fields: ArchiveFields,
    graph: ArchiveGraph,
  ): Promise<number | undefined> => {
    if (standIn(name) === "UIColor") {
      if (fields[COLOR_SPACE] === undefined || fields.UIColorComponentCount !== undefined)
        return undefined;
      return replace(pointer, "UIColor", ...colorCall(fields));
    }
    if (name !== "NSValue") return undefined;
    for (const [key, selector, count] of GEOMETRY) {
      if (fields[key] === undefined) continue;
      const text = host.text(await graph.decode(fields[key]));
      return replace(pointer, name, selector, geometryValues(text, count));
    }
    return undefined;
  };
}
