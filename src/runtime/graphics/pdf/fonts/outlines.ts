import type { Segment } from "../../core-graphics/paths";

/** The glyphs of a font program, by number, in units of the em. */
export interface OutlineFont {
  /** The outline of a glyph; empty for a blank or damaged one. */
  outline(glyph: number): readonly Segment[];
  /** The glyph a name or a code of the font's own encoding stands for; 0 when it has none. */
  named(name: string): number;
  encoded(code: number): number;
  /** The glyph of a character identifier, in a font that is numbered by them. */
  identified(identifier: number): number;
  /** The glyph of a Unicode character; 0 when the font cannot tell. */
  character(character: number): number;
}
/** Keeps the outlines that were read, since text repeats its letters. */
export function remembered(
  read: (glyph: number) => readonly Segment[],
): (glyph: number) => readonly Segment[] {
  const known = new Map<number, readonly Segment[]>();
  return (glyph) => {
    let outline = known.get(glyph);
    if (!outline) {
      try {
        outline = read(glyph);
      } catch {
        outline = [];
      }
      known.set(glyph, outline);
    }
    return outline;
  };
}
