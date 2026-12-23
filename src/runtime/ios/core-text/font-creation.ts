import { describedFont } from "../../graphics/core-text/font-imports";
import { requireIdentity } from "../../graphics/core-text/guest-values";
import { systemFace, systemFaces, type Face } from "../../graphics/core-text/faces";
import { createFont, scaledFont, type CtFont } from "../../graphics/core-text/fonts";
import { floatFromBits } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { CoreTextExtras } from "./context";

const Arg = { Source: 0, Size: 1, Matrix: 2 } as const;
const ForText = { Font: 0, Text: 1, Location: 2, Length: 3 } as const;
/** CTFontUIFontType. */
const UserFixedPitch = 1;
const BoldType = {
  EmphasizedSystem: 3,
  SmallEmphasizedSystem: 5,
  MiniEmphasizedSystem: 7,
  WindowTitle: 15,
  AlertHeader: 18,
  EmphasizedSystemDetail: 20,
} as const;
const BOLD_TYPES: ReadonlySet<number> = new Set(Object.values(BoldType));
/** The sizes of the types that do not come in the usual one. */
const TYPE_SIZES: ReadonlyMap<number, number> = new Map(
  Object.entries({
    ...{ 0: 12, 1: 10, 4: 11, 5: 11, 6: 9, 7: 9, 8: 12, 10: 10, 11: 14, 12: 14, 13: 14 },
    ...{ 19: 11, 20: 11, 21: 11, 22: 10, 24: 11, 25: 11, 26: 12 },
  }).map(([type, size]) => [Number(type), size]),
);
const TYPE_SIZE = 13;
const LAST_TYPE = 26;

/** CTFonts made from descriptors, for a purpose, or for some text. */
export function fontCreation(extras: CoreTextExtras): GuestFunctions {
  const { access, service } = extras;
  const add = (font: CtFont | undefined) => (font ? access().tables.fonts.add(font) : 0);
  const fromDescriptor = async (a: GuestArguments) => {
    const { platform } = access();
    requireIdentity(platform.memory, a(Arg.Matrix));
    await platform.installed.ready();
    return add(describedFont(platform, a(Arg.Source), floatFromBits(a(Arg.Size))));
  };
  const withName = async (a: GuestArguments) => {
    const { platform } = access();
    requireIdentity(platform.memory, a(Arg.Matrix));
    if (!a(Arg.Source)) return 0;
    const name = service.text(a(Arg.Source));
    await platform.installed.ready();
    return add(createFont(name, floatFromBits(a(Arg.Size)), platform.installed.find(name)?.face));
  };
  const forText = (a: GuestArguments) => {
    const { platform, tables } = access(),
      font = tables.fonts.get(a(ForText.Font));
    if (!font || !a(ForText.Text)) return 0;
    const text = service
      .text(a(ForText.Text))
      .slice(a(ForText.Location), a(ForText.Location) + a(ForText.Length));
    const draws = ({ glyphs }: Face) =>
      Array.from(text).every((character) => glyphs.glyph(character.codePointAt(0) ?? 0));
    const faces = [...platform.installed.all().map((each) => each.face), ...systemFaces];
    // Where no font has the text, the browser still finds glyphs for it.
    const face = draws(font.face) ? font.face : (faces.find(draws) ?? font.face);
    return add(scaledFont(face, font.size));
  };
  return {
    _CTFontCreateWithFontDescriptor: fromDescriptor,
    _CTFontCreateWithFontDescriptorAndOptions: fromDescriptor,
    _CTFontCreateWithNameAndOptions: withName,
    _CTFontCreateForString: forText,
    _CTFontCreateForStringWithLanguage: forText,
    _CTFontCreateUIFontForLanguage: (a: GuestArguments) => {
      const type = a(Arg.Source);
      if (type > LAST_TYPE) return 0;
      const name =
        type === UserFixedPitch ? "Courier" : BOLD_TYPES.has(type) ? "Helvetica-Bold" : "Helvetica";
      const face = systemFace(name),
        size = floatFromBits(a(Arg.Size)) || (TYPE_SIZES.get(type) ?? TYPE_SIZE);
      return face ? add(scaledFont(face, size)) : 0;
    },
  };
}
