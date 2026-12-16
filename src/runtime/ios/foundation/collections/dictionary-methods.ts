import { Argument } from "../../objc/host";
import { pointer } from "../operations/host";
import { comparisonOrder, mergeSorted } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { invokeBlock, visitWithStop } from "./members";

const DICTIONARY = "NSDictionary";
const MUTABLE_DICTIONARY = "NSMutableDictionary";

export function installDictionaryBlocksAndKeys(ctx: FoundationContext): void {
  const { method, h, items, autorelease } = ctx;
  method(DICTIONARY, false, "initWithDictionary:copyItems:", async (self, args) => {
    for (const [key, value] of h.entries(args(Argument.First))) {
      const stored = args(Argument.Second) ? pointer(await ctx.send(value, "copy")) : value;
      await h.associated(self, key, stored);
      if (args(Argument.Second)) await ctx.release(stored);
    }
    return self;
  });
  method(DICTIONARY, false, "allKeysForObject:", async (self, args) => {
    const keys: number[] = [];
    for (const [key, value] of h.entries(self))
      if (
        value === args(Argument.First) ||
        (await ctx.send(value, "isEqual:", [args(Argument.First)]))
      )
        keys.push(key);
    return autorelease(ctx.array(keys));
  });
  method(DICTIONARY, false, "enumerateKeysAndObjectsUsingBlock:", (self, args) =>
    visitWithStop(ctx, args(Argument.First), h.entries(self), ([key, value]) => [key, value]),
  );
  method(DICTIONARY, false, "keysOfEntriesPassingTest:", async (self, args) => {
    const set = autorelease(ctx.alloc(h.classPointer("NSSet"))),
      members = items(set);
    await visitWithStop(
      ctx,
      args(Argument.First),
      h.entries(self),
      ([key, value]) => [key, value],
      ([key], accepted) => {
        if (accepted) members.push(ctx.retain(key));
      },
    );
    return set;
  });
  const keysByValue = async (
    self: number,
    compare: (left: number, right: number) => Promise<number>,
  ): Promise<number> => {
    const entries = h.entries(self),
      values = new Map(entries);
    const keys = await mergeSorted(
      entries.map(([key]) => key),
      (left, right) => compare(values.get(left) ?? 0, values.get(right) ?? 0),
    );
    return autorelease(ctx.array(keys));
  };
  method(DICTIONARY, false, "keysSortedByValueUsingComparator:", (self, args) =>
    keysByValue(self, async (left, right) =>
      comparisonOrder(await invokeBlock(ctx, args(Argument.First), [left, right])),
    ),
  );
  method(DICTIONARY, false, "keysSortedByValueUsingSelector:", (self, args) =>
    keysByValue(self, async (left, right) =>
      comparisonOrder(
        await ctx.send(left, "performSelector:withObject:", [args(Argument.First), right]),
      ),
    ),
  );
  method(MUTABLE_DICTIONARY, false, "removeObjectsForKeys:", async (self, args) => {
    for (const key of [...items(args(Argument.First))]) await h.associated(self, key, 0);
  });
  method(MUTABLE_DICTIONARY, false, "setDictionary:", async (self, args) => {
    const next = h.entries(args(Argument.First));
    const kept = autorelease(h.dictionary(h.classPointer(DICTIONARY), next));
    for (const [key] of h.entries(self)) await h.associated(self, key, 0);
    for (const [key, value] of h.entries(kept)) await h.associated(self, key, value);
  });
}
