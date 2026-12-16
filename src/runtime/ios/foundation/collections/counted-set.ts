import { Argument } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import type { FoundationContext } from "../host/types";
import { positionOf } from "./members";

const COUNTED_SET = "NSCountedSet";
const MUTABLE_SET = "NSMutableSet";

/** NSCountedSet: one stored member per distinct object, with the number of times it was added. */
export function installCountedSets(ctx: FoundationContext): void {
  const { method, items } = ctx;
  ctx.hostClass(COUNTED_SET, MUTABLE_SET);
  const counts = new Map<number, Map<number, number>>();
  const countsOf = (self: number): Map<number, number> => {
    let found = counts.get(self);
    if (!found) {
      found = new Map();
      counts.set(self, found);
    }
    return found;
  };
  const member = async (self: number, object: number): Promise<number | undefined> =>
    items(self)[await positionOf(ctx, items(self), object)];
  const add = async (self: number, object: number): Promise<void> => {
    if (!object) throw new Error("Adding nil to NSCountedSet");
    const found = (await member(self, object)) ?? ctx.retain(object);
    const held = countsOf(self);
    if (!held.has(found)) items(self).push(found);
    held.set(found, (held.get(found) ?? 0) + 1);
  };
  const addAll = async (self: number, objects: readonly number[]): Promise<number> => {
    for (const object of [...objects]) await add(self, object);
    return self;
  };
  method(COUNTED_SET, false, "addObject:", (self, args) => add(self, args(Argument.First)));
  method(COUNTED_SET, false, "removeObject:", async (self, args) => {
    const found = await member(self, args(Argument.First));
    if (found === undefined) return;
    const held = countsOf(self),
      remaining = (held.get(found) ?? 1) - 1;
    if (remaining) {
      held.set(found, remaining);
      return;
    }
    held.delete(found);
    items(self).splice(items(self).indexOf(found), 1);
    await ctx.release(found);
  });
  method(COUNTED_SET, false, "removeAllObjects", async (self) => {
    counts.delete(self);
    for (const object of items(self).splice(0)) await ctx.release(object);
  });
  method(COUNTED_SET, false, "countForObject:", async (self, args) => {
    const found = await member(self, args(Argument.First));
    return found === undefined ? 0 : (countsOf(self).get(found) ?? 0);
  });
  for (const source of ["Array", "Set"]) {
    method(COUNTED_SET, false, `initWith${source}:`, (self, args) =>
      addAll(self, items(args(Argument.First))),
    );
    method(COUNTED_SET, true, `setWith${source}:`, (cls, args) =>
      addAll(ctx.autorelease(ctx.alloc(cls)), items(args(Argument.First))),
    );
  }
  for (const [selector, reads] of [
    ["setWithObject:", 1],
    ["setWithObjects:", Infinity],
  ] as const)
    method(COUNTED_SET, true, selector, (cls, args) => {
      const objects: number[] = [];
      for (let index = 0; index < reads && args(index); index++) objects.push(args(index));
      return addAll(ctx.autorelease(ctx.alloc(cls)), objects);
    });
  for (const selector of ["copy", "mutableCopy"])
    method(COUNTED_SET, false, selector, (self) => {
      const copy = ctx.alloc(ctx.h.classPointer(COUNTED_SET));
      items(copy).push(...items(self).map(ctx.retain));
      counts.set(copy, new Map(countsOf(self)));
      return copy;
    });
  method(COUNTED_SET, false, "dealloc", (self) => {
    counts.delete(self);
    return callImplementation(
      ctx.lookup(ctx.h.classPointer(MUTABLE_SET), "dealloc"),
      self,
      () => 0,
    );
  });
}
