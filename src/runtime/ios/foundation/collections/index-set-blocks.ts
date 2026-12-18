import { Argument } from "../../objc/host";
import { BYTES_PER_WORD, NOT_FOUND } from "../host/constants";
import type { FoundationContext } from "../host/types";
import { consecutiveRanges } from "../index-set-operations";
import { EnumerationOption } from "./array-queries";
import { indexList, makeIndexSet } from "./index-sets";
import { visitWithStop } from "./members";

const INDEX_SET = "NSIndexSet";
const Range = { Location: 0, Length: 1 } as const;
const MaxCount = { Buffer: 0, Count: 1, Range: 2 } as const;

function within(indexes: readonly number[], range?: readonly [number, number]): number[] {
  return range ? indexes.filter((i) => i >= range[0] && i - range[0] < range[1]) : [...indexes];
}
function installEnumerations(ctx: FoundationContext): void {
  const { method } = ctx;
  const forms: [string, boolean, boolean][] = [
    ["enumerateIndexesUsingBlock:", false, false],
    ["enumerateIndexesWithOptions:usingBlock:", false, true],
    ["enumerateIndexesInRange:options:usingBlock:", true, true],
  ];
  for (const [selector, ranged, withOptions] of forms)
    method(INDEX_SET, false, selector, async (self, args) => {
      const options = withOptions ? args(ranged ? Argument.Third : Argument.First) : 0;
      const block = args(ranged ? Argument.Fourth : withOptions ? Argument.Second : Argument.First);
      const range = ranged ? ([args(Range.Location), args(Range.Length)] as const) : undefined;
      const indexes = within(await indexList(ctx, self), range);
      if (options & EnumerationOption.Reverse) indexes.reverse();
      return visitWithStop(ctx, block, indexes, (index) => [index]);
    });
  const rangeForms: [string, boolean, boolean][] = [
    ["enumerateRangesUsingBlock:", false, false],
    ["enumerateRangesWithOptions:usingBlock:", false, true],
    ["enumerateRangesInRange:options:usingBlock:", true, true],
  ];
  for (const [selector, ranged, withOptions] of rangeForms)
    method(INDEX_SET, false, selector, async (self, args) => {
      const options = withOptions ? args(ranged ? Argument.Third : Argument.First) : 0;
      const block = args(ranged ? Argument.Fourth : withOptions ? Argument.Second : Argument.First);
      const range = ranged ? ([args(Range.Location), args(Range.Length)] as const) : undefined;
      const ranges = consecutiveRanges(within(await indexList(ctx, self), range));
      if (options & EnumerationOption.Reverse) ranges.reverse();
      return visitWithStop(ctx, block, ranges, ([location, length]) => [location, length]);
    });
}
function installSearches(ctx: FoundationContext): void {
  const { method } = ctx;
  const forms: [string, boolean, boolean][] = [
    ["PassingTest:", false, false],
    ["WithOptions:passingTest:", false, true],
    ["InRange:options:passingTest:", true, true],
  ];
  for (const [suffix, ranged, withOptions] of forms) {
    const matches = async (self: number, args: (index: number) => number, limit: number) => {
      const options = withOptions ? args(ranged ? Argument.Third : Argument.First) : 0;
      const block = args(ranged ? Argument.Fourth : withOptions ? Argument.Second : Argument.First);
      const range = ranged ? ([args(Range.Location), args(Range.Length)] as const) : undefined;
      const indexes = within(await indexList(ctx, self), range);
      if (options & EnumerationOption.Reverse) indexes.reverse();
      const found: number[] = [];
      await visitWithStop(
        ctx,
        block,
        indexes,
        (index) => [index],
        (index, accepted) => {
          if (accepted) found.push(index);
          return found.length >= limit;
        },
      );
      return found;
    };
    method(INDEX_SET, false, "index" + suffix, async (self, args) => {
      const found = await matches(self, args, 1);
      return found[0] ?? NOT_FOUND;
    });
    method(INDEX_SET, false, "indexes" + suffix, async (self, args) =>
      makeIndexSet(
        ctx,
        (await matches(self, args, Infinity)).sort((a, b) => a - b),
      ),
    );
  }
}

export function installIndexSetBlocks(ctx: FoundationContext): void {
  installEnumerations(ctx);
  installSearches(ctx);
  ctx.method(INDEX_SET, false, "getIndexes:maxCount:inIndexRange:", async (self, args) => {
    const pointer = args(MaxCount.Range);
    const [location, length] = pointer
      ? [ctx.read(pointer), ctx.read(pointer + BYTES_PER_WORD)]
      : [0, NOT_FOUND];
    const found = within(await indexList(ctx, self), [location, length]).slice(
      0,
      args(MaxCount.Count),
    );
    found.forEach((index, offset) =>
      ctx.write(args(MaxCount.Buffer) + offset * BYTES_PER_WORD, index),
    );
    if (pointer) {
      const next = (found.at(-1) ?? location + length - 1) + 1;
      ctx.write(pointer, next);
      ctx.write(pointer + BYTES_PER_WORD, Math.max(0, location + length - next));
    }
    return found.length;
  });
}
