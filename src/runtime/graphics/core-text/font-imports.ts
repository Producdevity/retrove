import { floatBits, floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { QuartzTable } from "../core-graphics/quartz-table";
import { storeFloats } from "../core-graphics/struct-store";
import { createFont, type CtFont } from "./fonts";
import type { CoreTextPlatform } from "./host";

const Arg = { Name: 0, Size: 1, Font: 0, Stret: 1 } as const;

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
    _CTFontCreateWithName: (a: GuestArguments) => {
      const name = a(Arg.Name) ? host.text(a(Arg.Name)) : undefined;
      const font = name === undefined ? undefined : createFont(name, floatFromBits(a(Arg.Size)));
      return font ? fonts.add(font) : 0;
    },
    _CTFontGetSize: metric((font) => font.size),
    _CTFontGetAscent: metric((font) => font.ascent),
    _CTFontGetDescent: metric((font) => font.descent),
    _CTFontGetLeading: metric((font) => font.leading),
    _CTFontGetCapHeight: metric((font) => font.capHeight),
    _CTFontGetXHeight: metric((font) => font.xHeight),
    _CTFontGetUnitsPerEm: (a: GuestArguments) => fonts.get(a(Arg.Font))?.unitsPerEm ?? 0,
    _CTFontGetSymbolicTraits: (a: GuestArguments) => fonts.get(a(Arg.Font))?.traits ?? 0,
    _CTFontGetBoundingBox: (a: GuestArguments) =>
      storeFloats(memory, a(0), fonts.get(a(Arg.Stret))?.box ?? [0, 0, 0, 0]),
    _CTFontCopyFamilyName: text((font) => font.family),
    _CTFontCopyPostScriptName: text((font) => font.postScript),
    _CTFontCopyFullName: text((font) => font.fullName),
  };
}
