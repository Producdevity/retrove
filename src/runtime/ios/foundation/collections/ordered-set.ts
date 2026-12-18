import { Argument, type HostResult } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { ExceptionName } from "../exceptions";
import type { FoundationContext } from "../host/types";
import { copies, positionOf } from "./members";
import { installOrderedSetExtras } from "./ordered-set-extras";

const ORDERED_SET = "NSOrderedSet";
const MUTABLE_ORDERED_SET = "NSMutableOrderedSet";
const ARRAY = "NSArray";
const MUTABLE_ARRAY = "NSMutableArray";
/** Ordered sets keep their members the way arrays do, so these array methods apply unchanged. */
const ARRAY_METHODS = [
  "count",
  "objectAtIndex:",
  "objectAtIndexedSubscript:",
  "indexOfObject:",
  "containsObject:",
  "firstObject",
  "lastObject",
  "objectEnumerator",
  "reverseObjectEnumerator",
  "countByEnumeratingWithState:objects:count:",
  "enumerateObjectsUsingBlock:",
  "enumerateObjectsWithOptions:usingBlock:",
  "enumerateObjectsAtIndexes:options:usingBlock:",
  "indexOfObjectPassingTest:",
  "indexOfObjectWithOptions:passingTest:",
  "indexOfObjectAtIndexes:options:passingTest:",
  "indexesOfObjectsPassingTest:",
  "indexesOfObjectsWithOptions:passingTest:",
  "indexesOfObjectsAtIndexes:options:passingTest:",
  "indexOfObject:inSortedRange:options:usingComparator:",
  "objectsAtIndexes:",
  "getObjects:range:",
  "firstObjectCommonWithArray:",
  "sortedArrayWithOptions:usingComparator:",
  "sortedArrayUsingDescriptors:",
  "sortedArrayUsingComparator:",
  "dealloc",
] as const;
const MUTABLE_ARRAY_METHODS = [
  "removeObjectAtIndex:",
  "removeObject:",
  "removeAllObjects",
  "removeObjectsInArray:",
  "exchangeObjectAtIndex:withObjectAtIndex:",
  "sortUsingComparator:",
  "sortUsingDescriptors:",
  "sortWithOptions:usingComparator:",
  "removeObjectsAtIndexes:",
] as const;

export function installOrderedSets(ctx: FoundationContext): void {
  const { method, items, h } = ctx;
  ctx.hostClass(ORDERED_SET, "NSObject");
  ctx.hostClass(MUTABLE_ORDERED_SET, ORDERED_SET);
  for (const [cls, arrayClass, selectors] of [
    [ORDERED_SET, ARRAY, ARRAY_METHODS],
    [MUTABLE_ORDERED_SET, MUTABLE_ARRAY, MUTABLE_ARRAY_METHODS],
  ] as const)
    for (const selector of selectors)
      method(cls, false, selector, (self, args) =>
        callImplementation(ctx.lookup(h.classPointer(arrayClass), selector), self, args),
      );
  const addAll = async (self: number, objects: readonly number[]): Promise<number> => {
    for (const object of [...objects])
      if ((await positionOf(ctx, items(self), object)) < 0) items(self).push(ctx.retain(object));
    return self;
  };
  const create = (cls: number, objects: readonly number[]) =>
    addAll(ctx.autorelease(ctx.alloc(cls)), objects);
  const variadic = (args: (index: number) => number): number[] => {
    const objects: number[] = [];
    for (let index = 0; args(index); index++) objects.push(args(index));
    return objects;
  };
  method(ORDERED_SET, true, "orderedSet", (cls) => create(cls, []));
  for (const [suffix, objects] of [
    ["Object:", (args: (index: number) => number) => [args(Argument.First)]],
    ["Objects:", variadic],
    ["Array:", (args: (index: number) => number) => items(args(Argument.First))],
    ["Set:", (args: (index: number) => number) => items(args(Argument.First))],
    ["OrderedSet:", (args: (index: number) => number) => items(args(Argument.First))],
  ] as const) {
    method(ORDERED_SET, true, `orderedSetWith${suffix}`, (cls, args) => create(cls, objects(args)));
    method(ORDERED_SET, false, `initWith${suffix}`, (self, args) => addAll(self, objects(args)));
  }
  method(ORDERED_SET, false, "initWithArray:copyItems:", async (self, args) => {
    const members = items(args(Argument.First));
    if (!args(Argument.Second)) return addAll(self, members);
    const owned = await copies(ctx, members);
    await addAll(self, owned);
    for (const copy of owned) await ctx.release(copy);
    return self;
  });
  method(ORDERED_SET, false, "array", (self) => ctx.autorelease(ctx.array([...items(self)])));
  method(ORDERED_SET, false, "set", (self) => create(h.classPointer("NSSet"), items(self)));
  method(ORDERED_SET, false, "isEqualToOrderedSet:", async (self, args) => {
    const other = items(args(Argument.First));
    if (items(self).length !== other.length) return 0;
    for (const [index, object] of [...items(self)].entries())
      if ((await positionOf(ctx, [other[index] ?? 0], object)) < 0) return 0;
    return 1;
  });
  for (const [selector, cls] of [
    ["copy", ORDERED_SET],
    ["mutableCopy", MUTABLE_ORDERED_SET],
  ] as const)
    method(ORDERED_SET, false, selector, (self) =>
      addAll(ctx.alloc(h.classPointer(cls)), items(self)),
    );
  installOrderedSetEdits(ctx, addAll);
  installOrderedSetExtras(ctx, addAll);
}

function installOrderedSetEdits(
  ctx: FoundationContext,
  addAll: (self: number, objects: readonly number[]) => Promise<number>,
): void {
  const { method, items } = ctx;
  method(MUTABLE_ORDERED_SET, false, "initWithCapacity:", (self) => self);
  method(MUTABLE_ORDERED_SET, true, "orderedSetWithCapacity:", (cls) =>
    ctx.autorelease(ctx.alloc(cls)),
  );
  method(MUTABLE_ORDERED_SET, false, "addObject:", async (self, args) => {
    if (!args(Argument.First))
      return ctx.h.raise(
        ExceptionName.InvalidArgument,
        "*** -[NSMutableOrderedSet addObject:]: object cannot be nil",
      );
    await addAll(self, [args(Argument.First)]);
  });
  for (const selector of ["addObjectsFromArray:", "unionSet:", "unionOrderedSet:"])
    method(MUTABLE_ORDERED_SET, false, selector, async (self, args) => {
      await addAll(self, items(args(Argument.First)));
    });
  method(MUTABLE_ORDERED_SET, false, "insertObject:atIndex:", async (self, args) => {
    const [object, index] = [args(Argument.First), args(Argument.Second)];
    if (!object)
      return ctx.h.raise(
        ExceptionName.InvalidArgument,
        "*** -[NSMutableOrderedSet insertObject:atIndex:]: object cannot be nil",
      );
    if (index > items(self).length)
      return ctx.h.raise(
        ExceptionName.Range,
        `*** -[NSMutableOrderedSet insertObject:atIndex:]: index ${index} beyond bounds for count ${items(self).length}`,
      );
    if ((await positionOf(ctx, items(self), object)) < 0)
      items(self).splice(index, 0, ctx.retain(object));
  });
  const replace = async (self: number, index: number, object: number): Promise<HostResult> => {
    const members = items(self);
    if (!object || index > members.length)
      return ctx.h.raise(
        object ? ExceptionName.Range : ExceptionName.InvalidArgument,
        object
          ? `*** -[NSMutableOrderedSet replaceObjectAtIndex:withObject:]: index ${index} beyond bounds for count ${members.length}`
          : "*** -[NSMutableOrderedSet replaceObjectAtIndex:withObject:]: object cannot be nil",
      );
    const position = await positionOf(ctx, members, object);
    if (position >= 0 && position !== index) return;
    const [old] = members.splice(index, 1, ctx.retain(object));
    if (old) await ctx.release(old);
  };
  method(MUTABLE_ORDERED_SET, false, "replaceObjectAtIndex:withObject:", (self, args) =>
    replace(self, args(Argument.First), args(Argument.Second)),
  );
  for (const selector of ["setObject:atIndex:", "setObject:atIndexedSubscript:"])
    method(MUTABLE_ORDERED_SET, false, selector, (self, args) =>
      replace(self, args(Argument.Second), args(Argument.First)),
    );
  method(MUTABLE_ORDERED_SET, false, "removeObjectsInRange:", async (self, args) => {
    const [start, count] = [args(Argument.First), args(Argument.Second)];
    if (start + count > items(self).length)
      return ctx.h.raise(
        ExceptionName.Range,
        `*** -[NSMutableOrderedSet removeObjectsInRange:]: range {${start}, ${count}} extends beyond bounds [0 .. ${items(self).length}]`,
      );
    for (const object of items(self).splice(start, count)) await ctx.release(object);
  });
}
