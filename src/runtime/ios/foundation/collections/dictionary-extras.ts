import { after } from "../../libc/files/eventually";
import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument } from "../../objc/host";
import { BYTES_PER_WORD } from "../host/constants";
import { comparisonOrder, mergeSorted } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { EnumerationOption } from "./array-queries";
import { quotedText } from "./descriptions";
import { invokeBlock, visitWithStop } from "./members";

const DICTIONARY = "NSDictionary";
const Initialize = { Objects: 0, Keys: 1, Count: 2 } as const;

function installInitializers(ctx: FoundationContext): void {
  const { method, h, items, read } = ctx;
  const fill = async (self: number, values: readonly number[], keys: readonly number[]) => {
    if (values.length !== keys.length)
      throw new GuestRaise(ExceptionName.InvalidArgument, "object and key counts differ");
    for (const [index, key] of keys.entries()) {
      const value = values[index] ?? 0;
      if (!key || !value)
        throw new GuestRaise(ExceptionName.InvalidArgument, "attempt to insert nil object or key");
      await h.associated(self, key, value);
    }
    return self;
  };
  method(DICTIONARY, false, "initWithObjects:forKeys:", (self, args) =>
    fill(self, items(args(Initialize.Objects)), items(args(Initialize.Keys))),
  );
  method(DICTIONARY, false, "initWithObjects:forKeys:count:", (self, args) => {
    const words = (base: number) =>
      Array.from({ length: args(Initialize.Count) }, (_, index) =>
        read(base + index * BYTES_PER_WORD),
      );
    return fill(self, words(args(Initialize.Objects)), words(args(Initialize.Keys)));
  });
  for (const selector of ["getObjects:andKeys:", "getObjects:andKeys:count:"])
    method(DICTIONARY, false, selector, (self, args) => {
      const limit = selector.endsWith("count:") ? args(Initialize.Count) : Infinity;
      h.entries(self)
        .slice(0, limit)
        .forEach(([key, value], index) => {
          if (args(Initialize.Objects))
            ctx.write(args(Initialize.Objects) + index * BYTES_PER_WORD, value);
          if (args(Initialize.Keys)) ctx.write(args(Initialize.Keys) + index * BYTES_PER_WORD, key);
        });
    });
}

function installBlockForms(ctx: FoundationContext): void {
  const { method, h, autorelease } = ctx;
  const ordered = (self: number, options: number) => {
    const entries = h.entries(self);
    return options & EnumerationOption.Reverse ? [...entries].reverse() : entries;
  };
  method(DICTIONARY, false, "enumerateKeysAndObjectsWithOptions:usingBlock:", (self, args) =>
    visitWithStop(
      ctx,
      args(Argument.Second),
      ordered(self, args(Argument.First)),
      ([key, value]) => [key, value],
    ),
  );
  method(DICTIONARY, false, "keysOfEntriesWithOptions:passingTest:", async (self, args) => {
    const set = autorelease(ctx.alloc(h.classPointer("NSSet")));
    await visitWithStop(
      ctx,
      args(Argument.Second),
      ordered(self, args(Argument.First)),
      ([key, value]) => [key, value],
      ([key], accepted) => {
        if (accepted) ctx.items(set).push(ctx.retain(key));
        return false;
      },
    );
    return set;
  });
  method(DICTIONARY, false, "keysSortedByValueWithOptions:usingComparator:", async (self, args) => {
    const entries = h.entries(self),
      values = new Map(entries);
    const keys = await mergeSorted(
      entries.map(([key]) => key),
      async (left, right) =>
        comparisonOrder(
          await invokeBlock(ctx, args(Argument.Second), [
            values.get(left) ?? 0,
            values.get(right) ?? 0,
          ]),
        ),
    );
    return autorelease(ctx.array(keys));
  });
}

export function installDictionaryExtras(ctx: FoundationContext): void {
  const { method, h } = ctx;
  installInitializers(ctx);
  installBlockForms(ctx);
  for (const selector of ["descriptionWithLocale:", "descriptionWithLocale:indent:"])
    method(DICTIONARY, false, selector, (self) => after(h.objectDescription(self), ctx.string));
  method(DICTIONARY, false, "descriptionInStringsFileFormat", (self) => {
    const line = (key: string, value: string) =>
      `${quotedText(key, true)} = ${quotedText(value, true)};`;
    const lines = h
      .entries(self)
      .map(([key, value]) => [h.description(key), h.description(value)] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, value]) => line(key, value));
    return ctx.string(lines.join("\n"));
  });
}
