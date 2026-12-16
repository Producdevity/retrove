import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { readString } from "../../../memory/guest-memory";
import { positionOf, visitWithStop } from "./members";

const SET = "NSSet";
const MUTABLE_SET = "NSMutableSet";

export function installSetAlgebra(ctx: FoundationContext): void {
  const { method, items } = ctx;
  const addAll = async (self: number, objects: readonly number[]): Promise<void> => {
    for (const object of [...objects])
      if ((await positionOf(ctx, items(self), object)) < 0) items(self).push(ctx.retain(object));
  };
  for (const source of ["Array", "Set"]) {
    method(SET, false, `initWith${source}:`, async (self, args) => {
      await addAll(self, items(args(Argument.First)));
      return self;
    });
    method(SET, true, `setWith${source}:`, async (cls, args) => {
      const set = ctx.autorelease(ctx.alloc(cls));
      await addAll(set, items(args(Argument.First)));
      return set;
    });
  }
  method(SET, false, "initWithObjects:", async (self, args) => {
    const objects: number[] = [];
    for (let index = 0; args(index); index++) objects.push(args(index));
    await addAll(self, objects);
    return self;
  });
  for (const selector of ["makeObjectsPerformSelector:", "makeObjectsPerformSelector:withObject:"])
    method(SET, false, selector, async (self, args) => {
      const name = readString(ctx.cpu, args(Argument.First));
      const extra = selector.endsWith("withObject:") ? [args(Argument.Second)] : [];
      for (const member of [...items(self)]) await ctx.send(member, name, extra);
    });
  method(SET, false, "member:", async (self, args) => {
    const index = await positionOf(ctx, items(self), args(Argument.First));
    return items(self)[index] ?? 0;
  });
  const within = async (members: readonly number[], other: number): Promise<boolean> => {
    for (const member of members)
      if ((await positionOf(ctx, items(other), member)) < 0) return false;
    return true;
  };
  method(SET, false, "isSubsetOfSet:", async (self, args) =>
    Number(await within([...items(self)], args(Argument.First))),
  );
  for (const selector of ["isEqualToSet:", "isEqual:"])
    method(SET, false, selector, async (self, args) => {
      const other = args(Argument.First);
      if (self === other) return 1;
      if (!ctx.isKind(other, SET) || items(self).length !== items(other).length) return 0;
      return Number(await within([...items(self)], other));
    });
  method(SET, false, "hash", (self) => items(self).length);
  method(SET, false, "intersectsSet:", async (self, args) => {
    for (const member of [...items(self)])
      if ((await positionOf(ctx, items(args(Argument.First)), member)) >= 0) return 1;
    return 0;
  });
  method(SET, false, "enumerateObjectsUsingBlock:", (self, args) =>
    visitWithStop(ctx, args(Argument.First), [...items(self)], (object) => [object]),
  );
  const edit = (selector: string, change: (self: number, other: number[]) => Promise<void>) =>
    method(MUTABLE_SET, false, selector, (self, args) =>
      change(self, [...items(args(Argument.First))]),
    );
  for (const selector of ["unionSet:", "addObjectsFromArray:"])
    edit(selector, async (self, objects) => {
      for (const object of objects) await ctx.send(self, "addObject:", [object]);
    });
  edit("minusSet:", async (self, objects) => {
    for (const object of objects) await ctx.send(self, "removeObject:", [object]);
  });
  edit("intersectSet:", async (self, objects) => {
    for (const member of [...items(self)])
      if ((await positionOf(ctx, objects, member)) < 0)
        await ctx.send(self, "removeObject:", [member]);
  });
}
