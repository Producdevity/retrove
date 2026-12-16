import { Argument } from "../../objc/host";
import { NOT_FOUND } from "../host/constants";
import { comparisonOrder, mergeSorted } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { copies, invokeBlock, positionOf, visitWithStop } from "./members";

const ARRAY = "NSArray";
const MUTABLE_ARRAY = "NSMutableArray";
const OUT_OF_BOUNDS = "NSArray index outside bounds";

export function installArrayBlocksAndRanges(ctx: FoundationContext): void {
  const { method, items, autorelease } = ctx;
  const slice = (self: number, location: number, length: number): number[] => {
    if (location + length > items(self).length) throw new Error(OUT_OF_BOUNDS);
    return items(self).slice(location, location + length);
  };
  method(ARRAY, false, "subarrayWithRange:", (self, args) =>
    autorelease(ctx.array(slice(self, args(Argument.First), args(Argument.Second)))),
  );
  method(ARRAY, false, "indexOfObject:inRange:", async (self, args) => {
    const location = args(Argument.Second);
    const index = await positionOf(
      ctx,
      slice(self, location, args(Argument.Third)),
      args(Argument.First),
    );
    return index < 0 ? NOT_FOUND : location + index;
  });
  method(ARRAY, false, "initWithArray:copyItems:", async (self, args) => {
    const source = [...items(args(Argument.First))];
    items(self).push(
      ...(args(Argument.Second) ? await copies(ctx, source) : source.map(ctx.retain)),
    );
    return self;
  });
  method(ARRAY, false, "enumerateObjectsUsingBlock:", (self, args) =>
    visitWithStop(ctx, args(Argument.First), [...items(self)], (object, index) => [object, index]),
  );
  const sorted = (self: number, block: number) =>
    mergeSorted(items(self), async (left, right) =>
      comparisonOrder(await invokeBlock(ctx, block, [left, right])),
    );
  method(ARRAY, false, "sortedArrayUsingComparator:", async (self, args) =>
    autorelease(ctx.array(await sorted(self, args(Argument.First)))),
  );
  method(MUTABLE_ARRAY, false, "sortUsingComparator:", async (self, args) => {
    const result = await sorted(self, args(Argument.First));
    items(self).splice(0, result.length, ...result);
  });
  method(MUTABLE_ARRAY, false, "exchangeObjectAtIndex:withObjectAtIndex:", (self, args) => {
    const list = items(self),
      first = list[args(Argument.First)],
      second = list[args(Argument.Second)];
    if (first === undefined || second === undefined) throw new Error(OUT_OF_BOUNDS);
    list[args(Argument.First)] = second;
    list[args(Argument.Second)] = first;
  });
  method(MUTABLE_ARRAY, false, "setArray:", async (self, args) => {
    const next = items(args(Argument.First)).map(ctx.retain);
    for (const object of items(self).splice(0, items(self).length, ...next))
      await ctx.release(object);
  });
}
