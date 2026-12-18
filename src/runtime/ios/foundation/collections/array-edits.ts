import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { checkedRange, rangeError, sortedWithOptions } from "./array-queries";
import { indexList } from "./index-sets";
import { positionOf } from "./members";
import { sortWithDescriptors } from "./sort-descriptors";

const MUTABLE_ARRAY = "NSMutableArray";
const Replace = { Location: 0, Length: 1, Source: 2, From: 3, Count: 4 } as const;

interface Editors {
  dropAt: (self: number, indexes: readonly number[]) => Promise<void>;
  replaceRange: (
    self: number,
    location: number,
    length: number,
    objects: number[],
  ) => Promise<void>;
}
function editors(ctx: FoundationContext): Editors {
  const { items } = ctx;
  const dropAt = async (self: number, indexes: readonly number[]) => {
    const list = items(self);
    for (const index of indexes) if (index >= list.length) throw rangeError(index, 1, list.length);
    for (const index of [...indexes].sort((a, b) => b - a)) {
      const [removed] = list.splice(index, 1);
      if (removed !== undefined) await ctx.release(removed);
    }
  };
  const replaceRange = async (
    self: number,
    location: number,
    length: number,
    objects: number[],
  ) => {
    const list = items(self);
    checkedRange(list.length, location, length);
    const kept = objects.map(ctx.retain);
    for (const removed of list.splice(location, length, ...kept)) await ctx.release(removed);
  };
  return { dropAt, replaceRange };
}

function installRemovals(ctx: FoundationContext, { dropAt }: Editors): void {
  const { method, items } = ctx;
  const matching = async (
    self: number,
    target: number,
    location: number,
    length: number,
    identical: boolean,
  ) => {
    checkedRange(items(self).length, location, length);
    const found: number[] = [];
    for (let index = location; index < location + length; index++) {
      const member = items(self)[index];
      if (member === undefined) continue;
      if (member === target || (!identical && (await positionOf(ctx, [member], target)) === 0))
        found.push(index);
    }
    await dropAt(self, found);
  };
  method(MUTABLE_ARRAY, false, "removeObject:inRange:", (self, args) =>
    matching(self, args(0), args(Argument.Second), args(Argument.Third), false),
  );
  method(MUTABLE_ARRAY, false, "removeObjectIdenticalTo:", (self, args) =>
    matching(self, args(0), 0, items(self).length, true),
  );
  method(MUTABLE_ARRAY, false, "removeObjectIdenticalTo:inRange:", (self, args) =>
    matching(self, args(0), args(Argument.Second), args(Argument.Third), true),
  );
  method(MUTABLE_ARRAY, false, "removeObjectsAtIndexes:", async (self, args) =>
    dropAt(self, await indexList(ctx, args(0))),
  );
  method(MUTABLE_ARRAY, false, "removeObjectsFromIndices:numIndices:", (self, args) =>
    dropAt(
      self,
      Array.from({ length: args(1) }, (_, offset) =>
        ctx.read(args(0) + offset * Uint32Array.BYTES_PER_ELEMENT),
      ),
    ),
  );
}

function installInsertions(ctx: FoundationContext, { replaceRange }: Editors): void {
  const { method, items } = ctx;
  method(MUTABLE_ARRAY, false, "insertObjects:atIndexes:", async (self, args) => {
    const objects = [...items(args(0))],
      indexes = await indexList(ctx, args(1));
    if (objects.length !== indexes.length)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "count of objects differs from count of indexes",
      );
    const list = items(self);
    indexes.forEach((index, offset) => {
      if (index > list.length) throw rangeError(index, 0, list.length);
      list.splice(index, 0, ctx.retain(objects[offset] ?? 0));
    });
  });
  method(MUTABLE_ARRAY, false, "replaceObjectsAtIndexes:withObjects:", async (self, args) => {
    const objects = [...items(args(Argument.Second))],
      indexes = await indexList(ctx, args(0));
    if (objects.length !== indexes.length)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "count of objects differs from count of indexes",
      );
    for (const [offset, index] of indexes.entries())
      await replaceRange(self, index, 1, [objects[offset] ?? 0]);
  });
  method(MUTABLE_ARRAY, false, "replaceObjectsInRange:withObjectsFromArray:", (self, args) =>
    replaceRange(self, args(Replace.Location), args(Replace.Length), [
      ...items(args(Replace.Source)),
    ]),
  );
  method(
    MUTABLE_ARRAY,
    false,
    "replaceObjectsInRange:withObjectsFromArray:range:",
    (self, args) => {
      const source = items(args(Replace.Source));
      checkedRange(source.length, args(Replace.From), args(Replace.Count));
      return replaceRange(
        self,
        args(Replace.Location),
        args(Replace.Length),
        source.slice(args(Replace.From), args(Replace.From) + args(Replace.Count)),
      );
    },
  );
}

function installSorting(ctx: FoundationContext): void {
  const { method, items } = ctx;
  const reorder = (self: number, result: readonly number[]) => {
    items(self).splice(0, result.length, ...result);
  };
  method(MUTABLE_ARRAY, false, "sortUsingDescriptors:", async (self, args) =>
    reorder(self, await sortWithDescriptors(ctx, items(self), items(args(0)))),
  );
  method(MUTABLE_ARRAY, false, "sortWithOptions:usingComparator:", async (self, args) =>
    reorder(self, await sortedWithOptions(ctx, items(self), args(Argument.Second))),
  );
}

export function installArrayEdits(ctx: FoundationContext): void {
  const shared = editors(ctx);
  installRemovals(ctx, shared);
  installInsertions(ctx, shared);
  installSorting(ctx);
}
