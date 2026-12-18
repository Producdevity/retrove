import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import { glyphCharacters } from "./font-tables";
import { textPositionImports, textShowImports } from "./text-show";
import { QuartzTable, type TableMemory } from "./quartz-table";
import { drawText, type TextCanvas, type TextState } from "./text-draw";

export { TextMode, type TextCanvas, type TextState } from "./text-draw";

interface CGFont {
  readonly family: string;
  readonly characters: Map<number, number>;
  readonly bytes: Uint8Array;
}
interface TextHost extends TableMemory {
  readBytes(pointer: number, length: number): Uint8Array;
  writeWord(pointer: number, value: number): void;
  readString(pointer: number): string;
  /** The contents of a data provider. */
  providerBytes(provider: number): Uint8Array | undefined;
  /** Makes a font usable by canvas text under `family`. */
  loadFont(family: string, bytes: Uint8Array): Promise<void>;
  paint(context: number, draw: (canvas: TextCanvas) => void): boolean;
}
const Glyphs = { Context: 0, X: 1, Y: 2, Address: 3, Count: 4 } as const;
const GLYPH_BYTES = 2;
const DEFAULT_FONT_SIZE = 12;
const REPLACEMENT = 0xfffd;

/** Characters for CGGlyph IDs, so canvas can draw text it only knows by glyph. */
export function glyphText(characters: Map<number, number>, glyphs: readonly number[]): string {
  return String.fromCodePoint(...glyphs.map((glyph) => characters.get(glyph) ?? REPLACEMENT));
}

function showGlyphs(
  host: TextHost,
  text: TextState,
  fonts: QuartzTable<CGFont>,
  args: GuestArguments,
): void {
  const font = fonts.get(text.font),
    count = Math.max(0, args(Glyphs.Count) | 0);
  text.x = floatFromBits(args(Glyphs.X));
  text.y = floatFromBits(args(Glyphs.Y));
  if (!font || !count) return;
  const bytes = host.readBytes(args(Glyphs.Address), count * GLYPH_BYTES),
    data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const glyphs = Array.from({ length: count }, (_, index) =>
    data.getUint16(index * GLYPH_BYTES, true),
  );
  const value = glyphText(font.characters, glyphs);
  drawText(
    (context, draw) => host.paint(context, draw),
    args(Glyphs.Context),
    text,
    value,
    `${text.size}px "${font.family}"`,
  );
}

/** CGFont from TrueType data and glyph drawing with CGContextShowGlyphsAtPoint. */
export function textImports(host: TextHost) {
  const fonts = new QuartzTable<CGFont>(host),
    states = new Map<number, TextState>();
  let families = 0;
  const state = (context: number): TextState => {
    let value = states.get(context);
    if (!value)
      states.set(
        context,
        (value = {
          font: 0,
          size: DEFAULT_FONT_SIZE,
          mode: 0,
          x: 0,
          y: 0,
          matrix: [1, 0, 0, 1],
          spacing: 0,
          selected: undefined,
        }),
      );
    return value;
  };
  const show = (args: GuestArguments) => showGlyphs(host, state(args(Glyphs.Context)), fonts, args);
  const imports = {
    ...textShowImports(host, state),
    ...textPositionImports(host, state, (context) => states.get(context)),
    _CGFontCreateWithDataProvider: async (args: GuestArguments) => {
      const bytes = host.providerBytes(args(0));
      if (!bytes) return 0;
      let characters: Map<number, number>;
      try {
        characters = glyphCharacters(bytes);
      } catch {
        return 0;
      }
      const family = `RetroveCGFont${++families}`;
      await host.loadFont(family, bytes);
      return fonts.add({ family, characters, bytes });
    },
    _CGFontRetain: (args: GuestArguments) => (args(0) ? fonts.retain(args(0)) : 0),
    _CGFontRelease: (args: GuestArguments) => fonts.release(args(0)),
    _CGContextSetFont: (args: GuestArguments) => {
      const text = state(args(0));
      text.font = args(1);
      text.selected = undefined;
    },
    _CGContextSetFontSize: (args: GuestArguments) => {
      state(args(0)).size = floatFromBits(args(1));
    },
    _CGContextSetTextDrawingMode: (args: GuestArguments) => {
      state(args(0)).mode = args(1);
    },
    _CGContextShowGlyphsAtPoint: show,
  };
  return {
    imports,
    state,
    tables: [fonts],
    fontBytes: (pointer: number) => fonts.get(pointer)?.bytes,
    forget: (context: number) => states.delete(context),
  };
}
