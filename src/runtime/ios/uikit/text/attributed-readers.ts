import { WORD_BYTES } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import type { AttributedHost } from "./attributed-host";
import type { AttributedText } from "./attributed-model";
import { installEnumeration } from "./attributed-enumeration";
import { ATTRIBUTED, type AttributedTools } from "./attributed-tools";

/** The selectors that read an attributed string. */
export function installReaders(host: AttributedHost, tools: AttributedTools): void {
  const { get, source, dictionary, checked, make, method } = tools;
  method(ATTRIBUTED, "string", (self) => host.string(get(self).text));
  method(ATTRIBUTED, "length", async (self) => (await source(self)).length);
  const writeRange = (pointer: number, start: number, end: number) => {
    if (!pointer) return;
    host.write(pointer, start);
    host.write(pointer + WORD_BYTES, end - start);
  };
  const clipped = (
    model: AttributedText,
    args: (index: number) => number,
    out: number,
    start: number,
    end: number,
  ) => {
    const from = args(Argument.Fourth),
      to = from + args(Argument.Fifth);
    checked(model, from, args(Argument.Fifth));
    writeRange(out, Math.max(start, from), Math.min(end, to));
  };
  const within = (model: AttributedText, index: number) => {
    if (index >= model.length)
      throw new GuestRaise(
        ExceptionName.Range,
        `Index ${index} out of bounds; string length ${model.length}`,
      );
    return model;
  };
  const at = async (self: number, index: number) => within(await source(self), index);
  // The primitive that a subclass overrides answers for the instance itself.
  method(ATTRIBUTED, "attributesAtIndex:effectiveRange:", (self, args) => {
    const found = within(get(self), args(Argument.First)).at(args(Argument.First));
    writeRange(
      args(Argument.Second),
      found?.start ?? 0,
      (found?.start ?? 0) + (found?.length ?? 0),
    );
    return dictionary(found?.attributes ?? new Map());
  });
  method(ATTRIBUTED, "attribute:atIndex:effectiveRange:", async (self, args) => {
    const model = await at(self, args(Argument.Second)),
      found = model.effectiveFor(args(Argument.Second), host.text(args(Argument.First)));
    writeRange(args(Argument.Third), found.start, found.end);
    return found.value ?? 0;
  });
  method(ATTRIBUTED, "attribute:atIndex:longestEffectiveRange:inRange:", async (self, args) => {
    const model = await at(self, args(Argument.Second)),
      found = model.effectiveFor(args(Argument.Second), host.text(args(Argument.First)));
    clipped(model, args, args(Argument.Third), found.start, found.end);
    return found.value ?? 0;
  });
  method(ATTRIBUTED, "attributesAtIndex:longestEffectiveRange:inRange:", async (self, args) => {
    const model = await at(self, args(Argument.First)),
      found = model.at(args(Argument.First));
    clipped(
      model,
      (index) => args(index - 1),
      args(Argument.Second),
      found?.start ?? 0,
      (found?.start ?? 0) + (found?.length ?? 0),
    );
    return dictionary(found?.attributes ?? new Map());
  });
  method(ATTRIBUTED, "attributedSubstringFromRange:", async (self, args) => {
    const model = await source(self);
    checked(model, args(Argument.First), args(Argument.Second));
    const part = make(ATTRIBUTED);
    model.copyInto(get(part), args(Argument.First), args(Argument.Second));
    return part;
  });
  const equals = async (self: number, other: number) =>
    Number(Boolean(other) && (await source(self)).equals(await source(other)));
  method(ATTRIBUTED, "isEqualToAttributedString:", (self, args) =>
    equals(self, args(Argument.First)),
  );
  method(ATTRIBUTED, "isEqual:", (self, args) =>
    self === args(Argument.First) ? 1 : equals(self, args(Argument.First)),
  );
  installEnumeration(host, tools);
}
