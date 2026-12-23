import { floatBits, floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { QuartzTable } from "../core-graphics/quartz-table";
import { matchFaces } from "../../ios/uikit/font-matching";
import { storeFloats } from "../core-graphics/struct-store";
import { defaultFace, systemFaces, systemFamily, type Face } from "./faces";
import { createFont, FontTrait, scaledFont, type CtFont } from "./fonts";
import { requireIdentity } from "./guest-values";
import type { CoreTextPlatform } from "./host";

const Arg = { Name: 0, Size: 1, Font: 0, Stret: 1 } as const;
const Copy = { Font: 0, Size: 1, Matrix: 2, Attributes: 3, Family: 3 } as const;
const Traits = { Font: 0, Size: 1, Matrix: 2, Value: 3, Mask: 4 } as const;
const IDENTITY = [1, 0, 0, 1, 0, 0] as const;
const STYLE_TRAITS = FontTrait.Bold | FontTrait.Italic;

const CHOOSES_NOTHING = new Set<string>();

/** The font a CTFontDescriptor asks for; what it leaves open is as in `base`. */
export function describedFont(
  platform: CoreTextPlatform,
  descriptor: number,
  asked: number,
  base?: Pick<CtFont, "face" | "size">,
): CtFont | undefined {
  const wanted = descriptor ? platform.host.descriptor(descriptor) : undefined,
    size = asked || wanted?.size || (base?.size ?? 0);
  if (wanted?.matrix.some((value, index) => value !== IDENTITY[index]))
    throw new Error("A CTFont with a transformation matrix is not supported.");
  if (wanted?.opened) return scaledFont(wanted.opened, size);
  const { name, family, face, visible, traits } = wanted ?? {};
  const faces = [...platform.installed.all().map((font) => font.face), ...systemFaces];
  const named = name || family || visible;
  const [found] = matchFaces(
    faces,
    { name, face, visible, traits, family: family ?? (named ? undefined : base?.face.family) },
    CHOOSES_NOTHING,
  );
  const chosen = named || face || traits ? found : undefined,
    fallback = base?.face ?? defaultFace,
    best = chosen ?? fallback;
  return best && scaledFont(best, size);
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
      const size = floatFromBits(a(Copy.Size));
      // The graphics font has the last word on the face.
      const wanted = describedFont(platform, a(Copy.Attributes), size);
      return face ? fonts.add(scaledFont(face, wanted?.size ?? size)) : 0;
    },
    _CTFontCopyGraphicsFont: (a: GuestArguments) => {
      const face = fonts.get(a(Copy.Font))?.face;
      if (a(1)) throw new Error("CTFontCopyGraphicsFont cannot give the attributes back.");
      if (!face) return 0;
      const installed = platform.installed.all().find((font) => font.face === face);
      return graphicsFonts.add({ face, installed });
    },
    _CTFontCreateCopyWithAttributes: (a: GuestArguments) => {
      const font = fonts.get(a(Copy.Font));
      requireIdentity(memory, a(Copy.Matrix));
      const made =
        font && describedFont(platform, a(Copy.Attributes), floatFromBits(a(Copy.Size)), font);
      return made ? fonts.add(made) : 0;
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
