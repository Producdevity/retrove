import type { GuestArguments } from "../../objc/host";
import { ExceptionName } from "../exceptions";
import { HASH_CALLBACK_WORDS } from "./callbacks";
import { TableKind, type TableFunction, type TableRegistry } from "./registry";
import type { PointerTable } from "./table";

const HASH = TableKind.Hash;
const Enumerate = { Destination: 0, Table: 1 } as const;

/** NSCreateHashTable and the NSHash* functions over the tables it returns. */
export function hashTableFunctions(registry: TableRegistry): Record<string, TableFunction> {
  const { host } = registry;
  const table = (pointer: number): PointerTable => registry.get(pointer, HASH);
  const create = (a: GuestArguments): number =>
    registry.create(
      HASH,
      Array.from({ length: HASH_CALLBACK_WORDS }, (_, index) => a(index)),
    );
  return {
    _NSCreateHashTable: create,
    _NSCreateHashTableWithZone: create,
    _NSCopyHashTableWithZone: (a) => registry.copy(a(0), HASH),
    _NSFreeHashTable: (a) => registry.free(a(0), HASH),
    _NSResetHashTable: (a) => table(a(0)).clear(),
    _NSCountHashTable: (a) => table(a(0)).count,
    _NSHashGet: async (a) => (await table(a(0)).find(a(1)))?.key ?? 0,
    _NSHashRemove: async (a) => {
      const found = table(a(0)),
        entry = await found.find(a(1));
      if (entry) await found.remove(entry);
    },
    _NSAllHashTableObjects: (a) =>
      host.autorelease(
        host.array(
          table(a(0))
            .entries()
            .map((entry) => entry.key),
        ),
      ),
    _NSEnumerateHashTable: (a) =>
      registry.begin(a(Enumerate.Destination), a(Enumerate.Table), HASH),
    _NSNextHashEnumeratorItem: (a) => registry.next(a(0))?.key ?? 0,
    _NSEndHashTableEnumeration: (a) => registry.end(a(0)),
    _NSStringFromHashTable: async (a) => {
      const found = table(a(0));
      let text = "";
      for (const entry of found.entries()) text += `${await found.keys.describe(entry.key)};\n`;
      return host.string(text);
    },
    _NSCompareHashTables: async (a) => {
      const left = table(a(0)),
        right = table(a(1));
      if (left.count !== right.count) return 0;
      for (const entry of left.entries()) if (!(await right.find(entry.key))) return 0;
      return 1;
    },
    ...insertions(registry),
  };
}
function insertions(registry: TableRegistry): Record<string, TableFunction> {
  const { host } = registry;
  const nil = (name: string) =>
    host.raise(ExceptionName.InvalidArgument, `*** ${name}(): attempt to insert NULL pointer`);
  return {
    _NSHashInsert: async (a) => {
      if (!a(1)) return nil("NSHashInsert");
      const found = registry.get(a(0), HASH),
        entry = await found.find(a(1));
      if (entry) await found.replaceMember(entry, a(1));
      else await found.add(a(1), a(1));
    },
    _NSHashInsertIfAbsent: async (a) => {
      if (!a(1)) return nil("NSHashInsertIfAbsent");
      const found = registry.get(a(0), HASH),
        entry = await found.find(a(1));
      if (entry) return entry.key;
      await found.add(a(1), a(1));
      return 0;
    },
    _NSHashInsertKnownAbsent: async (a) => {
      if (!a(1)) return nil("NSHashInsertKnownAbsent");
      const found = registry.get(a(0), HASH);
      if (await found.find(a(1)))
        return host.raise(
          ExceptionName.InvalidArgument,
          "*** NSHashInsertKnownAbsent(): item not absent from table",
        );
      await found.add(a(1), a(1));
    },
  };
}
