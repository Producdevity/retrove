import { Argument, type GuestArguments } from "../../objc/host";
import { visitWithStop } from "../collections/members";
import {
  composedRange,
  lineBounds,
  paragraphBounds,
  substringsIn,
  SubstringEnumeration,
  type LineBounds,
  type TextRange,
} from "../text/string-lines";
import { BYTES_PER_WORD } from "./constants";
import type { FoundationContext } from "./types";

const STRING = "NSString";
const BoundsArgument = { Start: 0, End: 1, ContentsEnd: 2, Location: 3, Length: 4 } as const;

function installBounds(ctx: FoundationContext): void {
  const { method, text, write } = ctx;
  const store = (destination: number, range: TextRange) => {
    write(destination, range.location);
    write(destination + BYTES_PER_WORD, range.length);
  };
  for (const [kind, bounds] of [
    ["line", lineBounds],
    ["paragraph", paragraphBounds],
  ] as const) {
    const rangeFor = (self: number, args: GuestArguments): LineBounds =>
      bounds(text(self), args(0), args(1));
    ctx.structureMethod(
      STRING,
      false,
      `${kind}RangeForRange:`,
      Object.assign(
        (self: number, args: GuestArguments, destination: number) => {
          const found = rangeFor(self, args);
          store(destination, { location: found.start, length: found.end - found.start });
        },
        { stret: true as const },
      ),
    );
    const getter =
      kind === "line"
        ? "getLineStart:end:contentsEnd:forRange:"
        : "getParagraphStart:end:contentsEnd:forRange:";
    method(STRING, false, getter, (self, args) => {
      const found = bounds(text(self), args(BoundsArgument.Location), args(BoundsArgument.Length));
      for (const [slot, value] of [
        [BoundsArgument.Start, found.start],
        [BoundsArgument.End, found.end],
        [BoundsArgument.ContentsEnd, found.contentsEnd],
      ] as const)
        if (args(slot)) write(args(slot), value);
    });
  }
  ctx.structureMethod(
    STRING,
    false,
    "rangeOfComposedCharacterSequenceAtIndex:",
    Object.assign(
      (self: number, args: GuestArguments, destination: number) => {
        const value = text(self);
        if (args(0) >= value.length) throw new Error("NSRangeException: index out of bounds");
        store(destination, composedRange(value, args(0), 0));
      },
      { stret: true as const },
    ),
  );
  ctx.structureMethod(
    STRING,
    false,
    "rangeOfComposedCharacterSequencesForRange:",
    Object.assign(
      (self: number, args: GuestArguments, destination: number) =>
        store(destination, composedRange(text(self), args(0), args(1))),
      { stret: true as const },
    ),
  );
}

function installEnumeration(ctx: FoundationContext): void {
  const { method, text, string } = ctx;
  method(STRING, false, "enumerateLinesUsingBlock:", (self, args) => {
    const value = text(self);
    return visitWithStop(
      ctx,
      args(Argument.First),
      substringsIn(value, 0, value.length, SubstringEnumeration.Lines),
      ({ range }) => [string(value.slice(range.location, range.location + range.length))],
    );
  });
  method(STRING, false, "enumerateSubstringsInRange:options:usingBlock:", (self, args) => {
    const value = text(self),
      options = args(Argument.Third);
    const pieces = substringsIn(value, args(0), args(1), options);
    return visitWithStop(ctx, args(Argument.Fourth), pieces, ({ range, enclosing }) => [
      options & SubstringEnumeration.SubstringNotRequired
        ? 0
        : string(value.slice(range.location, range.location + range.length)),
      range.location,
      range.length,
      enclosing.location,
      enclosing.length,
    ]);
  });
}

export function installStringLines(ctx: FoundationContext): void {
  installBounds(ctx);
  installEnumeration(ctx);
}
