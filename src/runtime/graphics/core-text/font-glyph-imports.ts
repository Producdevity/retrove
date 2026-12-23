import { doubleBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { GlyphBox } from "../core-graphics/font-metrics";
import { glyphPieces, readGlyphs, readPairs } from "../core-graphics/glyph-show";
import type { QuartzTable } from "../core-graphics/quartz-table";
import { storeFloats } from "../core-graphics/struct-store";
import { drawPieces } from "../core-graphics/text-draw";
import { faceAdvances, faceBoxes } from "../fonts/measure";
import type { CtFont } from "./fonts";
import type { CoreTextPlatform } from "./host";

const Characters = { Font: 0, Characters: 1, Glyphs: 2, Count: 3 } as const;
const Advances = { Font: 0, Glyphs: 2, Output: 3, Count: 4 } as const;
const Boxes = { Destination: 0, Font: 1, Glyphs: 3, Output: 4, Count: 5 } as const;
const Draw = { Font: 0, Glyphs: 1, Positions: 2, Count: 3, Context: 4 } as const;
const EMPTY: GlyphBox = [0, 0, 0, 0];

/** The smallest box around `boxes`, leaving out those without ink. */
export function unionBox(boxes: readonly GlyphBox[]): GlyphBox {
  const inked = boxes.filter(([, , width, height]) => width || height);
  if (!inked.length) return EMPTY;
  const left = Math.min(...inked.map(([x]) => x)),
    bottom = Math.min(...inked.map(([, y]) => y)),
    right = Math.max(...inked.map(([x, , width]) => x + width)),
    top = Math.max(...inked.map(([, y, , height]) => y + height));
  return [left, bottom, right - left, top - bottom];
}

/** CTFont's glyph lookup, measuring and drawing. */
export function fontGlyphImports(platform: CoreTextPlatform, fonts: QuartzTable<CtFont>): Imports {
  const { memory, measurer } = platform;
  const reader = { readBytes: (pointer: number, length: number) => memory.read(pointer, length) };
  return {
    _CTFontGetGlyphsForCharacters: (a: GuestArguments) => {
      const font = fonts.get(a(Characters.Font));
      if (!font) return 0;
      const units = readGlyphs(reader, a(Characters.Characters), a(Characters.Count));
      const text = String.fromCharCode(...units),
        glyphs = new Uint16Array(units.length);
      let index = 0,
        complete = true;
      for (const character of text) {
        const glyph = font.face.glyphs.glyph(character.codePointAt(0) ?? 0);
        glyphs[index] = glyph;
        complete &&= glyph !== 0;
        index += character.length;
      }
      memory.write(a(Characters.Glyphs), new Uint8Array(glyphs.buffer));
      return Number(complete);
    },
    _CTFontGetAdvancesForGlyphs: (a: GuestArguments) => {
      const font = fonts.get(a(Advances.Font));
      if (!font) return doubleBits(0);
      const advances = readGlyphs(reader, a(Advances.Glyphs), a(Advances.Count)).map(
        (glyph) => (faceAdvances(font.face, [glyph], measurer)?.[0] ?? 0) * font.size,
      );
      if (a(Advances.Output))
        storeFloats(
          memory,
          a(Advances.Output),
          advances.flatMap((advance) => [advance, 0]),
        );
      return doubleBits(advances.reduce((sum, advance) => sum + advance, 0));
    },
    _CTFontGetBoundingRectsForGlyphs: (a: GuestArguments) => {
      const font = fonts.get(a(Boxes.Font));
      if (!font) return storeFloats(memory, a(Boxes.Destination), EMPTY);
      const boxes = readGlyphs(reader, a(Boxes.Glyphs), a(Boxes.Count)).map((glyph): GlyphBox => {
        const [x, y, width, height] = faceBoxes(font.face, [glyph], measurer)?.[0] ?? EMPTY;
        return [x * font.size, y * font.size, width * font.size, height * font.size];
      });
      if (a(Boxes.Output)) storeFloats(memory, a(Boxes.Output), boxes.flat());
      return storeFloats(memory, a(Boxes.Destination), unionBox(boxes));
    },
    _CTFontDrawGlyphs: (a: GuestArguments) => {
      const font = fonts.get(a(Draw.Font)),
        context = a(Draw.Context);
      if (!font || !context) return;
      const pieces = glyphPieces(
        font.face,
        readGlyphs(reader, a(Draw.Glyphs), a(Draw.Count)),
        readPairs(reader, a(Draw.Positions), a(Draw.Count)),
      );
      drawPieces(
        (target, draw) => platform.paint(target, draw),
        context,
        platform.textState(context),
        pieces,
        font.face.css(font.size),
      );
    },
  };
}
