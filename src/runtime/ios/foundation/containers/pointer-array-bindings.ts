import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import type { ContainerServices } from "./hash-table-bindings";
import { PointerArray } from "./pointer-array";
import {
  PointerMemory,
  pointerFunctionsState,
  type PointerFunctionsState,
} from "./pointer-options";

const POINTER_ARRAY = "NSPointerArray";
export function installPointerArrays(ctx: FoundationContext, services: ContainerServices): void {
  const { method, state } = ctx;
  ctx.hostClass(POINTER_ARRAY, "NSObject");
  const arrays = new Map<number, PointerArray>();
  const create = (self: number, functions: PointerFunctionsState): number => {
    const array = new PointerArray(
      functions,
      services.behaviours(functions),
      services.lifetimes.isLive,
    );
    arrays.set(self, array);
    if (array.isWeak) services.lifetimes.watch(array);
    return self;
  };
  const array = (self: number): PointerArray => {
    const found = arrays.get(self);
    if (!found) throw new Error("NSPointerArray was not initialized");
    return found;
  };
  const options = (value: number) => pointerFunctionsState(value);
  method(POINTER_ARRAY, false, "init", (self) => create(self, options(PointerMemory.Strong)));
  method(POINTER_ARRAY, false, "initWithOptions:", (self, args) =>
    create(self, options(args(Argument.First))),
  );
  method(POINTER_ARRAY, false, "initWithPointerFunctions:", (self, args) =>
    create(self, { ...services.functions.state(args(Argument.First)) }),
  );
  method(POINTER_ARRAY, true, "pointerArrayWithOptions:", (cls, args) =>
    ctx.autorelease(create(ctx.alloc(cls), options(args(Argument.First)))),
  );
  method(POINTER_ARRAY, true, "pointerArrayWithPointerFunctions:", (cls, args) =>
    ctx.autorelease(create(ctx.alloc(cls), { ...services.functions.state(args(Argument.First)) })),
  );
  for (const [selector, memory] of [
    ["strongObjectsPointerArray", PointerMemory.Strong],
    ["weakObjectsPointerArray", PointerMemory.Weak],
  ] as const)
    method(POINTER_ARRAY, true, selector, (cls) =>
      ctx.autorelease(create(ctx.alloc(cls), options(memory))),
    );
  method(POINTER_ARRAY, false, "pointerFunctions", (self) =>
    ctx.autorelease(services.functions.copyOf(array(self).functions)),
  );
  installAccess(ctx, array);
  method(POINTER_ARRAY, false, "dealloc", async (self) => {
    const found = arrays.get(self);
    arrays.delete(self);
    state.enumeration.destroy(self);
    if (found) {
      services.lifetimes.unwatch(found);
      await found.clear();
    }
    ctx.destroy(self);
  });
  for (const selector of ["copy", "copyWithZone:"])
    method(POINTER_ARRAY, false, selector, async (self) => {
      const source = array(self),
        copy = create(ctx.alloc(ctx.h.classPointer(POINTER_ARRAY)), { ...source.functions });
      for (const [index, pointer] of source.all().entries())
        await array(copy).insert(pointer, index);
      return copy;
    });
}
function installAccess(ctx: FoundationContext, array: (self: number) => PointerArray): void {
  const { method, state } = ctx;
  const mutated = async (self: number, change: Promise<void>): Promise<void> => {
    await change;
    state.enumeration.changed(self);
  };
  method(POINTER_ARRAY, false, "count", (self) => array(self).count);
  method(POINTER_ARRAY, false, "pointerAtIndex:", (self, args) =>
    array(self).at(args(Argument.First)),
  );
  method(POINTER_ARRAY, false, "addPointer:", (self, args) =>
    mutated(self, array(self).insert(args(Argument.First), array(self).count)),
  );
  method(POINTER_ARRAY, false, "insertPointer:atIndex:", (self, args) =>
    mutated(self, array(self).insert(args(Argument.First), args(Argument.Second))),
  );
  method(POINTER_ARRAY, false, "replacePointerAtIndex:withPointer:", (self, args) =>
    mutated(self, array(self).replace(args(Argument.First), args(Argument.Second))),
  );
  method(POINTER_ARRAY, false, "removePointerAtIndex:", (self, args) =>
    mutated(self, array(self).removeAt(args(Argument.First))),
  );
  method(POINTER_ARRAY, false, "setCount:", (self, args) =>
    mutated(self, array(self).resize(args(Argument.First))),
  );
  method(POINTER_ARRAY, false, "compact", (self) => {
    array(self).compact();
    state.enumeration.changed(self);
  });
  method(POINTER_ARRAY, false, "allObjects", (self) =>
    ctx.autorelease(ctx.array(array(self).all().filter(Boolean))),
  );
  method(POINTER_ARRAY, false, "countByEnumeratingWithState:objects:count:", (self, args) =>
    state.enumeration.read(
      self,
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third),
      array(self).all(),
    ),
  );
}
