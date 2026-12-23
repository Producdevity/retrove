import { CMYK_COMPONENTS, cmykToRgba } from "../../graphics/core-graphics/cmyk";
import { labToRgb } from "../../graphics/core-graphics/lab";
import type { NewObject, SpaceObject } from "../../graphics/core-graphics/quartz-types";
import { view } from "../../graphics/core-graphics/font-tables";
import type { FrameworkHost } from "../frameworks/framework";
import type { GuestFunctions } from "../objc/runtime-functions";

const Indexed = { Base: 0, Last: 1, Table: 2 } as const;
const Lab = { White: 0, Range: 2 } as const;
const LAST_INDEX = 255;
const BYTE_MAXIMUM = 255;
const RGB_COMPONENTS = 3;
const TRIPLE = 3;
const RANGE_FLOATS = 4;
const LIGHTEST = 100;
/** The a and b limits of a Lab space that names none. */
const DEFAULT_RANGE = [-LIGHTEST, LIGHTEST, -LIGHTEST, LIGHTEST];
/** Where an ICC profile says it is one, and what colors it is for. */
const Profile = { Space: 16, Signature: 36, Size: 128 } as const;
const SIGNATURE = "acsp";
const TAG_BYTES = 4;
type Conversion = Pick<SpaceObject, "components" | "model" | "toRgba" | "ranges">;
const LAB: Conversion = {
  components: RGB_COMPONENTS,
  model: "lab",
  toRgba: ([lightness = 0, a = 0, b = 0, alpha = 1]) => [...labToRgb([lightness, a, b]), alpha],
  ranges: [0, LIGHTEST, ...DEFAULT_RANGE],
};
const PROFILES: ReadonlyMap<string, Conversion> = new Map([
  ["GRAY", { components: 1 }],
  ["RGB ", { components: RGB_COMPONENTS }],
  ["CMYK", { components: CMYK_COMPONENTS, model: "cmyk", toRgba: cmykToRgba }],
  ["Lab ", LAB],
]);
const tagAt = (bytes: Uint8Array, at: number) =>
  String.fromCharCode(...bytes.subarray(at, at + TAG_BYTES));
/** The kind of colors a profile describes; undefined when the bytes are not a profile. */
export function profileSpace(bytes: Uint8Array): Conversion | undefined {
  if (bytes.length < Profile.Size || view(bytes).getUint32(0) > bytes.length) return undefined;
  return tagAt(bytes, Profile.Signature) === SIGNATURE
    ? PROFILES.get(tagAt(bytes, Profile.Space))
    : undefined;
}

/** Lab and indexed color spaces, and the ones that ICC profiles describe. */
export function spaceFunctions({ core }: FrameworkHost): GuestFunctions {
  const objects = () => core.ownership.coreGraphics?.parts.objects;
  const add = (space: Omit<Extract<NewObject, { kind: "space" }>, "kind">) =>
    objects()?.add({ kind: "space", ...space }) ?? 0;
  return {
    _CGColorSpaceCreateLab: (args) => {
      if (!args(Lab.White)) return 0;
      const quartz = objects(),
        white = quartz?.floats(args(Lab.White), TRIPLE) ?? [];
      if (!white.every((value) => value > 0)) return 0;
      const limits = args(Lab.Range) ? quartz?.floats(args(Lab.Range), RANGE_FLOATS) : undefined;
      return add({ ...LAB, ranges: [0, LIGHTEST, ...(limits ?? DEFAULT_RANGE)] });
    },
    _CGColorSpaceCreateIndexed: (args) => {
      const quartz = objects(),
        base = quartz?.space(args(Indexed.Base)),
        last = args(Indexed.Last);
      if (!quartz || !base || !args(Indexed.Table) || last > LAST_INDEX) return 0;
      if (base.model === "pattern" || base.model === "indexed") return 0;
      const { components, toRgba, ranges } = base,
        table = core.guest.cpu.read(args(Indexed.Table), (last + 1) * components).slice();
      const pointer = add({
        components: 1,
        model: "indexed",
        base: args(Indexed.Base),
        table,
        toRgba: ([index = 0, alpha = 1]) => {
          const entry = Math.min(last, Math.max(0, Math.round(index))) * components;
          const values = Array.from({ length: components }, (_, component) => {
            const share = (table[entry + component] ?? 0) / BYTE_MAXIMUM,
              low = ranges?.[component + component] ?? 0,
              high = ranges?.[component + component + 1] ?? 1;
            return low + share * (high - low);
          });
          if (toRgba) return toRgba([...values, alpha]);
          const [red = 0, green = red, blue = red] = values;
          return [red, green, blue, alpha];
        },
      });
      if (pointer) quartz.retain(args(Indexed.Base));
      return pointer;
    },
    _CGColorSpaceGetColorTable: (args) => {
      const table = objects()?.space(args(0))?.table;
      if (table && args(1)) core.guest.cpu.write(args(1), table);
    },
    _CGColorSpaceCreateWithICCProfile: (args) => {
      const bytes = objects()?.objc.imageIo?.dataBytes(args(0)),
        space = bytes && profileSpace(bytes);
      return space ? add({ ...space, profile: bytes }) : 0;
    },
    _CGColorSpaceCopyICCProfile: (args) => {
      const profile = objects()?.space(args(0))?.profile;
      return profile ? (objects()?.objc.imageIo?.create(profile.slice()) ?? 0) : 0;
    },
  };
}
