import type { FoundationContext } from "../host/types";
import { behaviourFactory } from "./behaviour";
import { installCaches } from "./cache-bindings";
import { installHashTables } from "./hash-table-bindings";
import { Lifetimes } from "./lifetimes";
import { installMapTables } from "./map-table-bindings";
import { installPointerArrays } from "./pointer-array-bindings";
import { PointerFunctionsRegistry } from "./pointer-functions";

/** NSCache, NSPointerFunctions, NSHashTable, NSMapTable and NSPointerArray. */
export function installContainers(ctx: FoundationContext): void {
  const services = {
    behaviours: behaviourFactory(ctx),
    functions: new PointerFunctionsRegistry(ctx),
    lifetimes: new Lifetimes(ctx.lifetime),
  };
  installCaches(ctx, services.behaviours, services.lifetimes);
  installHashTables(ctx, services);
  installMapTables(ctx, services);
  installPointerArrays(ctx, services);
}
