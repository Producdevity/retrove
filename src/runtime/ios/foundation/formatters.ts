import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { ExceptionName } from "./exceptions";
import type { FoundationContext } from "./host/types";

const FORMATTER = "NSFormatter";
const PARTIAL_STRING = "isPartialStringValid:newEditingString:errorDescription:";

/** NSFormatter: what a subclass must define raises, the rest answers as Apple's defaults do. */
export function installFormatters(ctx: FoundationContext): void {
  const { method, read, write } = ctx;
  ctx.hostClass(FORMATTER, "NSObject");
  for (const selector of ["stringForObjectValue:", "getObjectValue:forString:errorDescription:"])
    method(FORMATTER, false, selector, () =>
      ctx.h.raise(
        ExceptionName.InvalidArgument,
        `*** -${selector} only defined for abstract class.  Define it in the subclass!`,
      ),
    );
  method(FORMATTER, false, "attributedStringForObjectValue:withDefaultAttributes:", () => 0);
  method(FORMATTER, false, "editingStringForObjectValue:", (self, args) =>
    ctx.send(self, "stringForObjectValue:", [args(Argument.First)]),
  );
  method(FORMATTER, false, PARTIAL_STRING, () => 1);
  // The longer check asks the shorter one and passes on the string it proposes instead.
  method(
    FORMATTER,
    false,
    "isPartialStringValid:proposedSelectedRange:originalString:originalSelectedRange:errorDescription:",
    async (self, args) => {
      const partial = args(Argument.First),
        proposed = ctx.heap.zero(WORD_BYTES);
      try {
        const error = args(Argument.Sixth);
        const valid = await ctx.send(self, PARTIAL_STRING, [read(partial), proposed, error]);
        if (!valid && read(proposed)) write(partial, read(proposed));
        return valid;
      } finally {
        ctx.heap.free(proposed);
      }
    },
  );
}
