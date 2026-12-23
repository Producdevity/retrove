import { WORD_BYTES } from "../abi/scalars";
import { systemGlyphs } from "../../graphics/fonts/glyphs";
import { Argument } from "../objc/host";
import { NOT_FOUND, type GuestRange } from "./host";
import type { Managers } from "./managers";
import type { TextLayout } from "./text-layout";

/** NSGlyphProperty. */
const GlyphProperty = { Null: 1, Control: 2, Elastic: 4, NonBase: 8 } as const;
const LOW_SURROGATE = /^[\udc00-\udfff]$/;
const CONTROL = /^\p{Cc}|[\u2028\u2029]$/u;
const NON_BASE = /^\p{M}$/u;
const GLYPH_BYTES = 2;
const Get = { Start: 0, Length: 1, Glyphs: 2, Properties: 3, Characters: 4, Levels: 5 } as const;

function propertyOf(character: string): number {
  if (LOW_SURROGATE.test(character)) return GlyphProperty.Null;
  if (CONTROL.test(character)) return GlyphProperty.Control;
  if (character === " ") return GlyphProperty.Elastic;
  return NON_BASE.test(character) ? GlyphProperty.NonBase : 0;
}
export const clipRange = (layout: TextLayout, start: number, length: number): GuestRange => {
  const from = Math.min(start, layout.length);
  return [from, Math.min(length, layout.length - from)];
};

/** Which glyphs stand for which characters: every UTF-16 unit has a glyph with its own index. */
export function installGlyphMethods(managers: Managers): void {
  const { host } = managers,
    { installed } = host.text.fonts;
  const glyph = (layout: TextLayout, index: number): number => {
    const code = layout.text.codePointAt(index) ?? 0;
    if (propertyOf(layout.text[index] ?? "") & (GlyphProperty.Null | GlyphProperty.Control))
      return 0;
    const own = installed.find(layout.styleAt(index).font.name);
    return (own?.face.glyphs ?? systemGlyphs).glyph(code);
  };
  managers.query("numberOfGlyphs", (layout) => layout.length);
  for (const selector of ["CGGlyphAtIndex:", "glyphAtIndex:"])
    managers.query(selector, (layout, args) => glyph(layout, args(Argument.First)));
  for (const selector of ["CGGlyphAtIndex:isValidIndex:", "glyphAtIndex:isValidIndex:"])
    managers.query(selector, (layout, args) => {
      const valid = args(Argument.First) < layout.length;
      if (args(Argument.Second))
        host.writeBytes(args(Argument.Second), Uint8Array.of(Number(valid)));
      return valid ? glyph(layout, args(Argument.First)) : 0;
    });
  managers.query("isValidGlyphIndex:", (layout, args) =>
    Number(args(Argument.First) < layout.length),
  );
  managers.query("propertyForGlyphAtIndex:", (layout, args) =>
    propertyOf(layout.text[args(Argument.First)] ?? ""),
  );
  for (const selector of ["characterIndexForGlyphAtIndex:", "glyphIndexForCharacterAtIndex:"])
    managers.query(selector, (_layout, args) => args(Argument.First));
  for (const selector of [
    "glyphRangeForCharacterRange:actualCharacterRange:",
    "characterRangeForGlyphRange:actualGlyphRange:",
  ])
    managers.queryRange(selector, (layout, args) => {
      const range = clipRange(layout, args(Argument.First), args(Argument.Second));
      host.storeRange(args(Argument.Third), range);
      return range;
    });
  managers.query(
    "getGlyphsInRange:glyphs:properties:characterIndexes:bidiLevels:",
    (layout, args) => {
      const [start, length] = clipRange(layout, args(Get.Start), args(Get.Length));
      for (let offset = 0; offset < length; offset++) {
        const index = start + offset;
        if (args(Get.Glyphs))
          host.writeBytes(
            args(Get.Glyphs) + offset * GLYPH_BYTES,
            new Uint8Array(Uint16Array.of(glyph(layout, index)).buffer),
          );
        const property = propertyOf(layout.text[index] ?? "");
        if (args(Get.Properties)) host.write(args(Get.Properties) + offset * WORD_BYTES, property);
        if (args(Get.Characters)) host.write(args(Get.Characters) + offset * WORD_BYTES, index);
      }
      if (args(Get.Levels)) host.writeBytes(args(Get.Levels), new Uint8Array(length));
      return length;
    },
  );
  for (const selector of ["firstUnlaidCharacterIndex", "firstUnlaidGlyphIndex"])
    managers.query(selector, (layout) => layout.end);
  managers.query("getFirstUnlaidCharacterIndex:glyphIndex:", (layout, args) => {
    for (const address of [args(Argument.First), args(Argument.Second)])
      if (address) host.write(address, layout.end);
  });
  managers.queryRange("truncatedGlyphRangeInLineFragmentForGlyphAtIndex:", (layout, args) =>
    args(Argument.First) < layout.length ? layout.truncated(args(Argument.First)) : [NOT_FOUND, 0],
  );
  managers.query("notShownAttributeForGlyphAtIndex:", (layout, args) =>
    Number(Boolean(propertyOf(layout.text[args(Argument.First)] ?? ""))),
  );
  managers.query("drawsOutsideLineFragmentForGlyphAtIndex:", () => 0);
}
