import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import type { BehaviourFactory } from "./behaviour";
import { HashTable } from "./hash-table";
import type { Lifetimes } from "./lifetimes";
import type { PointerFunctionsRegistry } from "./pointer-functions";
import { PointerMemory, pointerFunctionsState } from "./pointer-options";

const HASH_TABLE = "NSHashTable";
const SET = "NSSet";
const DEFAULT_OPTIONS = 0;
const OTHER_TABLE_SELECTORS = [
  ["isEqualToHashTable:", "equalTo"],
  ["isSubsetOfHashTable:", "isSubsetOf"],
  ["intersectsHashTable:", "intersects"],
] as const;
export interface ContainerServices {
  readonly behaviours: BehaviourFactory;
  readonly functions: PointerFunctionsRegistry;
  readonly lifetimes: Lifetimes;
}
export function installHashTables(ctx: FoundationContext, services: ContainerServices): void {
  const { method, state } = ctx;
  ctx.hostClass(HASH_TABLE, "NSObject");
  const tables = new Map<number, HashTable>();
  const create = (self: number, functions = pointerFunctionsState(DEFAULT_OPTIONS)): number => {
    const table = new HashTable(
      functions,
      services.behaviours(functions),
      services.lifetimes.isLive,
    );
    tables.set(self, table);
    if (table.isWeak) services.lifetimes.watch(table);
    return self;
  };
  const table = (self: number): HashTable => {
    const found = tables.get(self);
    if (!found) throw new Error("NSHashTable was not initialized");
    return found;
  };
  const changed = (self: number, modified: boolean): void => {
    if (modified) state.enumeration.changed(self);
  };
  method(HASH_TABLE, false, "init", (self) => create(self));
  for (const selector of ["initWithOptions:capacity:", "initWithOptions:"])
    method(HASH_TABLE, false, selector, (self, args) =>
      create(self, pointerFunctionsState(args(Argument.First))),
    );
  method(HASH_TABLE, false, "initWithPointerFunctions:capacity:", (self, args) =>
    create(self, { ...services.functions.state(args(Argument.First)) }),
  );
  method(HASH_TABLE, true, "hashTableWithOptions:", (cls, args) =>
    ctx.autorelease(create(ctx.alloc(cls), pointerFunctionsState(args(Argument.First)))),
  );
  for (const selector of ["weakObjectsHashTable", "hashTableWithWeakObjects"])
    method(HASH_TABLE, true, selector, (cls) =>
      ctx.autorelease(create(ctx.alloc(cls), pointerFunctionsState(PointerMemory.Weak))),
    );
  method(HASH_TABLE, false, "pointerFunctions", (self) =>
    ctx.autorelease(services.functions.copyOf(table(self).functions)),
  );
  installMembership(ctx, table, changed);
  installOperations(ctx, table, changed);
  method(HASH_TABLE, false, "dealloc", async (self) => {
    const found = tables.get(self);
    tables.delete(self);
    state.enumeration.destroy(self);
    if (found) {
      services.lifetimes.unwatch(found);
      await found.clear();
    }
    ctx.destroy(self);
  });
  for (const selector of ["copy", "copyWithZone:"])
    method(HASH_TABLE, false, selector, async (self) => {
      const source = table(self),
        copy = create(ctx.alloc(ctx.h.classPointer(HASH_TABLE)), { ...source.functions });
      for (const pointer of source.members()) await table(copy).add(pointer);
      return copy;
    });
}
type TableOf = (self: number) => HashTable;
type Changed = (self: number, modified: boolean) => void;
function installMembership(ctx: FoundationContext, table: TableOf, changed: Changed): void {
  const { method, autorelease } = ctx;
  method(HASH_TABLE, false, "count", (self) => table(self).count);
  method(HASH_TABLE, false, "member:", (self, args) => table(self).member(args(Argument.First)));
  method(HASH_TABLE, false, "containsObject:", async (self, args) =>
    Number(Boolean(await table(self).member(args(Argument.First)))),
  );
  method(HASH_TABLE, false, "addObject:", async (self, args) => {
    changed(self, await table(self).add(args(Argument.First)));
  });
  method(HASH_TABLE, false, "removeObject:", async (self, args) => {
    changed(self, await table(self).remove(args(Argument.First)));
  });
  method(HASH_TABLE, false, "removeAllObjects", async (self) => {
    changed(self, await table(self).clear());
  });
  method(HASH_TABLE, false, "allObjects", (self) => autorelease(ctx.array(table(self).members())));
  method(HASH_TABLE, false, "anyObject", (self) => table(self).members()[0] ?? 0);
  method(HASH_TABLE, false, "objectEnumerator", async (self) => {
    const result = await ctx.send(ctx.array(table(self).members()), "objectEnumerator");
    return typeof result === "number" ? result : 0;
  });
  method(HASH_TABLE, false, "countByEnumeratingWithState:objects:count:", (self, args) =>
    ctx.state.enumeration.read(
      self,
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third),
      table(self).members(),
    ),
  );
  method(HASH_TABLE, false, "setRepresentation", async (self) => {
    const result = await ctx.send(ctx.h.classPointer(SET), "setWithArray:", [
      ctx.array(table(self).members()),
    ]);
    return typeof result === "number" ? result : 0;
  });
}
function installOperations(ctx: FoundationContext, table: TableOf, changed: Changed): void {
  const { method } = ctx;
  for (const [selector, operation] of OTHER_TABLE_SELECTORS)
    method(HASH_TABLE, false, selector, async (self, args) =>
      Number(await table(self)[operation](table(args(Argument.First)))),
    );
  method(HASH_TABLE, false, "unionHashTable:", async (self, args) => {
    for (const pointer of table(args(Argument.First)).members())
      changed(self, await table(self).add(pointer));
  });
  method(HASH_TABLE, false, "minusHashTable:", async (self, args) => {
    for (const pointer of table(args(Argument.First)).members())
      changed(self, await table(self).remove(pointer));
  });
  method(HASH_TABLE, false, "intersectHashTable:", async (self, args) => {
    const other = table(args(Argument.First));
    for (const pointer of table(self).members())
      if (!(await other.member(pointer))) changed(self, await table(self).remove(pointer));
  });
}
