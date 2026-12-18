import { CALLBACK_SYMBOLS, CallbackRegistry } from "./callbacks";
import { hashTableFunctions } from "./hash-functions";
import { mapTableFunctions } from "./map-functions";
import { TableRegistry, type TableFunction, type TableHost } from "./registry";

export type { TableHost } from "./registry";
export interface PointerTables {
  readonly functions: Record<string, TableFunction>;
  /** The exported NS*CallBacks structs. */
  resolve(name: string): number | undefined;
  readonly symbols: readonly string[];
}
/** The pre-NSMapTable-class C API: NSCreateMapTable, NSCreateHashTable and their callbacks. */
export function pointerTables(host: TableHost): PointerTables {
  const callbacks = new CallbackRegistry(host),
    registry = new TableRegistry(host, callbacks);
  return {
    functions: { ...mapTableFunctions(registry), ...hashTableFunctions(registry) },
    resolve: (name) => callbacks.resolve(name),
    symbols: CALLBACK_SYMBOLS,
  };
}
