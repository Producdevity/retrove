import { storeFloats } from "../../graphics/core-graphics/struct-store";
import { layoutSingleLine, suggestBreak } from "../../graphics/core-text/layout";
import { inkBox } from "../../graphics/core-text/line-imports";
import { readInput } from "../../graphics/core-text/source";
import { doubleFromBits } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { CoreTextExtras } from "./context";

const Line = { Typesetter: 0, Location: 1, Length: 2, Offset: 3 } as const;
const Break = { Typesetter: 0, Start: 1, Width: 2, Offset: 4 } as const;
const Bounds = { Destination: 0, Line: 1, Options: 2 } as const;
/** CTLineBoundsOptions. */
const Exclude = { Leading: 1 } as const;
const GLYPH_PATH_BOUNDS = 8;

/** Lines that start inside a paragraph, line boxes and what a frame was made with. */
export function typesettingFunctions({ access }: CoreTextExtras): GuestFunctions {
  const { platform, tables } = access(),
    { typesetters, frames, lines, measure, addLine } = tables;
  const double = (a: GuestArguments, first: number) => doubleFromBits(a(first), a(first + 1));
  const suggest = (byCharacter: boolean) => (a: GuestArguments) => {
    const input = typesetters.get(a(Break.Typesetter));
    if (!input) return 0;
    const width = double(a, Break.Width),
      offset = double(a, Break.Offset);
    return suggestBreak(input, a(Break.Start), width, byCharacter, measure, offset);
  };
  return {
    // Text always runs from left to right here, which is all the options change.
    _CTTypesetterCreateWithAttributedStringAndOptions: async (a: GuestArguments) => {
      const input = a(0) ? await readInput(platform, tables, a(0)) : undefined;
      return input ? typesetters.add(input) : 0;
    },
    _CTTypesetterCreateLineWithOffset: (a: GuestArguments) => {
      const input = typesetters.get(a(Line.Typesetter)),
        start = a(Line.Location);
      if (!input || start > input.text.length) return 0;
      const length = a(Line.Length) || input.text.length - start,
        end = Math.min(start + length, input.text.length);
      const line = layoutSingleLine(input, measure, start, end, double(a, Line.Offset));
      return addLine(line, 0, input.hold);
    },
    _CTTypesetterSuggestLineBreakWithOffset: suggest(false),
    _CTTypesetterSuggestClusterBreakWithOffset: suggest(true),
    _CTLineGetBoundsWithOptions: (a: GuestArguments) => {
      const line = lines.get(a(Bounds.Line))?.line,
        options = a(Bounds.Options);
      if (!line) return storeFloats(platform.memory, a(Bounds.Destination), [0, 0, 0, 0]);
      const { ascent, descent, width } = line,
        below = descent + (options & Exclude.Leading ? 0 : line.leading);
      return storeFloats(
        platform.memory,
        a(Bounds.Destination),
        options & GLYPH_PATH_BOUNDS
          ? inkBox(platform, line.pieces, 0)
          : [0, -below, width, ascent + below],
      );
    },
    _CTFrameGetPath: (a: GuestArguments) => frames.get(a(0))?.path ?? 0,
    _CTFrameGetFrameAttributes: (a: GuestArguments) => frames.get(a(0))?.attributes ?? 0,
  };
}
