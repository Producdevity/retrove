import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument } from "../../objc/host";
import { BYTES_PER_WORD, NOT_FOUND } from "../host/constants";
import { comparisonOrder, mergeSorted } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { indexList, makeIndexSet } from "./index-sets";
import { invokeBlock, visitWithStop } from "./members";
import { sortWithDescriptors } from "./sort-descriptors";

const ARRAY = "NSArray";
export const EnumerationOption = { Concurrent: 1, Reverse: 2 } as const;
export const SortOption = { Concurrent: 1, Stable: 16 } as const;
const BinarySearch = { FirstEqual: 0x100, LastEqual: 0x200, InsertionIndex: 0x400 } as const;
const Search = { Object: 0, Location: 1, Length: 2, Options: 3, Comparator: 4 } as const;
type Entry = readonly [index: number, object: number];

export function rangeError(location: number, length: number, count: number): Error {
  return new Error(
    `NSRangeException: range {${location}, ${length}} extends beyond bounds [0 .. ${count - 1}]`,
  );
}
export function checkedRange(count: number, location: number, length: number): void {
  if (location > count || length > count - location) throw rangeError(location, length, count);
}
/** The (index, object) pairs a block enumeration visits, in visiting order. */
export function entriesOf(
  list: readonly number[],
  indexes: readonly number[] | undefined,
  options: number,
): Entry[] {
  const positions = indexes ?? list.map((_, index) => index);
  const entries = positions.map((index): Entry => {
    const object = list[index];
    if (object === undefined) throw rangeError(index, 1, list.length);
    return [index, object];
  });
  return options & EnumerationOption.Reverse ? entries.reverse() : entries;
}
/** Indices whose block result was true, stopping early after `limit` matches. */
async function passing(
  ctx: FoundationContext,
  block: number,
  entries: readonly Entry[],
  limit: number,
): Promise<number[]> {
  const found: number[] = [];
  if (!block) throw new GuestRaise(ExceptionName.InvalidArgument, "nil block");
  await visitWithStop(
    ctx,
    block,
    entries,
    ([index, object]) => [object, index],
    ([index], accepted) => {
      if (accepted) found.push(index);
      return found.length >= limit;
    },
  );
  return found;
}
function sortedBy(ctx: FoundationContext, list: readonly number[], block: number) {
  return mergeSorted(list, async (left, right) =>
    comparisonOrder(await invokeBlock(ctx, block, [left, right])),
  );
}
export function sortedWithOptions(
  ctx: FoundationContext,
  list: readonly number[],
  block: number,
): Promise<number[]> {
  if (!block) throw new GuestRaise(ExceptionName.InvalidArgument, "nil comparator");
  return sortedBy(ctx, list, block);
}
async function binarySearch(
  ctx: FoundationContext,
  list: readonly number[],
  args: (index: number) => number,
): Promise<number> {
  const location = args(Search.Location),
    length = args(Search.Length),
    options = args(Search.Options);
  checkedRange(list.length, location, length);
  const exact = BinarySearch.FirstEqual | BinarySearch.LastEqual;
  if ((options & exact) === exact)
    throw new GuestRaise(
      ExceptionName.InvalidArgument,
      "FirstEqual and LastEqual are mutually exclusive",
    );
  if (!args(Search.Comparator))
    throw new GuestRaise(ExceptionName.InvalidArgument, "nil comparator");
  const order = async (index: number) =>
    comparisonOrder(
      await invokeBlock(ctx, args(Search.Comparator), [list[index] ?? 0, args(Search.Object)]),
    );
  const bound = async (strict: boolean): Promise<number> => {
    let low = location,
      high = location + length;
    while (low < high) {
      const middle = low + ((high - low) >> 1);
      const result = await order(middle);
      if (strict ? result <= 0 : result < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const first = await bound(false),
    after = await bound(true);
  if (options & BinarySearch.InsertionIndex)
    return options & BinarySearch.LastEqual ? after : first;
  if (first === after) return NOT_FOUND;
  return options & BinarySearch.LastEqual ? after - 1 : first;
}

function installBlockSearches(ctx: FoundationContext): void {
  const { method, items } = ctx;
  const forms: [string, boolean, boolean, boolean][] = [
    ["PassingTest:", false, false, false],
    ["WithOptions:passingTest:", true, false, false],
    ["AtIndexes:options:passingTest:", true, true, false],
  ];
  for (const [suffix, withOptions, withIndexes] of forms) {
    const resolve = async (self: number, args: (index: number) => number) => {
      const indexes = withIndexes ? await indexList(ctx, args(Argument.First)) : undefined;
      const options = withOptions ? args(withIndexes ? Argument.Second : Argument.First) : 0;
      const block = args(
        withIndexes ? Argument.Third : withOptions ? Argument.Second : Argument.First,
      );
      return { entries: entriesOf(items(self), indexes, options), block };
    };
    method(ARRAY, false, "indexOfObject" + suffix, async (self, args) => {
      const { entries, block } = await resolve(self, args);
      return (await passing(ctx, block, entries, 1))[0] ?? NOT_FOUND;
    });
    method(ARRAY, false, "indexesOfObjects" + suffix, async (self, args) => {
      const { entries, block } = await resolve(self, args);
      return makeIndexSet(
        ctx,
        (await passing(ctx, block, entries, Infinity)).sort((a, b) => a - b),
      );
    });
  }
  method(ARRAY, false, "enumerateObjectsWithOptions:usingBlock:", (self, args) =>
    visitWithStop(
      ctx,
      args(Argument.Second),
      entriesOf(items(self), undefined, args(Argument.First)),
      ([index, object]) => [object, index],
    ),
  );
  method(ARRAY, false, "enumerateObjectsAtIndexes:options:usingBlock:", async (self, args) =>
    visitWithStop(
      ctx,
      args(Argument.Third),
      entriesOf(items(self), await indexList(ctx, args(Argument.First)), args(Argument.Second)),
      ([index, object]) => [object, index],
    ),
  );
}

export function installArrayQueries(ctx: FoundationContext): void {
  const { method, items, autorelease } = ctx;
  installBlockSearches(ctx);
  method(ARRAY, false, "indexOfObject:inSortedRange:options:usingComparator:", (self, args) =>
    binarySearch(ctx, items(self), args),
  );
  method(ARRAY, false, "getObjects:", (self, args) => {
    items(self).forEach((object, index) => ctx.write(args(0) + index * BYTES_PER_WORD, object));
  });
  method(ARRAY, false, "getObjects:range:", (self, args) => {
    checkedRange(items(self).length, args(Argument.Second), args(Argument.Third));
    items(self)
      .slice(args(Argument.Second), args(Argument.Second) + args(Argument.Third))
      .forEach((object, index) => ctx.write(args(0) + index * BYTES_PER_WORD, object));
  });
  method(ARRAY, false, "objectsAtIndexes:", async (self, args) =>
    autorelease(
      ctx.array(
        entriesOf(items(self), await indexList(ctx, args(0)), 0).map(([, object]) => object),
      ),
    ),
  );
  method(ARRAY, false, "indexOfObjectIdenticalTo:inRange:", (self, args) => {
    checkedRange(items(self).length, args(Argument.Second), args(Argument.Third));
    const at = items(self).indexOf(args(0), args(Argument.Second));
    return at < 0 || at >= args(Argument.Second) + args(Argument.Third) ? NOT_FOUND : at;
  });
  method(ARRAY, false, "firstObjectCommonWithArray:", async (self, args) => {
    for (const object of [...items(self)])
      if (await ctx.send(args(0), "containsObject:", [object])) return object;
    return 0;
  });
  method(ARRAY, false, "initWithObjects:count:", (self, args) => {
    for (let index = 0; index < args(1); index++) {
      const object = ctx.read(args(0) + index * BYTES_PER_WORD);
      if (!object)
        throw new GuestRaise(ExceptionName.InvalidArgument, `nil object at index ${index}`);
      items(self).push(ctx.retain(object));
    }
    return self;
  });
  method(ARRAY, false, "sortedArrayWithOptions:usingComparator:", async (self, args) =>
    autorelease(ctx.array(await sortedWithOptions(ctx, items(self), args(Argument.Second)))),
  );
  method(ARRAY, false, "sortedArrayUsingDescriptors:", async (self, args) =>
    autorelease(ctx.array(await sortWithDescriptors(ctx, items(self), ctx.items(args(0))))),
  );
  for (const selector of ["descriptionWithLocale:", "descriptionWithLocale:indent:"])
    method(ARRAY, false, selector, (self) => ctx.send(self, "description"));
  method(ARRAY, false, "pathsMatchingExtensions:", async (self, args) => {
    const wanted = items(args(0)).map((value) => ctx.text(value));
    const matches = items(self).filter((value) => {
      const name = ctx.text(value),
        dot = name.lastIndexOf(".");
      return dot > 0 && wanted.includes(name.slice(dot + 1));
    });
    return autorelease(ctx.array(matches));
  });
}
