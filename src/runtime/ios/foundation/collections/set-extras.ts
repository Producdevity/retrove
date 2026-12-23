import { after } from "../../libc/files/eventually";
import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument } from "../../objc/host";
import { BYTES_PER_WORD } from "../host/constants";
import type { FoundationContext } from "../host/types";
import { EnumerationOption } from "./array-queries";
import { copies, positionOf, visitWithStop } from "./members";
import { sortWithDescriptors } from "./sort-descriptors";

const SET = "NSSet";
const MUTABLE_SET = "NSMutableSet";
const Count = { Objects: 0, Length: 1 } as const;

function installConstruction(ctx: FoundationContext): void {
  const { method, items } = ctx;
  const addAll = async (target: number, objects: readonly number[]) => {
    for (const object of objects) {
      if (!object)
        throw new GuestRaise(ExceptionName.InvalidArgument, "attempt to insert nil object");
      if ((await positionOf(ctx, items(target), object)) < 0)
        items(target).push(ctx.retain(object));
    }
    return target;
  };
  const words = (base: number, length: number) =>
    Array.from({ length }, (_, index) => ctx.read(base + index * BYTES_PER_WORD));
  method(SET, true, "setWithObjects:count:", async (cls, args) =>
    ctx.autorelease(await addAll(ctx.alloc(cls), words(args(Count.Objects), args(Count.Length)))),
  );
  method(SET, false, "initWithObjects:count:", (self, args) =>
    addAll(self, words(args(Count.Objects), args(Count.Length))),
  );
  method(SET, false, "initWithSet:copyItems:", async (self, args) => {
    const source = [...items(args(Argument.First))];
    return addAll(self, args(Argument.Second) ? await copies(ctx, source) : source);
  });
  const derived = async (self: number, extra: readonly number[]) => {
    const result = ctx.autorelease(ctx.alloc(ctx.h.classPointer(SET)));
    return addAll(result, [...items(self), ...extra]);
  };
  method(SET, false, "setByAddingObject:", (self, args) => derived(self, [args(0)]));
  for (const source of ["Array", "Set"])
    method(SET, false, `setByAddingObjectsFrom${source}:`, (self, args) =>
      derived(self, [...items(args(0))]),
    );
  method(MUTABLE_SET, false, "setSet:", async (self, args) => {
    const next = [...items(args(0))].map(ctx.retain);
    for (const removed of items(self).splice(0, items(self).length)) await ctx.release(removed);
    items(self).push(...next);
  });
  method(MUTABLE_SET, false, "filterUsingPredicate:", async (self, args) => {
    for (const object of [...items(self)]) {
      if (await ctx.send(args(0), "evaluateWithObject:", [object])) continue;
      const at = items(self).indexOf(object);
      if (at < 0) continue;
      items(self).splice(at, 1);
      await ctx.release(object);
    }
  });
}

export function installSetExtras(ctx: FoundationContext): void {
  const { method, items } = ctx;
  installConstruction(ctx);
  const ordered = (self: number, options: number) =>
    options & EnumerationOption.Reverse ? [...items(self)].reverse() : [...items(self)];
  method(SET, false, "enumerateObjectsWithOptions:usingBlock:", (self, args) =>
    visitWithStop(ctx, args(Argument.Second), ordered(self, args(Argument.First)), (object) => [
      object,
    ]),
  );
  const passing = async (self: number, options: number, block: number) => {
    const result = ctx.autorelease(ctx.alloc(ctx.h.classPointer(SET)));
    await visitWithStop(
      ctx,
      block,
      ordered(self, options),
      (object) => [object],
      (object, accepted) => {
        if (accepted) items(result).push(ctx.retain(object));
        return false;
      },
    );
    return result;
  };
  method(SET, false, "objectsPassingTest:", (self, args) => passing(self, 0, args(0)));
  method(SET, false, "objectsWithOptions:passingTest:", (self, args) =>
    passing(self, args(Argument.First), args(Argument.Second)),
  );
  method(SET, false, "sortedArrayUsingDescriptors:", async (self, args) =>
    ctx.autorelease(ctx.array(await sortWithDescriptors(ctx, items(self), items(args(0))))),
  );
  for (const selector of ["descriptionWithLocale:", "descriptionWithLocale:indent:"])
    method(SET, false, selector, (self) => after(ctx.h.objectDescription(self), ctx.string));
}
