import { floatBits, floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { QuartzTable } from "../core-graphics/quartz-table";
import { storeFloats } from "../core-graphics/struct-store";
import { systemFamily, type Face } from "./faces";
import { createFont, FontTrait, scaledFont, type CtFont } from "./fonts";
import { requireIdentity } from "./guest-values";
import type { CoreTextPlatform } from "./host";

const Arg = { Name: 0, Size: 1, Font: 0, Stret: 1 } as const;
const Copy = { Font: 0, Size: 1, Matrix: 2, Attributes: 3, Family: 3 } as const;
const Traits = { Font: 0, Size: 1, Matrix: 2, Value: 3, Mask: 4 } as const;
const IDENTITY = [1, 0, 0, 1, 0, 0] as const;
const STYLE_TRAITS = FontTrait.Bold | FontTrait.Italic;

function refuseAttributes(pointer: number): void {
  if (pointer) throw new Error("A CTFont made with a font descriptor is not supported.");
}
/** The faces of the family `name` stands for, the app's own fonts first. */
function familyFaces(platform: CoreTextPlatform, name: string): Face[] {
  const wanted = name.toLowerCase();
  const own = platform.installed
    .all()
    .map((font) => font.face)
    .filter((face) => face.family.toLowerCase() === wanted);
  return [...own, ...systemFamily(name)];
}

/** CTFonts made from other fonts. */
function derivedFonts(platform: CoreTextPlatform, fonts: QuartzTable<CtFont>): Imports {
  const { host, memory, graphicsFonts } = platform;
  const sized = (font: CtFont, bits: number) => floatFromBits(bits) || font.size;
  return {
    _CTFontCreateWithGraphicsFont: (a: GuestArguments) => {
      const face = graphicsFonts.get(a(Copy.Font))?.face;
      requireIdentity(memory, a(Copy.Matrix));
      refuseAttributes(a(Copy.Attributes));
      return face ? fonts.add(scaledFont(face, floatFromBits(a(Copy.Size)))) : 0;
    },
    _CTFontCopyGraphicsFont: (a: GuestArguments) => {
      const face = fonts.get(a(Copy.Font))?.face;
      refuseAttributes(a(1));
      if (!face) return 0;
      const installed = platform.installed.all().find((font) => font.face === face);
      return graphicsFonts.add({ face, installed });
    },
    _CTFontCreateCopyWithAttributes: (a: GuestArguments) => {
      const font = fonts.get(a(Copy.Font));
      requireIdentity(memory, a(Copy.Matrix));
      refuseAttributes(a(Copy.Attributes));
      return font ? fonts.add(scaledFont(font.face, sized(font, a(Copy.Size)))) : 0;
    },
    _CTFontCreateCopyWithSymbolicTraits: (a: GuestArguments) => {
      const font = fonts.get(a(Traits.Font));
      requireIdentity(memory, a(Traits.Matrix));
      if (!font) return 0;
      const mask = a(Traits.Mask),
        wanted = ((font.traits & ~mask) | (a(Traits.Value) & mask)) & STYLE_TRAITS;
      const face = [font.face, ...familyFaces(platform, font.family)].find(
        (each) => (each.traits & STYLE_TRAITS) === wanted,
      );
      return face ? fonts.add(scaledFont(face, sized(font, a(Traits.Size)))) : 0;
    },
    _CTFontCreateCopyWithFamily: (a: GuestArguments) => {
      const font = fonts.get(a(Copy.Font)),
        family = host.text(a(Copy.Family));
      requireIdentity(memory, a(Copy.Matrix));
      if (!font || family === undefined) return 0;
      const face = familyFaces(platform, family).find(
        (each) => (each.traits & STYLE_TRAITS) === (font.traits & STYLE_TRAITS),
      );
      return face ? fonts.add(scaledFont(face, sized(font, a(Copy.Size)))) : 0;
    },
  };
}

/** CTFont creation and metrics. */
export function fontImports(platform: CoreTextPlatform, fonts: QuartzTable<CtFont>): Imports {
  const { host, memory } = platform;
  const metric = (read: (font: CtFont) => number) => (a: GuestArguments) => {
    const font = fonts.get(a(Arg.Font));
    return floatBits(font ? read(font) : 0);
  };
  const text = (read: (font: CtFont) => string) => (a: GuestArguments) => {
    const font = fonts.get(a(Arg.Font));
    return font ? host.string(read(font)) : 0;
  };
  return {
    ...derivedFonts(platform, fonts),
    _CTFontCreateWithName: (a: GuestArguments) => {
      const name = a(Arg.Name) ? host.text(a(Arg.Name)) : undefined,
        size = floatFromBits(a(Arg.Size));
      if (name === undefined) return 0;
      return platform.installed.withFont(name, (installed) => {
        const font = createFont(name, size, installed?.face);
        return font ? fonts.add(font) : 0;
      });
    },
    _CTFontGetSize: metric((font) => font.size),
    _CTFontGetAscent: metric((font) => font.ascent),
    _CTFontGetDescent: metric((font) => font.descent),
    _CTFontGetLeading: metric((font) => font.leading),
    _CTFontGetCapHeight: metric((font) => font.capHeight),
    _CTFontGetXHeight: metric((font) => font.xHeight),
    _CTFontGetUnitsPerEm: (a: GuestArguments) => fonts.get(a(Arg.Font))?.unitsPerEm ?? 0,
    _CTFontGetSymbolicTraits: (a: GuestArguments) => fonts.get(a(Arg.Font))?.traits ?? 0,
    _CTFontGetMatrix: (a: GuestArguments) => storeFloats(memory, a(0), IDENTITY),
    _CTFontGetBoundingBox: (a: GuestArguments) =>
      storeFloats(memory, a(0), fonts.get(a(Arg.Stret))?.box ?? [0, 0, 0, 0]),
    _CTFontCopyFamilyName: text((font) => font.family),
    _CTFontCopyPostScriptName: text((font) => font.postScript),
    _CTFontCopyFullName: text((font) => font.fullName),
    _CTFontCopyDisplayName: text((font) => font.fullName),
  };
}
