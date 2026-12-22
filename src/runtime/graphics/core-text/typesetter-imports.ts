import { doubleFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { CoreTextPlatform } from "./host";
import { layoutSingleLine, suggestBreak } from "./layout";
import { readInput } from "./source";
import type { CoreTextTables } from "./tables";

const Line = { Typesetter: 0, Location: 1, Length: 2 } as const;
const Break = { Typesetter: 0, Start: 1, Width: 2 } as const;

/** CTTypesetter, which lets the caller choose where lines break. */
export function typesetterImports(platform: CoreTextPlatform, tables: CoreTextTables): Imports {
  const { typesetters, setters, measure, addLine } = tables;
  const line = (a: GuestArguments) => {
    const input = typesetters.get(a(Line.Typesetter)),
      start = a(Line.Location);
    if (!input || start > input.text.length) return 0;
    const length = a(Line.Length) || input.text.length - start;
    const end = Math.min(start + length, input.text.length);
    return addLine(layoutSingleLine(input, measure, start, end), 0, input.hold);
  };
  const suggest = (byCharacter: boolean) => (a: GuestArguments) => {
    const input = typesetters.get(a(Break.Typesetter)),
      width = doubleFromBits(a(Break.Width), a(Break.Width + 1));
    return input ? suggestBreak(input, a(Break.Start), width, byCharacter, measure) : 0;
  };
  return {
    _CTTypesetterCreateWithAttributedString: async (a: GuestArguments) => {
      const input = a(0) ? await readInput(platform, tables, a(0)) : undefined;
      return input ? typesetters.add(input) : 0;
    },
    _CTTypesetterCreateLine: line,
    _CTTypesetterSuggestLineBreak: suggest(false),
    _CTTypesetterSuggestClusterBreak: suggest(true),
    _CTFramesetterGetTypesetter: (a: GuestArguments) => {
      const input = setters.get(a(0));
      if (!input) return 0;
      const known = tables.setterTypesetters.get(input);
      if (known) return known;
      input.hold?.retain();
      const typesetter = typesetters.add(input);
      tables.setterTypesetters.set(input, typesetter);
      return typesetter;
    },
  };
}
