import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import type { ContainerServices } from "./hash-table-bindings";
import { MapTable } from "./map-table";
import {
  PointerMemory,
  pointerFunctionsState,
  type PointerFunctionsState,
} from "./pointer-options";

const MAP_TABLE = "NSMapTable";
const DICTIONARY = "NSDictionary";
const STRONG = PointerMemory.Strong;
const WEAK = PointerMemory.Weak;
const FACTORIES = [
  ["strongToStrongObjectsMapTable", STRONG, STRONG],
  ["weakToStrongObjectsMapTable", WEAK, STRONG],
  ["strongToWeakObjectsMapTable", STRONG, WEAK],
  ["weakToWeakObjectsMapTable", WEAK, WEAK],
  ["mapTableWithStrongToStrongObjects", STRONG, STRONG],
  ["mapTableWithWeakToStrongObjects", WEAK, STRONG],
  ["mapTableWithStrongToWeakObjects", STRONG, WEAK],
  ["mapTableWithWeakToWeakObjects", WEAK, WEAK],
] as const;
export function installMapTables(ctx: FoundationContext, services: ContainerServices): void {
  const { method, state } = ctx;
  ctx.hostClass(MAP_TABLE, "NSObject");
  const tables = new Map<number, MapTable>();
  const create = (
    self: number,
    keys: PointerFunctionsState,
    values: PointerFunctionsState,
  ): number => {
    const table = new MapTable(
      { functions: keys, behaviour: services.behaviours(keys) },
      { functions: values, behaviour: services.behaviours(values) },
      services.lifetimes.isLive,
    );
    tables.set(self, table);
    if (table.isWeak) services.lifetimes.watch(table);
    return self;
  };
  const table = (self: number): MapTable => {
    const found = tables.get(self);
    if (!found) throw new Error("NSMapTable was not initialized");
    return found;
  };
  const options = (value: number) => pointerFunctionsState(value);
  method(MAP_TABLE, false, "init", (self) => create(self, options(STRONG), options(STRONG)));
  method(MAP_TABLE, false, "initWithKeyOptions:valueOptions:capacity:", (self, args) =>
    create(self, options(args(Argument.First)), options(args(Argument.Second))),
  );
  method(
    MAP_TABLE,
    false,
    "initWithKeyPointerFunctions:valuePointerFunctions:capacity:",
    (self, args) =>
      create(
        self,
        { ...services.functions.state(args(Argument.First)) },
        { ...services.functions.state(args(Argument.Second)) },
      ),
  );
  method(MAP_TABLE, true, "mapTableWithKeyOptions:valueOptions:", (cls, args) =>
    ctx.autorelease(
      create(ctx.alloc(cls), options(args(Argument.First)), options(args(Argument.Second))),
    ),
  );
  for (const [selector, keys, values] of FACTORIES)
    method(MAP_TABLE, true, selector, (cls) =>
      ctx.autorelease(create(ctx.alloc(cls), options(keys), options(values))),
    );
  method(MAP_TABLE, false, "keyPointerFunctions", (self) =>
    ctx.autorelease(services.functions.copyOf(table(self).keys.functions)),
  );
  method(MAP_TABLE, false, "valuePointerFunctions", (self) =>
    ctx.autorelease(services.functions.copyOf(table(self).values.functions)),
  );
  installAccess(ctx, table);
  method(MAP_TABLE, false, "dealloc", async (self) => {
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
    method(MAP_TABLE, false, selector, async (self) => {
      const source = table(self),
        copy = create(
          ctx.alloc(ctx.h.classPointer(MAP_TABLE)),
          { ...source.keys.functions },
          { ...source.values.functions },
        );
      for (const [key, value] of await source.entries()) await table(copy).set(key, value);
      return copy;
    });
}
function installAccess(ctx: FoundationContext, table: (self: number) => MapTable): void {
  const { method, state } = ctx;
  const enumerate = async (self: number, selector: string, index: 0 | 1): Promise<number> => {
    const items = (await table(self).entries()).map((pair) => pair[index]);
    const result = await ctx.send(ctx.array(items), selector);
    return typeof result === "number" ? result : 0;
  };
  method(MAP_TABLE, false, "count", (self) => table(self).count());
  method(MAP_TABLE, false, "objectForKey:", (self, args) => table(self).get(args(Argument.First)));
  method(MAP_TABLE, false, "setObject:forKey:", async (self, args) => {
    await table(self).set(args(Argument.Second), args(Argument.First));
    state.enumeration.changed(self);
  });
  method(MAP_TABLE, false, "removeObjectForKey:", async (self, args) => {
    if (await table(self).remove(args(Argument.First))) state.enumeration.changed(self);
  });
  method(MAP_TABLE, false, "removeAllObjects", async (self) => {
    if (await table(self).clear()) state.enumeration.changed(self);
  });
  method(MAP_TABLE, false, "keyEnumerator", (self) => enumerate(self, "objectEnumerator", 0));
  method(MAP_TABLE, false, "objectEnumerator", (self) => enumerate(self, "objectEnumerator", 1));
  method(MAP_TABLE, false, "dictionaryRepresentation", async (self) =>
    ctx.autorelease(ctx.h.dictionary(ctx.h.classPointer(DICTIONARY), await table(self).entries())),
  );
  method(MAP_TABLE, false, "countByEnumeratingWithState:objects:count:", async (self, args) =>
    state.enumeration.read(
      self,
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third),
      (await table(self).entries()).map((pair) => pair[0]),
    ),
  );
}
