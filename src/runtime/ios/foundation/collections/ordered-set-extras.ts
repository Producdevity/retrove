import { after } from "../../libc/files/eventually";
import { Argument } from "../../objc/host";
import { BYTES_PER_WORD } from "../host/constants";
import { reorder } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { checkedRange, sortedWithOptions } from "./array-queries";
import { indexList } from "./index-sets";
import { copies, positionOf } from "./members";

const ORDERED_SET = "NSOrderedSet";
const MUTABLE_ORDERED_SET = "NSMutableOrderedSet";
type Members = (self: number, objects: readonly number[]) => Promise<number>;
type Args = (index: number) => number;

/** Members of `source`, limited to a range when `ranged`, copied when the copy flag is set. */
async function sourceMembers(ctx: FoundationContext, args: Args, ranged: boolean) {
  const all = ctx.items(args(Argument.First));
  const [location, length] = ranged ? [args(Argument.Second), args(Argument.Third)] : [0, 0];
  if (ranged) checkedRange(all.length, location, length);
  const members = ranged ? all.slice(location, location + length) : [...all];
  return args(ranged ? Argument.Fourth : Argument.Second) ? copies(ctx, members) : members;
}

function installConstruction(ctx: FoundationContext, addAll: Members): void {
  const { method } = ctx;
  const words = (args: Args) =>
    Array.from({ length: args(Argument.Second) }, (_, index) =>
      ctx.read(args(Argument.First) + index * BYTES_PER_WORD),
    );
  method(ORDERED_SET, false, "initWithObjects:count:", (self, args) => addAll(self, words(args)));
  method(ORDERED_SET, true, "orderedSetWithObjects:count:", async (cls, args) =>
    ctx.autorelease(await addAll(ctx.alloc(cls), words(args))),
  );
  for (const [suffix, ranged] of [
    ["Array:range:copyItems:", true],
    ["OrderedSet:range:copyItems:", true],
    ["OrderedSet:copyItems:", false],
    ["Set:copyItems:", false],
  ] as const) {
    const fill = async (self: number, args: Args) => {
      const members = await sourceMembers(ctx, args, ranged);
      await addAll(self, members);
      if (args(ranged ? Argument.Fourth : Argument.Second))
        for (const copy of members) await ctx.release(copy);
      return self;
    };
    method(ORDERED_SET, false, `initWith${suffix}`, fill);
    method(ORDERED_SET, true, `orderedSetWith${suffix}`, async (cls, args) =>
      ctx.autorelease(await fill(ctx.alloc(cls), args)),
    );
  }
}

function installQueries(ctx: FoundationContext, addAll: Members): void {
  const { method, items } = ctx;
  const shared = async (self: number, other: number, every: boolean) => {
    for (const object of [...items(self)]) {
      const found = (await positionOf(ctx, items(other), object)) >= 0;
      if (found !== every) return Number(found);
    }
    return Number(every);
  };
  for (const kind of ["OrderedSet", "Set"]) {
    method(ORDERED_SET, false, `intersects${kind}:`, (self, args) =>
      shared(self, args(Argument.First), false),
    );
    method(ORDERED_SET, false, `isSubsetOf${kind}:`, (self, args) =>
      shared(self, args(Argument.First), true),
    );
  }
  method(ORDERED_SET, false, "reversedOrderedSet", (self) =>
    addAll(ctx.autorelease(ctx.alloc(ctx.h.classPointer(ORDERED_SET))), [...items(self)].reverse()),
  );
  method(ORDERED_SET, false, "filteredOrderedSetUsingPredicate:", async (self, args) => {
    const kept: number[] = [];
    for (const object of [...items(self)])
      if (await ctx.send(args(Argument.First), "evaluateWithObject:", [object])) kept.push(object);
    return addAll(ctx.autorelease(ctx.alloc(ctx.h.classPointer(ORDERED_SET))), kept);
  });
  method(ORDERED_SET, false, "description", (self) =>
    after(ctx.h.objectDescription(self), ctx.string),
  );
}

/** Removes members for which `drop` holds, releasing them. */
async function removeWhere(
  ctx: FoundationContext,
  self: number,
  drop: (object: number) => Promise<boolean>,
): Promise<void> {
  for (const object of [...ctx.items(self)]) {
    if (!(await drop(object))) continue;
    const at = ctx.items(self).indexOf(object);
    if (at < 0) continue;
    ctx.items(self).splice(at, 1);
    await ctx.release(object);
  }
}

function installEdits(ctx: FoundationContext, addAll: Members): void {
  const { method, items } = ctx;
  method(MUTABLE_ORDERED_SET, false, "addObjects:count:", async (self, args) => {
    await addAll(
      self,
      Array.from({ length: args(Argument.Second) }, (_, index) =>
        ctx.read(args(Argument.First) + index * BYTES_PER_WORD),
      ),
    );
  });
  for (const kind of ["OrderedSet", "Set"]) {
    const inOther = (args: Args) => async (object: number) =>
      (await positionOf(ctx, items(args(Argument.First)), object)) >= 0;
    method(MUTABLE_ORDERED_SET, false, `intersect${kind}:`, async (self, args) => {
      const contained = inOther(args);
      await removeWhere(ctx, self, async (object) => !(await contained(object)));
    });
    method(MUTABLE_ORDERED_SET, false, `minus${kind}:`, (self, args) =>
      removeWhere(ctx, self, inOther(args)),
    );
  }
  method(MUTABLE_ORDERED_SET, false, "filterUsingPredicate:", (self, args) =>
    removeWhere(
      ctx,
      self,
      async (object) => !(await ctx.send(args(Argument.First), "evaluateWithObject:", [object])),
    ),
  );
  method(MUTABLE_ORDERED_SET, false, "moveObjectsAtIndexes:toIndex:", async (self, args) => {
    const indexes = await indexList(ctx, args(Argument.First));
    const moved = indexes.map((index) => items(self)[index] ?? 0);
    const rest = items(self).filter((_, index) => !indexes.includes(index));
    checkedRange(rest.length, args(Argument.Second), 0);
    rest.splice(args(Argument.Second), 0, ...moved);
    items(self).splice(0, items(self).length, ...rest);
  });
  method(MUTABLE_ORDERED_SET, false, "sortRange:options:usingComparator:", async (self, args) => {
    const [location, length] = [args(Argument.First), args(Argument.Second)];
    checkedRange(items(self).length, location, length);
    const sorted = await sortedWithOptions(
      ctx,
      items(self).slice(location, location + length),
      args(Argument.Fourth),
    );
    reorder(items(self), sorted, location, location + length);
  });
  installIndexedEdits(ctx);
}

function installIndexedEdits(ctx: FoundationContext): void {
  const { method, items } = ctx;
  const insertAt = async (self: number, index: number, object: number) => {
    if ((await positionOf(ctx, items(self), object)) < 0)
      items(self).splice(index, 0, ctx.retain(object));
  };
  method(MUTABLE_ORDERED_SET, false, "insertObjects:atIndexes:", async (self, args) => {
    const objects = [...items(args(Argument.First))];
    const indexes = await indexList(ctx, args(Argument.Second));
    for (const [position, index] of indexes.entries())
      await insertAt(self, index, objects[position] ?? 0);
  });
  const replaceAll = async (self: number, indexes: readonly number[], objects: number[]) => {
    for (const [position, index] of indexes.entries())
      await ctx.send(self, "replaceObjectAtIndex:withObject:", [index, objects[position] ?? 0]);
  };
  method(MUTABLE_ORDERED_SET, false, "replaceObjectsAtIndexes:withObjects:", async (self, args) =>
    replaceAll(self, await indexList(ctx, args(Argument.First)), [...items(args(Argument.Second))]),
  );
  method(
    MUTABLE_ORDERED_SET,
    false,
    "replaceObjectsInRange:withObjects:count:",
    async (self, args) => {
      const [location, length] = [args(Argument.First), args(Argument.Second)];
      checkedRange(items(self).length, location, length);
      const objects = Array.from({ length: args(Argument.Fourth) }, (_, index) =>
        ctx.read(args(Argument.Third) + index * BYTES_PER_WORD),
      );
      for (const old of items(self).splice(location, length)) await ctx.release(old);
      for (const [offset, object] of objects.entries())
        await insertAt(self, location + offset, object);
    },
  );
}

/** Key-value coding passes a key on to every member. */
function installKeyValues(ctx: FoundationContext, addAll: Members): void {
  const { method, items } = ctx;
  method(ORDERED_SET, false, "valueForKey:", async (self, args) => {
    const values: number[] = [];
    for (const member of [...items(self)]) {
      const value = await ctx.send(member, "valueForKey:", [args(Argument.First)]);
      if (typeof value === "object") return value;
      values.push(Number(value) || ctx.h.singleton("NSNull")());
    }
    return ctx.autorelease(await addAll(ctx.alloc(ctx.h.classPointer(ORDERED_SET)), values));
  });
  method(ORDERED_SET, false, "setValue:forKey:", async (self, args) => {
    for (const member of [...items(self)]) {
      const words = [args(Argument.First), args(Argument.Second)],
        result = await ctx.send(member, "setValue:forKey:", words);
      if (typeof result === "object") return result;
    }
    return undefined;
  });
}

/** NSOrderedSet construction variants, set algebra and the indexed NSMutableOrderedSet edits. */
export function installOrderedSetExtras(ctx: FoundationContext, addAll: Members): void {
  installConstruction(ctx, addAll);
  installQueries(ctx, addAll);
  installEdits(ctx, addAll);
  installKeyValues(ctx, addAll);
}
